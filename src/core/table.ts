/** Opening a file someone exported. It is data from outside, so its type and size are checked first. */
export const MOST_LINES = 10_000;
export type Table = { rows: string[][] } | { problem: string };

/** `fewest`: how many columns a line must have for the file to make sense. */
export function openTable(raw: Uint8Array, fewest = 3): Table {
  const starts = (...bytes: number[]) => bytes.every((b, i) => raw[i] === b);
  if (starts(0x50, 0x4b) || starts(0xd0, 0xcf))
    return { problem: "This is an Excel file. In Excel, choose Save As, then CSV, and send that." };
  if (starts(0x25, 0x50, 0x44, 0x46))
    return { problem: "This is a PDF. Ask for a CSV file instead." };
  const text = decode(raw);
  if (!text || /[\0\ufffd]/.test(text)) return { problem: "This is not a CSV file." };

  const separator = separatorOf(text, fewest) ?? (fewest === 1 ? "," : undefined);
  if (!separator) return { problem: "We found no columns. Is this a CSV file?" };
  const rows = split(text, separator);
  if (!rows) return { problem: "A quotation mark is missing, so we can't read the lines." };
  if (rows.length > MOST_LINES)
    return {
      problem: `It has more than ${MOST_LINES} lines, the most that one file can have.`,
    };
  return { rows };
}

function decode(raw: Uint8Array): string | undefined {
  if (raw[0] === 0xff && raw[1] === 0xfe) return new TextDecoder("utf-16le").decode(raw);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(raw);
  } catch {
    // Older Windows programs. Every byte has a meaning, so a file that is not text is caught by NUL.
    return new TextDecoder("windows-1252").decode(raw);
  }
}

/** The one that splits the most lines into the same number of columns. */
function separatorOf(text: string, fewest: number): string | undefined {
  const sample = text.slice(0, 50_000);
  const score = (separator: string) => {
    const widths = new Map<number, number>();
    for (const { length } of split(sample, separator, true) ?? [])
      if (length >= Math.max(2, fewest)) widths.set(length, (widths.get(length) ?? 0) + 1);
    return Math.max(0, ...widths.values());
  };
  const [best] = [",", ";", "\t", "|"]
    .map((separator) => ({ separator, score: score(separator) }))
    .sort((a, b) => b.score - a.score);
  return best?.score ? best.separator : undefined;
}

/** Commas and line breaks inside quotation marks belong to the text. "" inside them is one mark. */
function split(text: string, separator: string, cut = false): string[][] | undefined {
  const rows: string[][] = [];
  let [row, cell, quoted] = [[] as string[], "", false];
  const endCell = () => {
    row.push(cell.trim());
    cell = "";
  };
  const endRow = () => {
    endCell();
    rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"' && !cell.trim()) {
      quoted = true;
      cell = "";
    } else if (c === separator) endCell();
    else if (c === "\n" || (c === "\r" && text[i + 1] !== "\n")) endRow();
    else if (c !== "\r") cell += c;
    if (rows.length > MOST_LINES) return rows;
  }
  if (quoted && !cut) return undefined;
  if (cell || row.length) endRow();
  return rows;
}
