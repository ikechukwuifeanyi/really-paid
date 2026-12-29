import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import type { Report } from "../src/connections/contract.ts";
import {
  findReports,
  listPayments,
  listSetAside,
  listWaiting,
  openPayment,
} from "../src/db/ledger.ts";
import { answer, bringBack, question, setAside, undoJoin } from "../src/db/payments.ts";
import { receive, sweep } from "../src/receiving/receive.ts";
import { migratedDatabase } from "./database.ts";
import { connect, desk, message, NOON, report, sign, write } from "./fake.ts";

let db: Awaited<ReturnType<typeof migratedDatabase>>;
let owner: Client;
beforeAll(async () => {
  db = await migratedDatabase();
  owner = new Client({ connectionString: db.owner });
  await owner.connect();
});
afterAll(async () => {
  await owner.end();
  await db.drop();
});
beforeEach(() => owner.query("TRUNCATE connection, notice, evidence, payment, event CASCADE"));

const ME = "person:00000000-0000-7000-8000-000000000001";
async function say(connection: { code: string }, ...reports: Report[]) {
  const body = write(...reports);
  await receive(desk(db.pool), connection.code, message(body, { "x-signature": sign(body) }));
  await sweep(desk(db.pool));
}
const tool = (kind = "fake-plain") => connect(db.pool, kind);
const total = async () =>
  (await listPayments(db.pool, 1, 200)).payments.reduce((n, p) => n + p.amount, 0n);
const SESSION = [{ scheme: "nip-session", value: "000013261201" }];

test("a payment shows every report behind it, the surest first, and why they were joined", async () => {
  const [pos, till] = [await tool("fake-signed"), await tool()];
  const day = { from: NOON - 43_200_000, to: NOON + 43_199_999 };
  await say(till, report({ references: SESSION, ...day, payer: "Ada Obi" }));
  await say(pos, report({ references: SESSION, amount: 5_000_00n, fee: 25_00n }));
  const { payments } = await listPayments(db.pool, 1, 200);
  expect(payments).toMatchObject([
    // The exact time is shown, though the surest report is not the only one with a name.
    {
      trust: "reported",
      reports: 2,
      amount: 5_000_00n,
      payer: "Ada Obi",
      when: { from: NOON, to: NOON },
    },
  ]);
  const opened = await openPayment(db.pool, payments[0]?.id as string);
  expect(opened?.reports.map((r) => [r.trust, r.state])).toEqual([
    ["reported", "counted"],
    ["claimed", "counted"],
  ]);
  expect(opened?.reports[0]).toMatchObject({ fee: 25_00n, references: ["000013261201"] });
  expect(opened?.joins.map((j) => j.reason)).toEqual([
    "we had no payment like it",
    "same reference",
  ]);
  expect(opened?.joins.every((j) => j.by === null)).toBe(true);
});

test("the list is newest first, and its pages neither skip nor repeat", async () => {
  const till = await tool();
  // Many at the same moment, so the time alone can't tell the pages apart.
  await say(
    till,
    ...Array.from({ length: 25 }, (_, i) => report({ from: NOON + (i % 2), to: NOON + (i % 2) })),
  );
  // Some have a second report from another day, and must still appear once.
  const day = { from: NOON - 43_200_000 - 86_400_000, to: NOON - 43_200_001 };
  const both = (n: number) => ({
    references: [{ scheme: "nip-session", value: `00001326120${n}` }],
    amount: 7_00n,
  });
  await say(till, report(both(1)), report(both(2)));
  await say(
    await tool("fake-signed"),
    report({ ...both(1), ...day }),
    report({ ...both(2), ...day }),
  );
  const seen: string[] = [];
  for (let page = 1; page <= 7; page++) {
    const { payments, total } = await listPayments(db.pool, page, 4);
    expect(total).toBe(27);
    expect(payments).toHaveLength(page < 7 ? 4 : 3);
    seen.push(...payments.map(({ id }) => id));
  }
  expect(seen).toHaveLength(27);
  expect(new Set(seen).size).toBe(27);
  expect((await listPayments(db.pool, 8, 4)).payments).toEqual([]);
});

test("payments are found by name, number, amount and how sure we are", async () => {
  const [pos, till] = [await tool("fake-signed"), await tool()];
  await say(pos, report({ payer: "Ada 100%", amount: 1_000_00n, references: SESSION }));
  await say(till, report({ record: "B", payer: "Musa_B", amount: 2_500_50n }));
  await say(till, report({ record: "C", payer: "Musa XB", amount: 7_00n, words: "rice money" }));
  const found = async (filter: Parameters<typeof listPayments>[3]) => {
    const { payments, total } = await listPayments(db.pool, 1, 25, filter);
    expect(total).toBe(payments.length);
    return payments.map(({ payer }) => payer).sort();
  };
  expect(await found({})).toHaveLength(3);
  expect(await found({ find: " ada " })).toEqual(["Ada 100%"]);
  expect(await found({ find: "000013261201" })).toEqual(["Ada 100%"]);
  expect(await found({ find: "2,500.50" })).toEqual(["Musa_B"]);
  expect(await found({ find: "RICE" })).toEqual(["Musa XB"]);
  // These two are signs in a pattern, and here only letters.
  expect(await found({ find: "%" })).toEqual(["Ada 100%"]);
  expect(await found({ find: "a_B" })).toEqual(["Musa_B"]);
  expect(await found({ find: "'; DROP TABLE payment; --" })).toEqual([]);
  expect(await found({ sure: "reported" })).toEqual(["Ada 100%"]);
  expect(await found({ sure: "claimed", find: "musa" })).toEqual(["Musa XB", "Musa_B"]);
  expect(await found({ sure: "confirmed" })).toEqual([]);
});

