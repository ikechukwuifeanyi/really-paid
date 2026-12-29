import { inflateRawSync } from "node:zlib";

/** What is wrong, in words for the person who sent the file. */
export class NotRead extends Error {}
const no = (problem: string): never => {
  throw new NotRead(problem);
};
const BROKEN =
  "This Excel file is damaged, or is not really an Excel file. Save it again and retry.";
const MOST_ROWS = 10_000;
const MOST_COLUMNS = 200;
const MOST_CELL = 5000;
const LARGEST = 60 * 1024 * 1024; // opened, for all parts together

/** The parts of a zip file by name. Each is opened only when asked for, and never past the limit. */
function unzip(raw: Buffer): (name: string) => string | undefined {
  // The list of parts is at the end, after a comment of at most 65,535 bytes.
  const end = raw.lastIndexOf(Buffer.from("PK\x05\x06"));
  if (end < 0 || end < raw.length - 65_557 || end + 22 > raw.length) return no(BROKEN);
  const count = raw.readUInt16LE(end + 10);
  let at = raw.readUInt32LE(end + 16);
  const parts = new Map<string, { method: number; packed: number; at: number }>();
  for (let i = 0; i < count; i++) {
    if (at + 46 > raw.length || raw.readUInt32LE(at) !== 0x02014b50) return no(BROKEN);
    const [flags, method] = [raw.readUInt16LE(at + 8), raw.readUInt16LE(at + 10)];
    const packed = raw.readUInt32LE(at + 20);
    const [name, extra, comment] = [28, 30, 32].map((o) => raw.readUInt16LE(at + o)) as [
      ...[number, number, number],
    ];
    const path = raw.toString("utf8", at + 46, at + 46 + name).toLowerCase();
    if (flags & 1) return no("This file is locked with a password. Save it without one.");
    // Two parts with one name: programs disagree about which one counts.
    if (parts.has(path)) return no(BROKEN);
    parts.set(path, { method, packed, at: raw.readUInt32LE(at + 42) });
    at += 46 + name + extra + comment;
  }
  let left = LARGEST;
  return (name) => {
    const part = parts.get(name.toLowerCase());
    if (!part) return undefined;
    const { at: start, packed, method } = part;
    if (start + 30 > raw.length || raw.readUInt32LE(start) !== 0x04034b50) return no(BROKEN);
    const from = start + 30 + raw.readUInt16LE(start + 26) + raw.readUInt16LE(start + 28);
    const data = raw.subarray(from, from + packed);
    if (data.length !== packed || (method !== 0 && method !== 8)) return no(BROKEN);
    let opened: Buffer;
    try {
      opened = method ? inflateRawSync(data, { maxOutputLength: Math.max(left, 1) }) : data;
    } catch (error) {
      const { code } = error as { code?: string };
      return no(code === "ERR_BUFFER_TOO_LARGE" ? TOO_LARGE : BROKEN);
    }
    left -= opened.length;
    if (left < 0) return no(TOO_LARGE);
    return opened.toString("utf8").replace(/^\ufeff/, "");
  };
}
const TOO_LARGE = "This file is too large when it is opened. Send only the sheet you need.";

type Mark =
  | { open: string; has: Record<string, string>; empty: boolean }
  | { close: string }
  | { text: string };
const NAMES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (text: string) =>
  text.replaceAll(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(\w{2,4}));/gi, (all, ten, hex, name) => {
    if (name) return NAMES[name] ?? all;
    const code = ten ? Number(ten) : Number.parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });

/** The marks and words of a part, in order. Prefixes such as "x:" are left off. */
function* marks(xml: string): Generator<Mark> {
  let at = 0;
  while (at < xml.length) {
    if (xml[at] !== "<") {
      const next = xml.indexOf("<", at);
      const to = next < 0 ? xml.length : next;
      yield { text: plain(xml.slice(at, to)) };
      at = to;
    } else if (xml.startsWith("<!--", at)) at = after(xml, "-->", at);
    else if (xml.startsWith("<![CDATA[", at)) {
      const to = after(xml, "]]>", at);
      yield { text: xml.slice(at + 9, to - 3) };
      at = to;
    } else if (xml[at + 1] === "?") at = after(xml, "?>", at);
    else {
      const to = after(xml, ">", at);
      const inside = xml.slice(at + 1, to - 1);
      at = to;
      // "<!DOCTYPE" ends here too. Excel never writes one; it is how a small file is made to grow.
      const name = (/^\/?([\w.:-]+)/.exec(inside)?.[1] ?? no(BROKEN)).replace(/^.*:/, "");
      if (inside.startsWith("/")) yield { close: name };
      else {
        const has: Record<string, string> = {};
        for (const [, key = "", a, b] of inside.matchAll(
          /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
        ))
          has[key] = plain(a ?? b ?? "");
        yield { open: name, has, empty: inside.endsWith("/") };
      }
    }
  }
}
function after(xml: string, end: string, from: number): number {
  const at = xml.indexOf(end, from);
  return at < 0 ? no(BROKEN) : at + end.length;
}

