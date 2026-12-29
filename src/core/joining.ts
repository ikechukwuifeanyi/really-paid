/**
 * Which reports are about the same money? See docs/data.md#joining-rules.
 *
 * Joining two payments hides money. Failing to join one counts it twice. When the facts do not
 * settle it, the answer is "ask", and money that waits for a person is not counted.
 */
export type Trust = "claimed" | "reported" | "confirmed";

/** `scheme` names a kind of number that each payment has exactly one of, such as "nip-session". */
export type Reference = { scheme: string; value: string };

export type Fact = {
  id: string;
  connection: string;
  trust: Trust;
  amount: bigint;
  /** Missing means the source did not say. It does not mean zero. */
  fee?: bigint | undefined;
  currency: string;
  /** Milliseconds. An exact time has from = to; a date alone covers its whole day. */
  from: number;
  to: number;
  references: Reference[];
  account?: string | undefined;
  payer?: string | undefined;
};
export type Known = { payment: string; facts: Fact[] };

export type Decision =
  | { do: "join"; payment: string; stated: boolean; reason: string }
  | { do: "new"; reason: string }
  | { do: "ask"; payments: string[]; waiting: string[]; reason: string };

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const CLOSE = 10 * MINUTE;

export function decide(incoming: Fact, payments: Known[], waiting: Fact[]): Decision {
  const near = payments.map((known) => ({ known, view: compare(incoming, known.facts) }));
  const held = waiting
    .filter((fact) => fact.id !== incoming.id)
    .map((fact) => ({ fact, view: compare(incoming, [fact]) }));
  const ask = (reason: string, only: (view: View) => boolean): Decision => ({
    do: "ask",
    payments: near.filter(({ view }) => only(view)).map(({ known }) => known.payment),
    waiting: held.filter(({ view }) => only(view)).map(({ fact }) => fact.id),
    reason,
  });

  const possible = (view: View) => view !== "different";
  // A claim can't settle what the providers' own reports leave open: with the claim's money counted as
  // theirs, the bank's line of it, counted on its own before, would be there a second time.
  const claimed = ({ facts }: Known) => facts.every(({ trust }) => trust === "claimed");
  const settled = (into: Known) =>
    incoming.trust === "claimed" ||
    !claimed(into) ||
    !near.some(({ known, view }) => possible(view) && !claimed(known));

  const views = [...near, ...held].map(({ view }) => view);
  const named = (view: View) => view === "stated" || view === "contradicted";
  if (views.some(named)) {
    const [first] = near.filter(({ view }) => named(view));
    if (first?.view !== "stated" || views.filter(named).length > 1)
      return ask("the reference matches, but something else does not", named);
    if (!settled(first.known))
      return ask("this may be the same money as another payment", possible);
    return { do: "join", payment: first.known.payment, stated: true, reason: "same reference" };
  }

  if (!views.some(possible)) return { do: "new", reason: "we had no payment like it" };
  const fits = near.filter(({ view }) => view === "fits");
  const rivals = views.filter((view) => view === "fits" || view === "rival");
  const [fit] = fits;
  if (fit && rivals.length === 1 && settled(fit.known))
    return {
      do: "join",
      payment: fit.known.payment,
      stated: false,
      reason: "same amount, account and sender, a few minutes apart",
    };
  return ask("this may be the same money as another payment", possible);
}

/**
 * stated: a shared reference, and nothing against it. contradicted: a shared reference, but
 * something disagrees. fits: everything we can compare agrees. rival: close enough that `fits`
 * elsewhere is no longer certain. possible: can't be ruled out. different: other money.
 */
type View = "stated" | "contradicted" | "fits" | "rival" | "possible" | "different";

function compare(incoming: Fact, facts: Fact[]): View {
  if (facts.some((fact) => fact.currency !== incoming.currency)) return "different";
  const shared = facts.some((fact) => sharesReference(incoming, fact));
  // One source reports each payment once, so two of its records are two payments.
  const sameSource = facts.some((fact) => fact.connection === incoming.connection);
  const against = (fact: Fact) =>
    gap(incoming, fact) > reach(incoming, fact) || referencesConflict(incoming, fact);

  if (shared) {
    const sound = !facts.some((fact) => against(fact) || amountsRuleOut(incoming, fact));
    return sound && !sameSource ? "stated" : "contradicted";
  }
  const heard = judges(incoming, facts);
  if (sameSource || otherAmount(incoming, facts) || heard.some(against)) return "different";
  const amounts = heard.map((fact) => amountsAgree(incoming, fact));

  const close = heard.some(
    (fact) => exact(incoming) && exact(fact) && gap(incoming, fact) <= CLOSE,
  );
  // Neither side named a fee, so a small difference is only worth a question when the times are close.
  if (amounts.includes("perhaps a fee") && !amounts.includes("yes"))
    return close ? "rival" : "different";
  if (!close) return "possible";
  const account = heard.some((fact) => sameAccount(incoming.account, fact.account));
  const names = heard.map((fact) => samePayer(incoming.payer, fact.payer));
  if (names.includes("yes") && !names.includes("no")) return account ? "fits" : "rival";
  return names.includes("no") ? "possible" : "rival";
}

