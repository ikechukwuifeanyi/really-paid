import { afterAll, beforeAll, expect, test } from "vitest";
import type { Report } from "../src/connections/contract.ts";
import { answer, bringBack, question, setAside, undoJoin } from "../src/db/payments.ts";
import { receive, sweep } from "../src/receiving/receive.ts";
import { migratedDatabase } from "./database.ts";
import { connect, desk, message, NOON, report, sign, write } from "./fake.ts";
import { random } from "./random.ts";

/**
 * Random days, with a person who answers, undoes, sets aside and brings back in any order. After
 * every step no record counts on two payments, whatever they said. And when they are honest, no money
 * counts twice.
 */
let db: Awaited<ReturnType<typeof migratedDatabase>>;
beforeAll(async () => {
  db = await migratedDatabase();
});
afterAll(() => db.drop());

const ME = "person:00000000-0000-7000-8000-000000000001";
const [HOUR, DAY] = [3_600_000, 86_400_000];
type Seen = {
  id: string;
  source: string;
  record: string;
  payment: string | null;
  waiting: boolean;
};

/** Each day has its own month, so that nothing has to be emptied between them. */
async function look(start: number) {
  const { rows } = await db.pool.query<Seen>(
    `SELECT e.id, e.connection_id AS source, e.record_id AS record, pe.payment_id AS payment,
       EXISTS (SELECT 1 FROM evidence_waiting w WHERE w.id = e.id) AS waiting
     FROM evidence e LEFT JOIN payment_evidence pe ON pe.evidence_id = e.id AND pe.undone_at IS NULL
     WHERE e.occurred_at BETWEEN $1 AND $2 ORDER BY e.id`,
    [new Date(start - 5 * DAY), new Date(start + 18 * DAY)],
  );
  return rows;
}
/** The record says which real payment it is about. "x" is one that never happened. */
const truth = (seen: { record: string }) => seen.record.split("/")[0] as string;

async function oneDay(seed: number, honest: boolean) {
  const start = NOON - (seed % 200) * 30 * DAY;
  const { chance, below, pick } = random(seed);
  const pos = await connect(db.pool, "fake-either");
  const bank = await connect(db.pool, "fake-signed");
  const till = await connect(db.pool, "fake-plain");
  const say = async (to: { code: string }, given: Report, signed: boolean) => {
    const body = write(given);
    await receive(
      desk(db.pool),
      to.code,
      message(body, signed ? { "x-signature": sign(body) } : {}),
    );
    await sweep(desk(db.pool));
  };
  const steps: (() => Promise<void>)[] = [];
  const add = (step: () => Promise<void>) => steps.splice(below(steps.length + 1), 0, step);
  const real = 2 + below(4);
  for (let n = 0; n < real; n++) {
    const at = start + below(9 * 24) * HOUR;
    const amount = pick([5_000_00n, 5_000_00n, 5_050_00n]);
    const references = chance(0.4)
      ? [{ scheme: "nip-session", value: `0000132612${seed}77${n}` }]
      : [];
    const said = (from: string) => report({ record: `${n}/${from}`, amount, references });
    const midnight = Math.floor(at / DAY) * DAY;
    if (chance(0.8)) {
      const sale = { ...said("pos"), from: at, to: at };
      if (chance(0.4)) add(() => say(pos, sale, false)); // the same record, first without a signature
      add(() => say(pos, sale, true));
    }
    if (chance(0.7)) {
      const late = below(2) * DAY;
      const line = { from: midnight + late, to: midnight + late + DAY - 1 };
      add(() => say(bank, { ...said("bank"), ...line }, true));
    }
    if (chance(0.6)) {
      const drift = at + below(3) * HOUR;
      add(() => say(till, { ...said("till"), from: drift, to: drift }, false));
    }
    if (chance(0.3))
      add(() => say(till, report({ record: `x/${n}`, amount, from: at, to: at }), false));
  }

  const act = async () => {
    const all = await look(start);
    const isReal = (s: Seen) => truth(s) !== "x";
    const waiting = all.filter((s) => s.waiting);
    const joined = all.filter((s) => s.payment);
    if (!honest) {
      if (joined.length && chance(0.5)) await undoJoin(db.pool, pick(joined).id, ME);
      if (!waiting.length) return;
      const { id } = pick(waiting);
      const asked = await question(db.pool, id);
      if (chance(0.1)) await setAside(db.pool, id, ME);
      else if (asked?.payments.length && chance(0.5))
        await answer(db.pool, id, { same: pick(asked.payments) }, ME);
      else await answer(db.pool, id, "other money", ME);
      return;
    }
    const lies = joined.filter((s) => !isReal(s));
    if (lies.length) {
      const lie = lies[0] as Seen;
      await undoJoin(db.pool, lie.id, ME);
      await setAside(db.pool, lie.id, ME);
    } else if (joined.length && chance(0.2)) await undoJoin(db.pool, pick(joined).id, ME);
    else if (waiting.length) {
      const one = pick(waiting);
      if (!isReal(one) || chance(0.15)) {
        await setAside(db.pool, one.id, ME);
        if (isReal(one)) await bringBack(db.pool, one.id, ME);
        return;
      }
      const home = joined.find((s) => truth(s) === truth(one))?.payment;
      const asked = await question(db.pool, one.id);
      if (!home) await answer(db.pool, one.id, "other money", ME);
      else if (asked?.payments.includes(home)) await answer(db.pool, one.id, { same: home }, ME);
    }
  };
  const check = async (after: string) => {
    const homes = new Map<string, Set<string>>();
    const mark = (what: string, payment: string) =>
      homes.set(what, (homes.get(what) ?? new Set()).add(payment));
    for (const s of await look(start)) {
      if (!s.payment) continue;
      mark(`the record ${s.source} ${s.record}`, s.payment);
      if (honest && truth(s) !== "x") mark(`the payment ${truth(s)}`, s.payment);
    }
    for (const [what, on] of homes)
      expect(on.size, `day ${seed}: ${what} counts ${on.size} times ${after}`).toBe(1);
  };
  for (const step of steps) {
    await step();
    await check("after a report");
    if (chance(0.5)) await act();
    await check("after a person");
  }
  for (let i = 0; i < 12; i++) {
    await act();
    await check("after a person");
  }
}

const DAYS = Number(process.env.DAYS ?? 40);
const FIRST = Number(process.env.FIRST ?? 1);
test("whatever order things arrive and people act in, nothing counts twice", async () => {
  for (let seed = FIRST; seed < FIRST + DAYS; seed++) await oneDay(seed, seed % 2 === 0);
}, 100_000);
