import { expect, test } from "vitest";
import {
  decide,
  type Fact,
  type Known,
  paidAmount,
  sameAccount,
  samePayer,
} from "../src/core/joining.ts";
import { random } from "./random.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOON = Date.UTC(2026, 11, 1, 11);
const MIDNIGHT = Date.UTC(2026, 10, 30, 23); // midnight in Lagos

let serial = 0;
const at = (time: number) => ({ from: time, to: time });
const onDay = (time: number) => {
  const from = MIDNIGHT + Math.floor((time - MIDNIGHT) / DAY) * DAY;
  return { from, to: from + DAY - 1 };
};
const session = (value: string) => [{ scheme: "nip-session", value }];
const fact = (given: Partial<Fact> = {}): Fact => ({
  id: `fact-${++serial}`,
  connection: "pos",
  trust: "reported",
  amount: 5_000_00n,
  currency: "NGN",
  ...at(NOON),
  references: [],
  account: "0123456789",
  payer: "Ada Obi",
  ...given,
});
const known = (...facts: Fact[]): Known => ({ payment: `payment-${++serial}`, facts });
const alert = (given: Partial<Fact> = {}) => fact({ connection: "alert", ...given });

test("the first report of money is a new payment", () => {
  expect(decide(fact(), [], [])).toMatchObject({ do: "new" });
});

test("a shared reference joins, however the sources write it", () => {
  const paid = known(fact({ references: session("0000-1326 1201 1200") }));
  const second = alert({
    references: session("000013261201 1200"),
    payer: undefined,
    account: undefined,
    ...onDay(NOON),
  });
  expect(decide(second, [paid], [])).toMatchObject({
    do: "join",
    payment: paid.payment,
    stated: true,
  });
});

test("without a reference, one close and complete match joins, and says it was worked out", () => {
  const paid = known(fact());
  expect(decide(alert(at(NOON + 9 * MINUTE)), [paid], [])).toMatchObject({
    do: "join",
    payment: paid.payment,
    stated: false,
  });
});

test("two equal payments close together ask a person", () => {
  const [a, b] = [known(fact()), known(fact(at(NOON + 3 * MINUTE)))];
  expect(decide(alert(at(NOON + MINUTE)), [a, b], [])).toMatchObject({
    do: "ask",
    payments: [a.payment, b.payment],
  });
});

test("a good match still asks when a nameless payment is just as close", () => {
  const nameless = known(fact({ payer: undefined }));
  expect(decide(alert(), [known(fact()), nameless], [])).toMatchObject({ do: "ask" });
});

test.each([
  ["the payer is missing", alert({ payer: undefined })],
  ["the payer looks different", alert({ payer: "Bright Stores Ltd" })],
  ["the account is missing", alert({ account: undefined })],
  ["the time is hours away", alert(at(NOON + 5 * HOUR))],
  ["only the date is known", alert(onDay(NOON))],
  ["the bank posted it two days later", alert(onDay(NOON + 2 * DAY))],
  ["a fee may explain the difference", alert({ amount: 4_950_00n })],
])("it asks when %s", (_, incoming) => {
  expect(decide(incoming, [known(fact())], [])).toMatchObject({ do: "ask" });
});

test.each([
  ["another reference of the same kind", alert({ references: session("222222222223") })],
  ["another currency", alert({ currency: "USD" })],
  ["another amount", alert({ amount: 6_000_00n })],
  ["a time days away", alert(at(NOON + 2 * DAY))],
  ["the same source", fact()],
])("%s is other money", (_, incoming) => {
  const paid = known(fact({ references: session("111111111112") }));
  expect(decide(incoming, [paid], [])).toMatchObject({ do: "new" });
});

test("a named fee explains the difference; a fee that doesn't add up does not", () => {
  const paid = known(fact({ fee: 50_00n }));
  expect(decide(alert({ amount: 4_950_00n }), [paid], [])).toMatchObject({ do: "join" });
  expect(decide(alert({ amount: 4_900_00n }), [paid], [])).toMatchObject({ do: "new" });
  expect(paidAmount([alert({ amount: 4_950_00n }), ...paid.facts])).toBe(5_000_00n);
});

