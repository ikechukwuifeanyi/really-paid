import { readMoney } from "./money.ts";
import { tidy } from "./words.ts";

/** Quantity is in thousandths and price in kobo, so nothing is ever a decimal. */
export type OrderLine = { what: string; quantity: bigint; price: bigint; amount: bigint };
export type Order = {
  customer: string;
  note: string | undefined;
  currency: string;
  lines: OrderLine[];
  total: bigint;
};
export type TypedLine = { what: string; quantity: string; price: string };
export type TypedOrder = { customer: string; note: string; lines: TypedLine[] };

export const MOST_LINES = 200;
const MOST = 1_000_000_000n; // a million of something
const LARGEST = 10n ** 15n;

/** "2", "2.5" or "1,000". Empty means one. "1.5000" and "2 cartons" are unclear, so they are asked about. */
export function readQuantity(text: string): bigint | undefined {
  const t = text.trim();
  if (!t) return 1000n;
  const found = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,3}))?$/.exec(t);
  if (!found) return undefined;
  const [, whole = "", part = ""] = found;
  const milli = BigInt(whole.replaceAll(",", "")) * 1000n + BigInt(part.padEnd(3, "0"));
  return milli > 0n && milli <= MOST ? milli : undefined;
}

/** A price for one. "-500" is a discount, and "0" is free. */
export function readPrice(text: string, currency: string): bigint | undefined {
  const t = text.trim();
  const less = /^[-−]/.test(t);
  const read = readMoney(less ? t.slice(1) : t, currency);
  if (!read.ok) return read.why === "zero" ? 0n : undefined;
  return less ? -read.money.minor : read.money.minor;
}

/** To the nearest kobo, with a half away from zero. The database checks it the same way. */
export function lineAmount(quantity: bigint, price: bigint): bigint {
  const size = quantity * (price < 0n ? -price : price);
  const rounded = (size + 500n) / 1000n;
  return price < 0n ? -rounded : rounded;
}

/** Checks what a person typed. The first thing that is wrong is said, with where it is. */
export function readOrder(
  typed: TypedOrder,
  currency = "NGN",
): { order: Order } | { problem: string } {
  const customer = tidy(typed.customer);
  if (!customer) return { problem: "Say who the customer is." };
  if (customer.length > 200) return { problem: "The customer's name is too long." };
  const note = typed.note.replaceAll(/[^\P{Cc}\n]+/gu, " ").trim();
  if (note.length > 1000) return { problem: "The note is too long." };

  const lines: OrderLine[] = [];
  for (const [i, line] of typed.lines.entries()) {
    const what = tidy(line.what);
    if (!what && !line.price.trim() && !line.quantity.trim()) continue;
    const problem = (why: string) => ({ problem: `Line ${i + 1}: ${why}` });
    if (!what) return problem("say what it is.");
    if (what.length > 200) return problem("the description is too long.");
    const quantity = readQuantity(line.quantity);
    if (!quantity) return problem("the quantity must be a number, such as 2 or 2.5.");
    const price = readPrice(line.price, currency);
    if (price === undefined) return problem("the price must be an amount, such as 5,000.");
    lines.push({ what, quantity, price, amount: lineAmount(quantity, price) });
  }
  if (!lines.length) return { problem: "Add at least one line." };
  if (lines.length > MOST_LINES)
    return { problem: `An order can have ${MOST_LINES} lines at most.` };
  const total = lines.reduce((sum, { amount }) => sum + amount, 0n);
  if (total <= 0n) return { problem: "The total must be more than zero." };
  if (total >= LARGEST || lines.some(({ amount }) => amount >= LARGEST || -amount >= LARGEST))
    return { problem: "The total is too large." };
  return { order: { customer, note: note || undefined, currency, lines, total } };
}

/** True when nothing a person typed is different. */
export function sameOrder(a: Order, b: Order): boolean {
  const all = ({ customer, note, currency, lines }: Order) =>
    JSON.stringify([
      customer,
      note ?? "",
      currency,
      ...lines.map(({ what, quantity, price }) => [what, String(quantity), String(price)]),
    ]);
  return all(a) === all(b);
}

export function showQuantity(milli: bigint): string {
  const whole = String(milli / 1000n).replace(/\B(?=(\d{3})+$)/g, ",");
  const part = String(milli % 1000n)
    .padStart(3, "0")
    .replace(/0+$/, "");
  return part ? `${whole}.${part}` : whole;
}

type Version = Omit<Order, "currency"> & { cancelled: boolean };
/** What changed between two versions, in the words of the screen. */
export function changes(
  before: Version,
  after: Version,
  money: (minor: bigint) => string,
): string[] {
  const found: string[] = [];
  if (before.cancelled !== after.cancelled)
    found.push(after.cancelled ? "cancelled it" : "opened it again");
  if (before.customer !== after.customer)
    found.push(`changed the customer from ${before.customer} to ${after.customer}`);
  const say = (l: OrderLine) => `${showQuantity(l.quantity)} × ${l.what} at ${money(l.price)}`;
  const [was, is] = [before.lines.map(say), after.lines.map(say)];
  const without = (from: string[], other: string[]) => {
    const left = [...other];
    return from.filter((one) => {
      const at = left.indexOf(one);
      if (at >= 0) left.splice(at, 1);
      return at < 0;
    });
  };
  for (const one of without(was, is)) found.push(`took off ${one}`);
  for (const one of without(is, was)) found.push(`added ${one}`);
  if (before.total !== after.total)
    found.push(`changed the total from ${money(before.total)} to ${money(after.total)}`);
  if (before.note !== after.note) found.push("changed the note");
  if (!found.length) found.push("changed the order of the lines");
  return found;
}