/**
 * Whose word decides if a payment is other money. Beside a provider's report a claim has no say, or a
 * false or rounded one would make the bank's line of the same money count a second time.
 */
export function judges<F extends Fact>(incoming: Fact, facts: F[]): F[] {
  if (incoming.trust === "claimed") return facts;
  const solid = facts.filter(({ trust }) => trust !== "claimed");
  return solid.length ? solid : facts;
}

const exact = (fact: Fact) => fact.from === fact.to;
const gap = (a: Fact, b: Fact) => Math.max(0, a.from - b.to, b.from - a.to);
/** Clocks and banks disagree by hours. A date alone may be the day the bank posted it. */
const reach = (a: Fact, b: Fact) => (exact(a) && exact(b) ? DAY : 3 * DAY);

/** "N/A", "0000000" and "123" are typed into reference boxes. They identify nothing. */
export function cleanReference({ scheme, value }: Reference): Reference | undefined {
  const clean = value.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return clean.length >= 6 && new Set(clean).size > 1 ? { scheme, value: clean } : undefined;
}
const cleaned = (fact: Fact) => fact.references.flatMap((r) => cleanReference(r) ?? []);

function sharesReference(a: Fact, b: Fact) {
  const theirs = cleaned(b);
  return cleaned(a).some((r) => theirs.some((s) => s.scheme === r.scheme && s.value === r.value));
}
function referencesConflict(a: Fact, b: Fact) {
  const theirs = cleaned(b);
  return cleaned(a).some((r) => theirs.some((s) => s.scheme === r.scheme && s.value !== r.value));
}

/** A bank may report what is left after the fee, when the POS reports the full amount. */
function amountsAgree(a: Fact, b: Fact): "yes" | "perhaps a fee" | "no" {
  if (a.amount === b.amount) return "yes";
  // Someone's word may not explain a difference away: a claim must state the exact amount.
  if (a.trust === "claimed" || b.trust === "claimed") return "no";
  const [high, low] = a.amount > b.amount ? [a, b] : [b, a];
  if (high.fee !== undefined) return high.amount - high.fee === low.amount ? "yes" : "no";
  const allowance = high.amount / 50n + 100_00n; // 2% and ₦100: wider than usual fees
  return high.amount - low.amount <= allowance ? "perhaps a fee" : "no";
}

/**
 * Amounts that rule out the same money, unless a reference is shared. The POS may state the full amount
 * and the bank what is left after the fee, so a claim has to equal only one of them.
 */
export function otherAmount(incoming: Fact, facts: Fact[]): boolean {
  if (incoming.trust === "claimed") return !facts.some(({ amount }) => amount === incoming.amount);
  return judges(incoming, facts).some((fact) => amountsRuleOut(incoming, fact));
}

/** The same for one report. Quick, to sort out many. */
export const amountsRuleOut = (a: Fact, b: Fact) =>
  a.amount !== b.amount && amountsAgree(a, b) === "no";

/** Banks hide digits: 0123456789 may appear as 012****789. At least three visible digits must agree. */
export function sameAccount(a: string | undefined, b: string | undefined): boolean {
  const tidy = (text = "") => text.toUpperCase().replace(/[\s-]/g, "");
  const [x, y] = [tidy(a), tidy(b)];
  const hidden = (c: string | undefined) => c === "*" || c === "X";
  if (!/^[\dX*]{6,}$/.test(x) || x.length !== y.length) return false;
  let seen = 0;
  for (let i = 0; i < x.length; i++) {
    if (hidden(x[i]) || hidden(y[i])) continue;
    if (x[i] !== y[i]) return false;
    seen++;
  }
  return seen >= 3;
}

/**
 * Names are written in any order, shortened, or with a middle name. "no" means clearly unlike. It
 * never proves other money, because one source may name the person and another their business.
 */
export function samePayer(a: string | undefined, b: string | undefined): "yes" | "no" | "unknown" {
  const words = (text = "") =>
    new Set(
      text
        .normalize("NFKD")
        .replace(/\p{M}/gu, "")
        .toUpperCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((word) => word.length > 1),
    );
  const [x, y] = [words(a), words(b)];
  const [small, large] = x.size <= y.size ? [x, y] : [y, x];
  if (small.size < 2) return "unknown";
  const shared = [...small].filter((word) => large.has(word)).length;
  if (shared === small.size) return "yes";
  return shared === 0 ? "no" : "unknown";
}

/**
 * What the payer paid. A net figure is replaced once a source reports the full one, but a claim never
 * changes what a provider reported: a false screenshot must not raise a payment.
 */
export function paidAmount(facts: Fact[]): bigint {
  const solid = facts.filter((fact) => fact.trust !== "claimed");
  let most = 0n;
  for (const { amount } of solid.length ? solid : facts) if (amount > most) most = amount;
  return most;
}