/** Excel writes some letters by number: "_x000D_". */
const letters = (text: string) =>
  text.replaceAll(/_x([0-9a-f]{4})_/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));

function sharedWords(xml: string | undefined): string[] {
  const all: string[] = [];
  let [words, inText, sound] = ["", false, false];
  for (const mark of marks(xml ?? "")) {
    if ("text" in mark) {
      if (inText && !sound) words += mark.text;
    } else if ("open" in mark) {
      if (mark.open === "si") {
        words = "";
        if (mark.empty) all.push("");
      } else if (mark.open === "t") inText = !mark.empty;
      else if (mark.open === "rPh") sound = !mark.empty; // how to say it, not what it says
    } else if (mark.close === "t") inText = false;
    else if (mark.close === "rPh") sound = false;
    else if (mark.close === "si") all.push(letters(words));
  }
  return all;
}

/** Which cell styles show a number as a date. */
function dateStyles(xml: string | undefined): boolean[] {
  const formats = new Map<number, string>();
  const styles: boolean[] = [];
  let inside = false;
  for (const mark of marks(xml ?? "")) {
    if ("close" in mark && mark.close === "cellXfs") inside = false;
    if (!("open" in mark)) continue;
    const id = Number(mark.has.numFmtId);
    if (mark.open === "numFmt") formats.set(id, mark.has.formatCode ?? "");
    if (mark.open === "cellXfs") inside = true;
    if (mark.open !== "xf" || !inside) continue;
    const code = formats
      .get(id)
      ?.replaceAll(/"[^"]*"|\\.|\[(?!h+\]|m+\]|s+\])[^\]]*\]|[_*]./gi, "");
    styles.push(
      code === undefined ? (id >= 14 && id <= 22) || (id >= 45 && id <= 47) : /[dmyhs]/i.test(code),
    );
  }
  return styles;
}

/** A number of days, as Excel keeps a date, in the form that can be read in only one way. */
function dateOf(days: number, from1904: boolean): string | undefined {
  if (!(days >= 0) || days >= 2_958_466) return undefined;
  // Excel believes that 1900 had a 29 February.
  const shift = from1904 ? 24_107 : days < 60 ? 25_568 : 25_569;
  const at = new Date(Math.round((days - shift) * 86_400) * 1000);
  if (Number.isNaN(at.getTime())) return undefined;
  const [day = "", time = ""] = at.toISOString().split(/[T.]/);
  if (days < 1) return time;
  return time === "00:00:00" ? day : `${day} ${time}`;
}

/** 0.1 + 0.2 is kept as 0.30000000000000004. Excel shows, and means, 15 digits. */
function numberOf(value: string): string {
  const n = Number(value);
  if (!value.trim() || !Number.isFinite(n)) return value;
  const short = Number(n.toPrecision(15));
  return Number.isInteger(short) && Math.abs(short) < 1e21 ? BigInt(short).toString() : `${short}`;
}

function column(reference: string): number {
  let at = 0;
  for (const letter of /^[A-Z]{1,3}/i.exec(reference)?.[0].toUpperCase() ?? "")
    at = at * 26 + letter.charCodeAt(0) - 64;
  return at - 1;
}