test("a question says why it waits, and offers only money it could be", async () => {
  const [pos, bank] = [await tool("fake-signed"), await tool()];
  await say(pos, report(), report({ amount: 9_000_00n }));
  await say(bank, report({ record: "B" }));
  const waiting = await listWaiting(db.pool);
  expect(waiting).toMatchObject({ total: 1, reports: [{ state: "waiting", amount: 5_000_00n }] });
  const id = waiting.reports[0]?.id as string;
  const asked = await question(db.pool, id);
  expect(asked?.reason).toContain("may be the same money");
  expect(asked?.payments).toHaveLength(1);
  expect(await answer(db.pool, id, { same: asked?.payments[0] as string }, ME)).toBe(true);
  expect(await question(db.pool, id)).toBeUndefined();
  expect((await listWaiting(db.pool)).total).toBe(0);
});

test("a forged report is set aside, stays out, and can be brought back", async () => {
  const [pos, till] = [await tool("fake-signed"), await tool()];
  await say(pos, report());
  await say(till, report({ record: "FORGED" }));
  const id = (await listWaiting(db.pool)).reports[0]?.id as string;
  expect(await setAside(db.pool, id, ME)).toBe(true);
  expect(await setAside(db.pool, id, ME)).toBe(false);
  expect(await listWaiting(db.pool)).toEqual({ total: 0, reports: [] });
  expect(await answer(db.pool, id, "other money", ME)).toBe(false);
  await say(till, report({ record: "FORGED" })); // sent again: still aside
  expect((await listWaiting(db.pool)).total).toBe(0);
  expect(await total()).toBe(5_000_00n);
  expect(await listSetAside(db.pool)).toMatchObject({
    total: 1,
    reports: [{ id, state: "set aside" }],
  });

  expect(await bringBack(db.pool, id, ME)).toBe(true);
  expect(await bringBack(db.pool, id, ME)).toBe(false);
  expect(await listSetAside(db.pool)).toEqual({ total: 0, reports: [] });
  expect(await answer(db.pool, id, "other money", ME)).toBe(true);
  expect(await total()).toBe(10_000_00n);
  const { rows } = await db.pool.query("SELECT action, subject_id FROM event ORDER BY id");
  expect(rows).toEqual([
    { action: "evidence.set_aside", subject_id: id },
    { action: "evidence.brought_back", subject_id: id },
    { action: "evidence.answered", subject_id: id },
  ]);
});

test("setting one aside frees the reports it held back", async () => {
  const [a, b] = [await tool(), await tool()];
  await say(a, report({ record: "FORGED" }));
  const { payments } = await listPayments(db.pool, 1, 200);
  const forged = (await openPayment(db.pool, payments[0]?.id as string))?.reports[0]?.id as string;
  // Counted money can't be set aside until it is taken off its payment.
  expect(await setAside(db.pool, forged, ME)).toBe(false);
  await undoJoin(db.pool, forged, ME);
  await say(b, report({ record: "REAL" }));
  expect((await listWaiting(db.pool)).total).toBe(2);
  expect(await total()).toBe(0n);
  await setAside(db.pool, forged, ME);
  expect((await listWaiting(db.pool)).total).toBe(0);
  expect(await total()).toBe(5_000_00n);
});

test("a surer report of a record that was set aside still counts", async () => {
  const [pos, bank] = [await tool("fake-signed"), await tool("fake-either")];
  await say(pos, report());
  await receive(desk(db.pool), bank.code, message(write(report({ record: "B" })))); // unsigned
  await sweep(desk(db.pool));
  const claim = (await listWaiting(db.pool)).reports[0]?.id as string;
  await setAside(db.pool, claim, ME);
  await say(bank, report({ record: "B" }));
  const { reports } = await listWaiting(db.pool);
  expect(reports).toMatchObject([{ trust: "reported" }]); // it asks again, now with a signature
  await bringBack(db.pool, claim, ME);
  expect(await findReports(db.pool, [claim])).toMatchObject([{ state: "replaced" }]);
  expect((await listWaiting(db.pool)).total).toBe(1);
});

