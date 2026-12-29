import { nameKey } from "./words.ts";

export const LIST_KINDS = ["customers", "products", "balances"] as const;
export type ListKind = (typeof LIST_KINDS)[number];
export const isListKind = (text: string): text is ListKind =>
  (LIST_KINDS as readonly string[]).includes(text);

/** One line of the owner's own lists. `amount` is a price, or what a customer owes, in kobo. */
export type ListLine = {
  name: string;
  phone?: string;
  code?: string;
  unit?: string;
  amount?: bigint;
};

const keyOf = (kind: ListKind, { name, unit, phone }: ListLine) =>
  [
    nameKey(name),
    kind === "products" ? nameKey(unit ?? "") : "",
    kind === "customers" ? phone : "",
  ].join("|");

/** The amounts under each name, put in order, so that moving lines about changes nothing. */
function grouped(kind: ListKind, lines: ListLine[]) {
  const all = new Map<string, { line: ListLine; amounts: bigint[] }>();
  for (const line of lines) {
    const key = keyOf(kind, line);
    const one = all.get(key) ?? { line, amounts: [] };
    if (line.amount !== undefined) one.amounts.push(line.amount);
    all.set(key, one);
  }
  for (const { amounts } of all.values()) amounts.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return all;
}

export type ListChange = { line: ListLine; was: bigint[]; is: bigint[] };
/** What a new list would add, leave out and change, compared with the one in use. */
export function compareLists(kind: ListKind, now: ListLine[], next: ListLine[]) {
  const [before, after] = [grouped(kind, now), grouped(kind, next)];
  const added = [...after].filter(([key]) => !before.has(key)).map(([, { line }]) => line);
  const gone = [...before].filter(([key]) => !after.has(key)).map(([, { line }]) => line);
  const changed: ListChange[] = [];
  for (const [key, { line, amounts: is }] of after) {
    const was = before.get(key)?.amounts;
    if (was && was.join() !== is.join()) changed.push({ line, was, is });
  }
  return { added, gone, changed };
}