test("the same reference with different facts asks, and never joins quietly", () => {
  const references = session("111111111112");
  const paid = known(fact({ references }));
  for (const odd of [
    alert({ references, amount: 9_000_00n }),
    alert({ references, ...at(NOON + 30 * DAY) }), // terminal numbers are used again
    fact({ references }), // one source, two records
  ])
    expect(decide(odd, [paid], [])).toMatchObject({ do: "ask", payments: [paid.payment] });
  const other = known(fact({ references }));
  expect(decide(alert({ references }), [paid, other], [])).toMatchObject({ do: "ask" });
});

test("a report that matches a waiting one also waits, or its money would count twice", () => {
  const waiting = alert({ references: session("111111111112") });
  const statement = fact({ connection: "statement", references: session("111111111112") });
  expect(decide(statement, [], [waiting])).toMatchObject({ do: "ask", waiting: [waiting.id] });
  expect(decide(fact({ connection: "statement" }), [], [alert()])).toMatchObject({ do: "ask" });
});

test("a claim never raises a payment or explains away a difference", () => {
  const references = session("111111111112");
  const real = fact({ references });
  const screenshot = alert({ trust: "claimed", references, amount: 5_050_00n });
  expect(decide(screenshot, [known(real)], [])).toMatchObject({ do: "ask" });
  expect(paidAmount([real, screenshot])).toBe(5_000_00n);
  expect(paidAmount([screenshot])).toBe(5_050_00n);
});

test("a claim on a payment never hides it from a surer report", () => {
  const real = fact({ fee: 75_00n });
  const net = fact({ connection: "bank", trust: "confirmed", amount: 4_925_00n, ...onDay(NOON) });
  const claim = (given: Partial<Fact> = {}) => alert({ trust: "claimed", ...given });
  const alone = decide(net, [known(real)], []);
  expect(alone).toMatchObject({ do: "ask" });
  for (const said of [
    claim(), // the full amount, when the bank shows what is left after the fee
    claim({ references: session("999999999998") }),
    claim(at(NOON - 20 * HOUR)),
  ]) {
    const bank = { ...net, references: session("111111111112") };
    expect(decide(bank, [known(real, said)], [])).toMatchObject({ do: "ask" });
  }
  // The number they share may be only the claim's word, so everything must agree before they join.
  const shared = session("111111111112");
  expect(
    decide({ ...net, references: shared }, [known(real, claim({ references: shared }))], []),
  ).toMatchObject({ do: "ask" });
  // Exact times: the claim may not turn a question into other money, or into a join.
  const nameless = fact({ payer: undefined });
  const second = fact({ connection: "bank", ...at(NOON + MINUTE) });
  expect(decide(second, [known(nameless, claim())], [])).toMatchObject({ do: "ask" });
  // The bank came between the claim and the POS: the claim may not settle which money the POS means.
  const [first, bank] = [known(claim({ references: session("111111111112") })), known(net)];
  expect(decide(net, [first], [])).toMatchObject({ do: "new" });
  for (const references of [session("111111111112"), []])
    expect(decide({ ...real, references }, [first, bank], [])).toMatchObject({
      do: "ask",
      payments: [first.payment, bank.payment],
    });
  expect(decide(real, [first], [])).toMatchObject({ do: "join" });
  // The other way round: the claim states the amount of one of them, which is all it can do.
  expect(decide(claim(), [known(real, net)], [])).toMatchObject({ do: "join" });
  expect(decide(claim({ amount: 4_800_00n }), [known(real, net)], [])).toMatchObject({ do: "new" });
});

