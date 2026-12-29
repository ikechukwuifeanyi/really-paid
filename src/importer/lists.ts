import { compareLists, type ListChange, type ListKind, type ListLine } from "../core/lists.ts";
import { nameKey } from "../core/words.ts";
import { addImport, type ListNow, listNow, openImportFile } from "../db/lists.ts";
import type { Database } from "../db/pool.ts";
import { type ListReading, openList, readList } from "./read.ts";

export type ListPreview = ListReading & {
  /** The list in use now, which the file would replace. */
  now: ListNow | undefined;
  added: ListLine[];
  gone: ListLine[];
  changed: ListChange[];
  /** Reasons to look again. The owner must accept them before the list is used. */
  warnings: string[];
};

const some = (count: number, one: string, many: string) =>
  count === 1 ? `1 ${one}` : `${count} ${many}`;

/** Products that share a name and unit, but not a price: an order for one can't be checked. */
function unclearPrices(lines: ListLine[]): number {
  const prices = new Map<string, Set<string>>();
  for (const { name, unit, amount } of lines) {
    const key = `${nameKey(name)}|${nameKey(unit ?? "")}`;
    prices.set(key, (prices.get(key) ?? new Set()).add(`${amount}`));
  }
  return [...prices.values()].filter(({ size }) => size > 1).length;
}

/** What a file would do to the list in use, with nothing changed yet. */
export async function previewList(
  pool: Database,
  kind: ListKind,
  body: Buffer,
  roles: string[],
): Promise<ListPreview | { problem: string }> {
  const opened = openList(kind, body);
  if ("problem" in opened) return opened;
  const read = readList(kind, opened, roles);
  if ("problem" in read) return read;
  if (!read.lines.length)
    return { problem: read.problems[0]?.why ?? "Nothing in this file can be used." };
  const now = await listNow(pool, kind);
  const compared = compareLists(kind, now?.lines ?? [], read.lines);

  const warnings: string[] = [];
  const left = read.problems.filter(({ kept }) => !kept).length;
  if (left) warnings.push(`${some(left, "line is", "lines are")} left out. See why below.`);
  if (read.problems.length > left)
    warnings.push(
      `${some(read.problems.length - left, "line is", "lines are")} kept without a phone number or code that is unclear.`,
    );
  // A customer who has paid leaves the list of balances, so that is no surprise.
  if (compared.gone.length && kind !== "balances")
    warnings.push(
      `${some(compared.gone.length, "line", "lines")} on your list now would go, because this file takes the place of the whole list.`,
    );
  if (kind === "products") {
    if (read.lines.every(({ amount }) => amount === undefined))
      warnings.push("No product has a price, so prices in orders can't be checked.");
    const unclear = unclearPrices(read.lines);
    if (unclear)
      warnings.push(
        `${some(unclear, "product is", "products are")} listed with more than one price. An order for one is always asked about.`,
      );
  }
  return { ...read, ...compared, now, warnings };
}

export type Accepted = "accepted" | "gone" | "moved" | "not sure" | { problem: string };

/** Puts a file in use. Everything is worked out again here, so an old page can't skip a warning. */
export async function acceptList(
  pool: Database,
  given: { kind: ListKind; file: string; roles: string[]; seen: string | undefined; sure: boolean },
  actor: string,
): Promise<Accepted> {
  const { kind, file, roles, seen, sure } = given;
  const body = await openImportFile(pool, kind, file);
  if (!body) return "gone";
  const preview = await previewList(pool, kind, body, roles);
  if ("problem" in preview) return preview;
  if (preview.now?.id !== seen) return "moved";
  if (preview.warnings.length && !sure) return "not sure";
  const { lines } = preview;
  return (await addImport(pool, { kind, file, columns: roles, lines, seen }, actor))
    ? "accepted"
    : "moved";
}
