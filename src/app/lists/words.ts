import type { ListChange, ListKind, ListLine } from "../../core/lists.ts";
import { showMoney } from "../../core/money.ts";
import { showPhone } from "../../core/words.ts";
import type { ListPreview } from "../../importer/lists.ts";
import type { Says } from "../what-it-says.tsx";

export const TITLES: Record<ListKind, { title: string; about: string; one: string; many: string }> =
  {
    customers: {
      title: "Customers",
      about: "Names and phone numbers, so we know who an order is from.",
      one: "customer",
      many: "customers",
    },
    products: {
      title: "Products and prices",
      about: "What you sell and the price, so we can check each order.",
      one: "product",
      many: "products",
    },
    balances: {
      title: "Unpaid balances",
      about: "What customers already owe you.",
      one: "unpaid balance",
      many: "unpaid balances",
    },
  };

export const count = (n: number) => n.toLocaleString("en-GB");
export const howMany = (kind: ListKind, n: number) =>
  `${count(n)} ${n === 1 ? TITLES[kind].one : TITLES[kind].many}`;
export const naira = (minor: bigint) => showMoney({ minor, currency: "NGN" });
export const totalOf = (lines: ListLine[]) =>
  lines.reduce((sum, { amount }) => sum + (amount ?? 0n), 0n);

/** A line as a name and what the list says about it. */
export const say = (kind: ListKind, line: ListLine): [string, string] => [
  [line.name, line.unit, line.code].filter(Boolean).join(" · "),
  line.amount !== undefined
    ? naira(line.amount)
    : kind === "products"
      ? "No price"
      : line.phone
        ? showPhone(line.phone)
        : "No phone number",
];

const amounts = (all: bigint[]) => (all.length ? all.map(naira).join(" and ") : "no price");
const change = ({ line, was, is }: ListChange): [string, string] => [
  line.name,
  `${amounts(was)} → ${amounts(is)}`,
];

export type ListState = { problem?: string; roles?: string[]; preview?: Says & { seen: string } };

/** What a file would do, for the owner to accept or not. */
export function saysOf(kind: ListKind, read: ListPreview): NonNullable<ListState["preview"]> {
  const { lines, added, gone, changed, now } = read;
  const rows: [string, string][] = [["In this file", howMany(kind, lines.length)]];
  if (kind === "balances") rows.push(["Total owed to you", naira(totalOf(lines))]);
  if (kind === "products")
    rows.push(["With a price", count(lines.filter((l) => l.amount !== undefined).length)]);
  if (now) {
    rows.push(["New", count(added.length)], ["Not in this file", count(gone.length)]);
    if (kind !== "customers")
      rows.push([kind === "products" ? "Price changed" : "Amount changed", count(changed.length)]);
  }
  if (read.repeats) rows.push(["In the file twice, kept once", count(read.repeats)]);
  if (read.nothing) rows.push(["Owe nothing, skipped", count(read.nothing)]);
  // What changes says most. For a first list, or one with nothing changed, its first lines do.
  const first = [
    ...changed.slice(0, 5).map(change),
    ...gone.slice(0, 5).map((line): [string, string] => [line.name, "Not in this file"]),
    ...added.slice(0, 5).map((line) => say(kind, line)),
  ];
  return {
    rows,
    first: first.length ? first : lines.slice(0, 5).map((line) => say(kind, line)),
    warnings: read.warnings,
    problems: read.problems
      .slice(0, 50)
      .map(
        ({ line, why, kept }) =>
          `Line ${line}: ${why}${kept ? ", so we kept the line without it" : ""}`,
      ),
    seen: now?.id ?? "",
  };
}