test("filler typed into a reference box identifies nothing", () => {
  for (const value of ["N/A", "00000000", "12345"])
    expect(
      decide(
        alert({ references: session(value), amount: 7_000_00n }),
        [known(fact({ references: session(value) }))],
        [],
      ),
    ).toMatchObject({ do: "new" });
});

test("accounts and names are compared the way banks print them", () => {
  expect(sameAccount("0123456789", "012****789")).toBe(true);
  expect(sameAccount("0123456789", "012XXXX780")).toBe(false);
  expect(sameAccount("0123456789", "********89")).toBe(false);
  expect(sameAccount(undefined, undefined)).toBe(false);
  expect(samePayer("ADA OBI", "Obi, Ada Chioma")).toBe("yes");
  expect(samePayer("Adé Òbí", "ADE OBI")).toBe("yes");
  expect(samePayer("Ada Obi", "Ada Okafor")).toBe("unknown");
  expect(samePayer("Ada Obi", "Musa Bello")).toBe("no");
  expect(samePayer("Ada", "Ada Obi")).toBe("unknown");
});

type Real = { payer: string; amount: bigint; time: number; reference: string; missed: boolean };
type Report = { fact: Fact; real: Real };

const alike = (a: Real, b: Real) =>
  a.payer === b.payer && a.amount === b.amount && Math.abs(a.time - b.time) <= 20 * MINUTE;

/** One made-up shop day: few prices and few customers, so equal payments are common. */
function shopDay(seed: number) {
  const { chance, pick, below, shuffle } = random(seed);
  const reals: Real[] = Array.from({ length: 1 + below(7) }, (_, i) => ({
    payer: pick(["Ada Obi", "Musa Bello", "Tunde Ajayi"]),
    amount: pick([2_000_00n, 5_000_00n, 5_000_00n]),
    time: NOON + below(180) * MINUTE,
    reference: `1000${seed}${i}77`,
    missed: chance(0.3),
  }));
  // Two equal payments from one person within minutes can't be told apart if a report is lost too.
  const twin = (a: Real) => reals.some((b) => b !== a && alike(a, b));
  const fee = 50_00n;
  const named = { pos: chance(0.6), alert: chance(0.6), statement: chance(0.6) };
  const reports: Report[] = reals.flatMap((real) => {
    const base = (connection: keyof typeof named, given: Partial<Fact>): Report => ({
      real,
      fact: fact({
        connection,
        payer: real.payer,
        references: named[connection] ? session(real.reference) : [],
        ...given,
      }),
    });
    const all = [
      base("pos", { amount: real.amount, fee, ...at(real.time) }),
      base("alert", {
        amount: real.amount - (seed % 2 ? fee : 0n),
        account: "012****789",
        ...at(real.time + below(4) * MINUTE),
      }),
      base("statement", {
        amount: real.amount - (seed % 2 ? fee : 0n),
        trust: "confirmed",
        ...onDay(real.time),
      }),
    ];
    return real.missed && !twin(real) ? shuffle(all).slice(0, 1 + below(2)) : all;
  });
  return { reals, reports: shuffle(reports) };
}

type Counted = Known & { reports: Report[] };

/**
 * Where a person who knows the truth would put a report. The rules may have swapped two equal
 * payments by one payer, so if its place is taken, follow whoever took it.
 */
function placeFor(
  report: Report,
  real: Real,
  payments: Counted[],
  seen = new Set<Real>(),
): Counted | undefined {
  seen.add(real);
  const mine = payments.filter((p) => p.reports.some((r) => r.real === real));
  const taker = (p: Counted) =>
    p.reports.find((r) => r.fact.connection === report.fact.connection)?.real;
  let found = mine.find((p) => !taker(p));
  for (const p of mine) {
    const next = taker(p);
    if (!found && next && !seen.has(next)) found = placeFor(report, next, payments, seen);
  }
  return found;
}

