import type { ListLine } from "./lists.ts";
import { hideNumbers } from "./reading.ts";
import { readByRules } from "./rules.ts";

/** One message that a customer wrote in a chat. */
export type Said = {
  /** The provider's own number for it. The same message must always give the same number. */
  record: string;
  /** Who wrote it, always the same for one person. */
  customer: string;
  name?: string | undefined;
  phone?: string | undefined;
  at: number;
  words: string;
  /** An order whatever its words are, such as a cart. */
  sure?: boolean | undefined;
};

const MINUTE = 60_000;
/** People order in several short messages. Quiet for this long, they have finished. */
const QUIET = 2 * MINUTE;
/** Someone who never stops writing must not hold an order back. */
const LONGEST = 10 * MINUTE;
const EARLIEST = Date.UTC(2000, 0, 1);
/** Leaves room below what one message to be read may hold. */
const FULL = 9000;

/** Nothing from outside is trusted to be sensible. Returns what is wrong, or nothing. */
export function saidProblem(one: Said, now = Date.now()): string | undefined {
  const short = (text: unknown, most: number) =>
    typeof text === "string" && text.trim() !== "" && text.length <= most && !/\p{Cc}/u.test(text);
  if (!short(one.record, 500) || !short(one.customer, 200)) return "it has no usable number";
  if (!Number.isSafeInteger(one.at) || one.at < EARLIEST || one.at > now + 1440 * MINUTE)
    return "its date is not possible";
  if ((one.name && !short(one.name, 200)) || (one.phone && !short(one.phone, 40)))
    return "its sender is not usable";
  if (typeof one.words !== "string" || !one.words.trim() || one.words.length > 5000)
    return "its words are not usable";
  // The database can hold no NUL.
  return one.words.includes("\0") ? "it holds characters that can't be shown" : undefined;
}

export type Kept = { customer: string; words: string; sure: boolean; received: number };

/**
 * What each customer wrote in one go, once they have finished. `lines` are in the order they were
 * sent. What is still being written is left out.
 */
export function together<K extends Kept>(lines: K[], now: number): K[][] {
  const by = new Map<string, K[]>();
  for (const line of lines) by.set(line.customer, [...(by.get(line.customer) ?? []), line]);
  return [...by.values()]
    .filter((said) => {
      const times = said.map(({ received }) => received);
      return now - Math.max(...times) >= QUIET || now - Math.min(...times) >= LONGEST;
    })
    .flatMap((said) => {
      const parts: K[][] = [[]];
      let size = 0;
      for (const one of said) {
        size += one.words.length + 1;
        if (size > FULL && parts.at(-1)?.length) {
          parts.push([]);
          size = one.words.length + 1;
        }
        parts.at(-1)?.push(one);
      }
      return parts;
    });
}

const COUNTED =
  /(?:\b\d+|\b(?:a|one|two|three|four|five|six|seven|eight|nine|ten|half))\s*x?\s*(?:bags?|cartons?|packs?|packets?|tins?|gallons?|crates?|bottles?|sachets?|pieces?|pcs|rolls?|cups?|box(?:es)?|dozens?|kegs?|baskets?|litres?|kg)\b/i;
const ASKS = /\b(?:order|buy|supply|deliver|send me|i want|i need|bring)\b/i;
/** A question about a price, or talk about an order that is there already. */
const TALK =
  /\b(?:how much|price|paid|payment|receipt|account|where is|when will|not yet|thank)\b/i;

/**
 * May this be an order? When in doubt it is: a person can say no in one press, and an order that was
 * taken for talk is a customer lost.
 */
export function mayBeOrder(words: string, products: ListLine[]): boolean {
  if (readByRules(hideNumbers(words), products).lines.length) return true;
  return words.split("\n").some((l) => COUNTED.test(l) || (ASKS.test(l) && !TALK.test(l)));
}
