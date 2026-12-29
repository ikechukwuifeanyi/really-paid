import { samePayer, type Trust } from "./joining.ts";

/** What the payments matched to an order are worth today, by how sure we are of them. */
export type Received = Record<Trust, bigint>;
export type Standing = {
  state: "paid" | "awaiting" | "part" | "unpaid";
  owed: bigint;
  /** Paid beyond the total. */
  over: bigint;
};

/** Someone's word settles nothing, and only confirmed money makes an order paid. */
export function standing(total: bigint, { reported, confirmed }: Received): Standing {
  const solid = reported + confirmed;
  return {
    state:
      confirmed >= total ? "paid" : solid >= total ? "awaiting" : solid > 0n ? "part" : "unpaid",
    owed: solid < total ? total - solid : 0n,
    over: solid > total ? solid - total : 0n,
  };
}

/**
 * The most of a payment that fits an order. A claim fills only what no other claim fills. Real money
 * may replace a claim, or a false screenshot would keep it out.
 */
export function mostFor(total: bigint, received: Received, free: bigint, trust: Trust): bigint {
  const { owed } = standing(total, received);
  const room = trust === "claimed" ? owed - received.claimed : owed;
  if (room <= 0n || free <= 0n) return 0n;
  return room < free ? room : free;
}

export type Pair = { customer: string; payer: string | null; owed: bigint; free: bigint } & {
  /** The shop gave this payment's own number. */
  named?: boolean;
};
export type Clue = "named" | "amount" | "name";

/** Why a payment and an order may belong together. A person decides: a wrong match releases goods. */
export function clues({ customer, payer, owed, free, named }: Pair): Clue[] {
  const found: Clue[] = [];
  if (named) found.push("named");
  if (owed === free) found.push("amount");
  if (samePayer(customer, payer ?? undefined) === "yes") found.push("name");
  return found;
}

const NUMBERED =
  /(?:(?<!\p{L})(?:orders?|ord|invoice|inv)[\s:._/-]*(?:(?:no|number|num)[\s:._/-]*)?#?\s*|#\s*)0*(\d{1,15})(?!\d)/giu;
/** What follows, when the number is a part of something longer, one of two, or how many of a thing. */
const NOT_ONE =
  /^(?:\p{L}|[_-]\p{L}|\s*[.,/_–-]\s*\d|\s*(?:and|&|\+|,|or|to)\s*#?\s*\d|\s*x\s*\p{L}|\s+(?!thanks)(?:kg|carton|ctn|pack|pc|dozen|\p{L}+s)(?!\p{L}))/iu;

/**
 * The order that a transfer's words name: "order 12", "ORD-0012", "inv no 12", "#12". A number by
 * itself could be anything, and in "order 2 bags" it is how many. Words with two numbers, or with one
 * that is unclear, name none: a person can always match it.
 */
export function orderNamed(words: string[]): string | undefined {
  const all = words.flatMap((one) =>
    [...one.matchAll(NUMBERED)].map((m) => ({
      number: m[1],
      clear: !NOT_ONE.test(one.slice(m.index + m[0].length)),
    })),
  );
  const found = new Set(all.map(({ number }) => number));
  return found.size === 1 && all.every(({ clear }) => clear) ? [...found][0] : undefined;
}

/** Those with a clue, the best first. Among equals, the order given stays. */
export function suggest<T>(from: T[], pair: (one: T) => Pair, most = 5): { one: T; why: Clue[] }[] {
  const worth = (why: Clue[]) =>
    (why.includes("named") ? 4 : 0) +
    (why.includes("amount") ? 2 : 0) +
    (why.includes("name") ? 1 : 0);
  return from
    .map((one) => ({ one, why: clues(pair(one)) }))
    .filter(({ why }) => why.length)
    .sort((a, b) => worth(b.why) - worth(a.why))
    .slice(0, most);
}