// In two halves, so that neither comes near the time limit on a slow computer.
test.each([1, 3_001])(
  "thousands of random mixes always add up to the real money, from %i",
  (from) => {
    let [joined, asked, people] = [0, 0, 0];
    for (let seed = from; seed < from + 3_000; seed++) {
      const { reals, reports } = shopDay(seed);
      const real = reals.reduce((sum, r) => sum + r.amount, 0n);
      const payments: Counted[] = [];
      const waiting: Report[] = [];
      const total = () => payments.reduce((sum, p) => sum + paidAmount(p.facts), 0n);
      const add = (report: Report, payment?: string) => {
        let found = payments.find((p) => p.payment === payment);
        if (!found) {
          found = { ...known(), reports: [] };
          payments.push(found);
        }
        found.facts.push(report.fact);
        found.reports.push(report);
      };

      for (const report of reports) {
        const answer = decide(
          report.fact,
          payments,
          waiting.map((w) => w.fact),
        );
        if (answer.do === "ask") {
          asked++;
          waiting.push(report);
        } else {
          if (answer.do === "join") joined++;
          add(report, answer.do === "join" ? answer.payment : undefined);
        }
        expect(
          total(),
          `seed ${seed}: counted too much before anyone was asked`,
        ).toBeLessThanOrEqual(real);
      }
      // The person knows the truth and answers one at a time. What is left is then looked at again.
      while (waiting.length) {
        const report = waiting.shift() as Report;
        add(report, placeFor(report, report.real, payments)?.payment);
        people++;
        for (const left of [...waiting]) {
          const others = waiting.filter((w) => w !== left).map((w) => w.fact);
          const answer = decide(left.fact, payments, others);
          if (answer.do === "ask") continue;
          waiting.splice(waiting.indexOf(left), 1);
          add(left, answer.do === "join" ? answer.payment : undefined);
        }
        expect(total(), `seed ${seed}: counted too much after an answer`).toBeLessThanOrEqual(real);
      }
      // A payment seen only by a bank that hides the fee is short by that fee, and nobody can know.
      const hidden = payments.filter(
        (p) => seed % 2 && !p.facts.some((f) => f.connection === "pos"),
      ).length;
      expect(total() + BigInt(hidden) * 50_00n, `seed ${seed}`).toBe(real);
      expect(payments.length, `seed ${seed}`).toBe(reals.length);
    }
    // Both paths must really have been tried.
    expect(joined).toBeGreaterThan(2_500);
    expect(asked).toBeGreaterThan(2_500);
    expect(people).toBeLessThan(asked); // looking again must save the person some work
  },
);

test("claims mixed in anywhere never make the real money count twice", () => {
  let mixed = 0;
  for (let seed = 1; seed <= 3_000; seed++) {
    const { reals, reports } = shopDay(seed);
    const { below, chance } = random(seed + 50_000);
    const real = reals.reduce((sum, r) => sum + r.amount, 0n);
    const facts = reports.map((r) => r.fact);
    for (const { payer, amount, time } of reals)
      facts.splice(
        below(facts.length + 1),
        0,
        fact({
          connection: "screenshot",
          trust: "claimed",
          payer,
          amount,
          ...at(time + below(4) * MINUTE),
          references: chance(0.3) ? session(`7000${seed}${below(9)}`) : [],
        }),
      );
    const payments: Known[] = [];
    const waiting: Fact[] = [];
    for (const one of facts) {
      const answer = decide(one, payments, waiting);
      if (answer.do === "ask") waiting.push(one);
      else if (answer.do === "new") payments.push(known(one));
      else payments.find((p) => p.payment === answer.payment)?.facts.push(one);
      const solid = payments.filter((p) => p.facts.some((f) => f.trust !== "claimed"));
      mixed += solid.filter((p) => p.facts.some((f) => f.trust === "claimed")).length;
      expect(
        solid.reduce((sum, p) => sum + paidAmount(p.facts), 0n),
        `seed ${seed}: counted too much`,
      ).toBeLessThanOrEqual(real);
    }
  }
  expect(mixed).toBeGreaterThan(1_000);
});
