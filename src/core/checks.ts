import type { ListKind, ListLine } from "./lists.ts";
import { showMoney } from "./money.ts";
import type { Order } from "./order.ts";
import { nameKey } from "./words.ts";

/** The lists in use. One that was never sent is missing, and then nothing is said about it. */
export type Lists = Partial<Record<ListKind, ListLine[]>>;
export type Doubt = {
  /** The place of the line it is about, from 1. Nothing: it is about the customer. */
  line?: number;
  kind: "unknown" | "several" | "no price" | "price" | "discount" | "owes";
  text: string;
};
export type Checked = {
  doubts: Doubt[];
  /** The product on the list for each line, when it is certain which one it is. */
  products: (ListLine | undefined)[];
  /** Worth knowing, but no reason to stop. */
  notes: string[];
};

const FEW = 3;
/** "Rice, 50 kg (bag, code R50)" */
const inFull = ({ name, unit, code }: ListLine) => {
  const more = [unit, code && `code ${code}`].filter(Boolean).join(", ");
  return more ? `${name} (${more})` : name;
};

/** Every way a product can be written: its name, its name with its unit, or its code. */
function productsByKey(products: ListLine[]) {
  const all = new Map<string, Set<ListLine>>();
  for (const product of products) {
    const { name, unit, code } = product;
    for (const words of [name, unit && `${name} ${unit}`, unit && `${unit} ${name}`, code]) {
      if (!words) continue;
      const key = nameKey(words);
      all.set(key, (all.get(key) ?? new Set()).add(product));
    }
  }
  return all;
}

/** The same thing at the same price, listed twice under two codes, is one answer. */
const alike = (a: ListLine, b: ListLine) =>
  a.amount === b.amount &&
  nameKey(a.name) === nameKey(b.name) &&
  nameKey(a.unit ?? "") === nameKey(b.unit ?? "");

/** The one product, when all that fit are the same. */
const certain = (fits: ListLine[]) =>
  fits.every((other) => alike(fits[0] as ListLine, other)) ? fits[0] : undefined;

/** Finds the one product that some words name for certain. Nearly the same is not enough. */
export function productFinder(products: ListLine[]) {
  const known = productsByKey(products);
  return (what: string) => certain([...(known.get(nameKey(what)) ?? [])]);
}

/**
 * Compares an order with the owner's own lists. It only asks: nothing is changed or filled in, and a
 * product that is nearly the same is still unknown.
 */
export function checkOrder(order: Order, lists: Lists): Checked {
  const { currency, customer, lines } = order;
  const money = (minor: bigint) => showMoney({ minor, currency });
  const found: Checked = { doubts: [], products: lines.map(() => undefined), notes: [] };

  const who = nameKey(customer);
  const owed = (lists.balances ?? [])
    .filter(({ name }) => nameKey(name) === who)
    .reduce((sum, { amount }) => sum + (amount ?? 0n), 0n);
  if (owed)
    found.doubts.push({
      kind: "owes",
      text: `A customer with this name already owes ${money(owed)}.`,
    });
  if (lists.customers) {
    const same = lists.customers.filter(({ name }) => nameKey(name) === who).length;
    if (!same) found.notes.push(`${customer} is not on your list of customers.`);
    if (same > 1) found.notes.push(`${same} customers on your list have this name.`);
  }

  const known = lists.products && productsByKey(lists.products);
  if (!known) found.notes.push("You have not sent a price list, so we could not check the prices.");
  for (const [i, { what, price }] of lines.entries()) {
    const doubt = (kind: Doubt["kind"], text: string) =>
      found.doubts.push({ line: i + 1, kind, text });
    if (price < 0n) {
      doubt("discount", `This takes ${money(-price)} off.`);
      continue;
    }
    if (!known) continue;
    const fits = [...(known.get(nameKey(what)) ?? [])];
    if (!fits.length) {
      doubt("unknown", `“${what}” is not on your price list.`);
      continue;
    }
    const product = certain(fits);
    if (!product) {
      const some = fits.slice(0, FEW).map((p) => {
        const each = p.amount === undefined ? "no price" : money(p.amount);
        return `${inFull(p)} at ${each}`;
      });
      const rest = fits.length > FEW ? `, and ${fits.length - FEW} more` : "";
      doubt("several", `It could be one of these on your list: ${some.join("; ")}${rest}.`);
      continue;
    }
    found.products[i] = product;
    if (product.amount === undefined) doubt("no price", "Your list has no price for it.");
    else if (product.amount !== price)
      doubt(
        "price",
        `${money(price)} is ${price < product.amount ? "less" : "more"} than your price of ${money(product.amount)}.`,
      );
  }
  return found;
}