function rowsOf(xml: string, shared: string[], dates: boolean[], from1904: boolean): string[][] {
  const rows: string[][] = [];
  let [row, col, type, style, value, formula] = [-1, -1, "", 0, "", false];
  let within = "";
  let sound = false;
  const keep = () => {
    let text = value;
    if (type === "s") text = shared[Number(value)] ?? no(BROKEN);
    else if (type === "b") text = value === "1" ? "TRUE" : "FALSE";
    else if (type === "inlineStr" || type === "str") text = letters(value);
    else if (type === "e") text = "";
    else if (type !== "d" && value) {
      const date = dates[style] ? dateOf(Number(value), from1904) : undefined;
      text = date ?? numberOf(value);
    }
    if (formula && !value) no(UNSAVED);
    if (!text.trim()) return;
    if (row >= MOST_ROWS)
      no(`It has more than ${MOST_ROWS} lines, the most that one file can have.`);
    if (col >= MOST_COLUMNS) no(`It has more than ${MOST_COLUMNS} columns. Send only the list.`);
    if (text.length > MOST_CELL) no("One of its boxes holds a very long text. Send only the list.");
    while (rows.length <= row) rows.push([]);
    const line = rows[row] as string[];
    while (line.length < col) line.push("");
    line[col] = text;
  };
  for (const mark of marks(xml)) {
    if ("text" in mark) {
      if (within && !sound) value += mark.text;
      continue;
    }
    if ("close" in mark) {
      if (mark.close === within) within = "";
      if (mark.close === "rPh") sound = false;
      if (mark.close === "c") keep();
      if (mark.close === "sheetData") break;
      continue;
    }
    const { open, has, empty } = mark;
    if (open === "row") {
      row = has.r ? Number(has.r) - 1 : row + 1;
      col = -1;
      if (!Number.isInteger(row) || row < 0) no(BROKEN);
    } else if (open === "c") {
      col = has.r ? column(has.r) : col + 1;
      [type, style, value, formula] = [has.t ?? "", Number(has.s ?? 0), "", false];
      if (col < 0 || row < 0) no(BROKEN);
    } else if (open === "v" || open === "t") within = empty ? "" : open;
    else if (open === "f") formula = true;
    else if (open === "rPh") sound = !empty;
  }
  return rows;
}
const UNSAVED =
  "Some of its boxes are formulas without an answer. Open it in Excel, save it, and retry.";

/** Every line of the one sheet that has something in it, as words. The first line is the first row. */
export function readWorkbook(raw: Buffer): string[][] {
  const part = unzip(raw);
  const relations = (name: string) =>
    [...marks(part(name) ?? "")].flatMap((m) =>
      "open" in m && m.open === "Relationship" ? [m.has] : [],
    );
  const kind = (has: Record<string, string>) => has.Type?.split("/").at(-1);
  const book =
    relations("_rels/.rels")
      .find((r) => kind(r) === "officeDocument")
      ?.Target?.replace(/^\//, "") ?? "xl/workbook.xml";
  const folder = book.replace(/[^/]*$/, "");
  const top = part(book) ?? no("This is not an Excel file. Save it in Excel as .xlsx, or as CSV.");
  if (!book.endsWith(".xml"))
    no("This kind of Excel file can't be read. In Excel, choose Save As, then .xlsx.");
  const links = relations(`${folder}_rels/${book.slice(folder.length)}.rels`);
  const path = (target = "") => (target.startsWith("/") ? target.slice(1) : folder + target);
  const linked = (type: string) => {
    const link = links.find((r) => kind(r) === type);
    return link && part(path(link.Target));
  };
  const shared = sharedWords(linked("sharedStrings"));
  const dates = dateStyles(linked("styles"));

  let from1904 = false;
  const found: { name: string; rows: string[][] }[] = [];
  for (const mark of marks(top)) {
    if (!("open" in mark)) continue;
    if (mark.open === "workbookPr") from1904 = /^(1|true)$/.test(mark.has.date1904 ?? "");
    if (mark.open !== "sheet") continue;
    const link = links.find((r) => r.Id === mark.has["r:id"] || r.Id === mark.has.id);
    if (!link || kind(link) !== "worksheet") continue;
    const rows = rowsOf(part(path(link.Target)) ?? no(BROKEN), shared, dates, from1904);
    if (rows.length) found.push({ name: mark.has.name ?? "", rows });
    // Which one is meant is the owner's to say. A hidden one is named too, so that it is not missed.
    if (found.length > 1)
      no(
        `More than one sheet has something in it: “${found.map((f) => f.name.slice(0, 60)).join("” and “")}”. Save the one you need as its own file.`,
      );
  }
  return found[0]?.rows ?? no("This Excel file is empty.");
}

/** Every box in quotation marks and every line as wide as the widest, so it can be read in one way. */
export function toCsv(rows: string[][]): string {
  const width = Math.max(2, ...rows.map((row) => row.length));
  const box = (text = "") => `"${text.replaceAll(/[\0\ufffd]/g, "").replaceAll('"', '""')}"`;
  return rows
    .map((row) => Array.from({ length: width }, (_, i) => box(row[i])).join(","))
    .join("\n");
}
