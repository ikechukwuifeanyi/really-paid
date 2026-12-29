/** The words of an email, as lines. A row of a table is one line, with a tab between its cells. */

const NAMED: Record<string, string> = {
  ...{ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " },
  ...{ ndash: "–", mdash: "—", pound: "£", euro: "€", copy: "©", bull: "•" },
};
const decode = (text: string) =>
  text.replaceAll(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,6}));/gi, (all, ten, hex, name) => {
    if (name) return NAMED[name.toLowerCase()] ?? all;
    const code = Number.parseInt(ten ?? hex, ten ? 10 : 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
  });
const tidy = (line: string) => line.replaceAll(/[^\S\t]+/g, " ").trim();
const lines = (text: string) => text.split("\n").map(tidy).filter(Boolean);

const UNSEEN = new Set(["head", "style", "script", "title"]);
const BREAKS = new Set(["br", "p", "div", "li", "ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6"]);

/** Reads each letter once, so that no email, however strange, can keep it busy. */
export function wordsOfHtml(html: string): string {
  const small = html.toLowerCase();
  type Table = { before: string; cells: string[] };
  const tables: Table[] = [];
  let [out, at] = ["", 0];
  // A cell that holds several lines is a box for layout, and not one value.
  const endRow = () => {
    const table = tables.at(-1);
    if (!table) return;
    const cells = [...table.cells, out].map(lines).filter((cell) => cell.length);
    const row = cells.every((cell) => cell.length === 1)
      ? cells.map(([one]) => one).join("\t")
      : cells.flat().join("\n");
    table.before += `\n${row}\n`;
    table.cells = [];
    out = "";
  };
  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open < 0) {
      out += html.slice(at);
      break;
    }
    out += html.slice(at, open).replaceAll(/\s+/g, " ");
    if (small.startsWith("<!--", open)) {
      const end = small.indexOf("-->", open);
      at = end < 0 ? html.length : end + 3;
      continue;
    }
    const end = html.indexOf(">", open);
    const [, slash, name = ""] = /^<(\/?)([a-z][a-z0-9]*)/.exec(small.slice(open, open + 20)) ?? [];
    if (!name) {
      out += "<";
      at = open + 1;
      continue;
    }
    at = end < 0 ? html.length : end + 1;
    if (UNSEEN.has(name) && !slash) {
      const close = small.indexOf(`</${name}`, at);
      at = close < 0 ? html.length : close;
    } else if (name === "table" && !slash) {
      if (tables.length < 100) {
        tables.push({ before: out, cells: [] });
        out = "";
      }
    } else if (name === "table") {
      endRow();
      out = tables.pop()?.before ?? out;
    } else if (name === "tr") endRow();
    else if ((name === "td" || name === "th") && !slash) {
      tables.at(-1)?.cells.push(out);
      out = "";
    } else if (BREAKS.has(name)) out += "\n";
  }
  while (tables.length) {
    endRow();
    out = tables.pop()?.before ?? out;
  }
  return lines(decode(out)).join("\n");
}

const LABEL = /^([\p{L}][^:\t]{0,59}?)\s*:\s*(?!\/\/)(\S.*)$/u;
const MOST = 80;

/**
 * What an email says of each thing it names: "Amount: NGN 5,000.00", or a table with a name and a
 * value in each row. A name with two different values is left out, because one could be a trick.
 */
export function namedIn(words: string): [name: string, value: string][] {
  const found = new Map<string, string | undefined>();
  const add = (name = "", value = "") => {
    const key = tidy(name.replace(/\s*:\s*$/, "")).slice(0, 60);
    const said = tidy(value.replace(/^\s*:\s*/, "")).slice(0, 300);
    if (!/\p{L}/u.test(key) || !said) return;
    if (found.has(key) && found.get(key) !== said) found.set(key, undefined);
    else if (found.size < MOST) found.set(key, said);
  };
  const all = lines(words).map((line) =>
    line
      .split("\t")
      .map(tidy)
      .filter((cell) => cell && cell !== ":"),
  );
  for (let i = 0; i < all.length; i++) {
    const [cells = [], next = []] = [all[i], all[i + 1]];
    if (cells.length > 2 && next.length === cells.length && !cells.some((c) => /\d/.test(c))) {
      for (const [n, name] of cells.entries()) add(name, next[n]);
      i++;
    } else if (
      cells.length > 2 &&
      cells.length % 2 === 0 &&
      cells.every((c, n) => n % 2 || c.endsWith(":"))
    )
      for (let n = 0; n < cells.length; n += 2) add(cells[n], cells[n + 1]);
    else if (cells.length > 1) add(cells[0], cells.slice(1).join(" "));
    else if (cells[0]?.endsWith(":") && next.length === 1 && !LABEL.test(next[0] ?? "")) {
      add(cells[0], next[0]);
      i++;
    } else {
      const [, name, value] = LABEL.exec(cells[0] ?? "") ?? [];
      if (name) add(name, value);
    }
  }
  return [...found].flatMap(([name, value]) => (value === undefined ? [] : [[name, value]]));
}

/** What someone wrote this time, without the earlier mail that they answer. */
export function newWords(text: string): string {
  const kept: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (/^(on\b.{5,200}\bwrote:|-{2,}\s*(original|forwarded) message|-- ?$)/i.test(line.trim()))
      break;
    if (!line.trimStart().startsWith(">")) kept.push(line.replaceAll(/[^\P{Cc}]+/gu, " ").trim());
  }
  return kept
    .join("\n")
    .replaceAll(/\n{3,}/g, "\n\n")
    .trim();
}
