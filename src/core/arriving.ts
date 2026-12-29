import { CURRENCIES, readMoney } from "./money.ts";
import { type Order, readOrder, sameOrder, type TypedLine, type TypedOrder } from "./order.ts";

/** One order as a shop states it, each time it says something about it. */
export type Incoming = {
  /** The shop's own number for it, which never changes. */
  record: string;
  /** The number that the shop shows people. */
  number: string;
  /** When the customer placed it. Empty when the shop only says that it is gone. */
  placed?: number | undefined;
  /** When the shop last changed it. */
  changed: number;
  /** "closed": cancelled, given back or thrown away. "unfinished": the customer has not placed it. */
  state: "open" | "closed" | "unfinished";
  /** What was ordered, written the way a person would type it. */
  typed: TypedOrder;
  currency: string;
  /** What the shop says it comes to. It is only used to check the lines. */
  total: string;
  /** The payment company's number for the payment, when the shop knows it. Never proof of payment. */
  reference?: string | undefined;
  /** The whole order as the customer wrote it, when it has no fields. A person makes the order. */
  words?: string | undefined;
};
/** Kept each time, so that two of them can be compared. */
export type Content = Pick<Incoming, "typed" | "currency" | "total" | "number"> & {
  reference?: string | undefined;
  words?: string | undefined;
};

const DAY = 86_400_000;
const EARLIEST = Date.UTC(2000, 0, 1);

/** Nothing a shop sends is trusted to be sensible. Returns what is wrong, or nothing. */
export function incomingProblem(one: Incoming, now = Date.now()): string | undefined {
  const { record, number, placed, changed, state, typed, currency, total, reference } = one;
  const { words: written = "" } = one;
  const short = (text: unknown, most: number) =>
    typeof text === "string" && text.trim() !== "" && text.length <= most && !/\p{Cc}/u.test(text);
  if (!short(record, 200) || !short(number, 100)) return "it has no usable number";
  if (!["open", "closed", "unfinished"].includes(state)) return "its state is unknown";
  for (const at of placed === undefined ? [changed] : [placed, changed])
    if (!Number.isSafeInteger(at) || at < EARLIEST || at > now + DAY)
      return "its date is not possible";
  if (reference !== undefined && !short(reference, 200)) return "its payment number is not usable";
  if (!/^[A-Z]{3}$/.test(currency) || !short(total, 40)) return "its total is not usable";
  const words = [typed.customer, typed.note, ...typed.lines.flatMap((l) => Object.values(l))];
  if (
    written.length > 9000 ||
    typed.lines.length > 1000 ||
    words.some((w) => typeof w !== "string" || w.length > 5000)
  )
    return "it is too long";
  // The database can hold no NUL.
  if ([written, ...words].some((w) => w.includes("\0")))
    return "it holds characters that can't be shown";
  return undefined;
}

/** An amount in kobo, written the way a person would type it. */
export function plainAmount(minor: bigint): string {
  const size = minor < 0n ? -minor : minor;
  const part = String(size % 100n).padStart(2, "0");
  return `${minor < 0n ? "-" : ""}${size / 100n}${part === "00" ? "" : `.${part}`}`;
}

/** A line of which only the whole price is known. The price for one is given only when it is exact. */
export function lineFor(what: string, quantity: unknown, total: bigint): TypedLine {
  const count =
    Number.isSafeInteger(quantity) && Number(quantity) > 0 ? BigInt(Number(quantity)) : 0n;
  if (count && total % count === 0n)
    return { what: what.slice(0, 200), quantity: String(count), price: plainAmount(total / count) };
  const many = typeof quantity === "number" && quantity !== 1 ? `${quantity} × ` : "";
  return { what: `${many}${what}`.slice(0, 200), quantity: "1", price: plainAmount(total) };
}

/** The order it makes, or why a person must look at it. The lines must come to the shop's own total. */
export function asOrder({
  typed,
  currency,
  total,
  words,
}: Pick<Incoming, "typed" | "currency" | "total" | "words">):
  | { order: Order }
  | { problem: string } {
  if (words) return { problem: "The customer wrote it in their own words." };
  if (currency !== "NGN" || !CURRENCIES.includes(currency))
    return { problem: `It is priced in ${currency}, and orders here are in naira.` };
  const read = readOrder(typed, currency);
  if ("problem" in read) return read;
  const said = readMoney(total, currency);
  if (!said.ok || said.money.minor !== read.order.total)
    return { problem: `The lines don't add up to the shop's total of ${total}.` };
  return read;
}

/** What a person reads when it can't become an order by itself. */
export function inPlainWords(
  { number, typed, currency, total, words }: Content,
  problem: string,
): string {
  if (words)
    return `${words}\n\n${[typed.customer, typed.note].filter(Boolean).join("\n")}`.slice(
      0,
      10_000,
    );
  const lines = typed.lines.map(
    ({ what, quantity, price }) => `${quantity || "1"} × ${what} at ${price} each`,
  );
  return [
    `Order ${number} from ${typed.customer || "a customer with no name"}`,
    ...lines,
    `Total: ${total} ${currency}`,
    ...(typed.note ? [typed.note] : []),
    `We could not make this into an order for you. ${problem}`,
  ]
    .join("\n")
    .slice(0, 10_000);
}

export type Known = {
  /** What the shop said last. */
  last: { changed: number; state: Incoming["state"]; same: boolean } | undefined;
  /** The order it became. `ours` when no person has changed it since the shop did. */
  order: { now: Order; cancelled: boolean; ours: boolean } | undefined;
  /** When the shop was connected. */
  connected: number;
};
export type Step =
  "late" | "old" | "same" | "skip" | "add" | "words" | "change" | "cancel" | "reopen" | "apart";

/**
 * What to do with what a shop says. Its changes are followed until a person changes the order here.
 * After that a person's word stands, and the difference is shown ("apart").
 */
export function decideArrival(
  { changed, placed, state }: Pick<Incoming, "changed" | "placed" | "state">,
  order: Order | undefined,
  { last, order: known, connected }: Known,
): Step {
  if (last && changed < last.changed) return "late";
  const same = last?.same && last.state === state;
  if (!known) {
    if (state !== "open") return "skip";
    // What was sold before it was connected has been dealt with somewhere else.
    if (placed !== undefined && placed < connected) return "old";
    if (same) return "same";
    return order ? "add" : "words";
  }
  if (state === "unfinished" || same) return "same";
  const already =
    state === "closed"
      ? known.cancelled
      : !known.cancelled && order !== undefined && sameOrder(order, known.now);
  if (already) return "same";
  if (!known.ours || (state === "open" && !order)) return "apart";
  if (state === "closed") return "cancel";
  return known.cancelled ? "reopen" : "change";
}