test("what was set aside is never counted by a rule, even when a surer report of it comes", async () => {
  const [pos, bank] = [await tool("fake-signed"), await tool("fake-either")];
  await say(pos, report());
  await receive(desk(db.pool), bank.code, message(write(report({ record: "B" })))); // unsigned
  await sweep(desk(db.pool));
  await setAside(db.pool, (await listWaiting(db.pool)).reports[0]?.id as string, ME);
  // What it was held against is gone, so only the person's word is left to stop it.
  const [line] = (await listPayments(db.pool, 1, 200)).payments;
  const real = (await openPayment(db.pool, line?.id as string))?.reports[0]?.id as string;
  await undoJoin(db.pool, real, ME);
  await setAside(db.pool, real, ME);
  await say(bank, report({ record: "B" }));
  const { reports } = await listWaiting(db.pool);
  expect(reports).toMatchObject([{ trust: "reported" }]);
  const surer = reports[0]?.id as string;
  expect(await total()).toBe(0n);
  expect((await question(db.pool, surer))?.reason).toBe("someone set this aside before");
  expect(await answer(db.pool, surer, "other money", ME)).toBe(true);
  expect(await total()).toBe(5_000_00n);
});

const day = (n: number) => ({
  from: NOON - 43_200_000 + n * 86_400_000,
  to: NOON + 43_199_999 + n * 86_400_000,
});

test("an answer never counts a report beside money that was too far away to be loaded", async () => {
  const [a, b, c] = [await tool(), await tool(), await tool()];
  await say(a, report(day(0)));
  await say(b, report(day(0))); // may be the first
  await say(c, report(day(7)));
  await say(b, report(day(4))); // may be the one on day 7, which is far from day 0
  const { reports, total: waiting } = await listWaiting(db.pool);
  expect(waiting).toBe(2);
  const first = (await listPayments(db.pool, 1, 200)).payments.at(-1)?.id as string;
  expect(await answer(db.pool, reports[0]?.id as string, { same: first }, ME)).toBe(true);
  expect(await total()).toBe(10_000_00n);
  expect((await listWaiting(db.pool)).total).toBe(1);
});

test("one record never counts on two payments, whatever a person says", async () => {
  const bank = await tool("fake-either");
  await receive(desk(db.pool), bank.code, message(write(report({ record: "B" })))); // unsigned
  await sweep(desk(db.pool));
  await say(bank, report({ record: "B" }));
  const [line] = (await listPayments(db.pool, 1, 200)).payments;
  const sure = (await openPayment(db.pool, line?.id as string))?.reports[0];
  expect(sure?.trust).toBe("reported");
  await undoJoin(db.pool, sure?.id as string, ME);
  expect(await total()).toBe(0n);
  expect((await listWaiting(db.pool)).total).toBe(1);
  expect(await answer(db.pool, sure?.id as string, "other money", ME)).toBe(true);
  expect(await total()).toBe(5_000_00n);
});

test("a report that was brought back is counted only by a person", async () => {
  const [pos, till] = [await tool("fake-signed"), await tool()];
  await say(pos, report());
  await say(till, report());
  const back = (await listWaiting(db.pool)).reports[0]?.id as string;
  await setAside(db.pool, back, ME);
  await bringBack(db.pool, back, ME);
  expect((await question(db.pool, back))?.reason).toBe("someone brought it back");
  const [line] = (await listPayments(db.pool, 1, 200)).payments;
  const real = (await openPayment(db.pool, line?.id as string))?.reports[0]?.id as string;
  await undoJoin(db.pool, real, ME);
  await setAside(db.pool, real, ME); // nothing near it is left, yet no rule may count it
  expect(await findReports(db.pool, [back])).toMatchObject([{ state: "waiting" }]);
  expect(await total()).toBe(0n);
});

test("the names of people who answered are shown, and an undo stays in the history", async () => {
  const [person] = (
    await owner.query(
      "INSERT INTO person (name, email, role) VALUES ('Bola', 'bola@example.com', 'staff') RETURNING id",
    )
  ).rows;
  const till = await tool();
  const pos = await tool("fake-signed");
  await say(till, report({ references: SESSION }));
  await say(pos, report({ references: SESSION }));
  const [line] = (await listPayments(db.pool, 1, 200)).payments;
  const reports = (await openPayment(db.pool, line?.id as string))?.reports ?? [];
  const claim = reports.find((r) => r.trust === "claimed")?.id as string;
  await undoJoin(db.pool, claim, `person:${person.id}`);
  const after = await openPayment(db.pool, line?.id as string);
  expect(after?.payment).toMatchObject({ reports: 1, trust: "reported" });
  expect(after?.joins.find((j) => j.evidence === claim)).toMatchObject({
    by: null,
    undoneBy: "Bola",
  });
  expect((await question(db.pool, claim))?.reason).toContain("separated it");
});

test("the app can't change or delete what was set aside", async () => {
  for (const sql of ["DELETE FROM evidence_aside", "UPDATE evidence_aside SET aside = false"])
    await expect(db.pool.query(sql), sql).rejects.toMatchObject({ code: "42501" });
});
