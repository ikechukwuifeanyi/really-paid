import type { Pool } from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { migratedDatabase } from "./database.ts";

let db: Awaited<ReturnType<typeof migratedDatabase>>;
let pool: Pool;
let pos: string;
let bank: string;

beforeAll(async () => {
  db = await migratedDatabase();
  pool = db.pool;
  pos = await connect("example-pos");
  bank = await connect("example-bank");
});
afterAll(() => db?.drop());

const id = async (sql: string, values: unknown[]) =>
  (await pool.query<{ id: string }>(`${sql} RETURNING id`, values)).rows[0]?.id as string;
const connect = (connector: string) =>
  id("INSERT INTO connection (connector, label) VALUES ($1, 'Main shop')", [connector]);

let serial = 0;
async function evidence(connection: string, given: Record<string, unknown> = {}) {
  const n = ++serial;
  const notice = await id("INSERT INTO notice (connection_id, body) VALUES ($1, $2)", [
    connection,
    Buffer.from(`made-up message ${n}`),
  ]);
  const row = {
    connection_id: connection,
    notice_id: notice,
    record_id: `record-${n}`,
    kind: "payment",
    trust: "reported",
    amount_minor: 5_000_000,
    currency: "NGN",
    occurred_at: "2026-12-01T10:00:00+01:00",
    ...given,
  };
  const names = Object.keys(row);
  return id(
    `INSERT INTO evidence (${names}) VALUES (${names.map((_, i) => `$${i + 1}`)})`,
    Object.values(row),
  );
}
const payment = (amount = 5_000_000, currency = "NGN") =>
  id("INSERT INTO payment (amount_minor, currency) VALUES ($1, $2)", [amount, currency]);
const join = (paymentId: string, evidenceId: string, currency = "NGN") =>
  id(
    `INSERT INTO payment_evidence (payment_id, evidence_id, currency, joined_by, reason)
     VALUES ($1, $2, $3, 'rules', 'same reference')`,
    [paymentId, evidenceId, currency],
  );
const now = async (paymentId: string) =>
  (await pool.query("SELECT * FROM payment_now WHERE id = $1", [paymentId])).rows[0];
const undo = (joinId: string) =>
  pool.query("UPDATE payment_evidence SET undone_by = 'owner', undone_at = now() WHERE id = $1", [
    joinId,
  ]);

test("three reports of one payment are counted once, at the strongest trust", async () => {
  const one = await payment();
  await join(one, await evidence(pos));
  await join(one, await evidence(bank, { trust: "claimed" }));
  expect(await now(one)).toMatchObject({ trust: "reported", evidence_count: 2 });
  await join(one, await evidence(bank, { trust: "confirmed" }));
  expect(await now(one)).toMatchObject({
    trust: "confirmed",
    evidence_count: 3,
    amount_minor: "5000000",
  });
});

test("one piece of evidence can't support two payments", async () => {
  const proof = await evidence(pos);
  await join(await payment(), proof);
  await expect(join(await payment(), proof)).rejects.toMatchObject({ code: "23505" });
});

test("undoing a join lowers trust, keeps the history and frees the evidence", async () => {
  const one = await payment();
  await join(one, await evidence(pos));
  const proof = await evidence(bank, { trust: "confirmed" });
  const joined = await join(one, proof);
  await undo(joined);
  expect(await now(one)).toMatchObject({ trust: "reported", evidence_count: 1 });
  await join(await payment(), proof);
  await expect(undo(joined)).rejects.toMatchObject({ code: "23514" });
});

test("a payment with no evidence left is not shown", async () => {
  const one = await payment();
  expect(await now(one)).toBeUndefined();
  const joined = await join(one, await evidence(pos));
  expect(await now(one)).toBeDefined();
  await undo(joined);
  expect(await now(one)).toBeUndefined();
});

test("a lump-sum settlement can't be counted as a payment", async () => {
  const lump = await evidence(bank, { kind: "settlement", trust: "confirmed" });
  const one = await payment();
  await expect(join(one, lump)).rejects.toMatchObject({ code: "23503" });
  await expect(
    pool.query(
      `INSERT INTO payment_evidence (payment_id, evidence_id, kind, currency, joined_by, reason)
       VALUES ($1, $2, 'settlement', 'NGN', 'rules', 'said so')`,
      [one, lump],
    ),
  ).rejects.toMatchObject({ code: "23514" });
});

test("naira evidence can't support a dollar payment", async () => {
  const proof = await evidence(pos);
  await expect(join(await payment(5_000_000, "USD"), proof, "USD")).rejects.toMatchObject({
    code: "23503",
  });
});

test("the same message is kept once, and the same record counts once", async () => {
  const send = () =>
    pool.query("INSERT INTO notice (connection_id, body) VALUES ($1, 'twice')", [pos]);
  await send();
  await expect(send()).rejects.toMatchObject({ code: "23505" });
  await evidence(pos, { record_id: "T-1" });
  await expect(evidence(pos, { record_id: "T-1" })).rejects.toMatchObject({ code: "23505" });
  await evidence(pos, { record_id: "T-1", kind: "reversal" }); // a later reversal is a new fact
  await evidence(bank, { record_id: "T-1" }); // another provider may use the same number
});

test("evidence can't point at another connection's message", async () => {
  const notice = await id("INSERT INTO notice (connection_id, body) VALUES ($1, 'mine')", [pos]);
  await expect(evidence(bank, { notice_id: notice })).rejects.toMatchObject({ code: "23503" });
});

test.each([
  ["zero", { amount_minor: 0 }],
  ["negative", { amount_minor: -1 }],
  ["a fee above the amount", { fee_minor: 5_000_001 }],
  ["a currency in small letters", { currency: "ngn" }],
])("%s is refused", async (_, given) => {
  await expect(evidence(pos, given)).rejects.toMatchObject({ code: "23514" });
});

test("half a kobo is refused", async () => {
  await expect(evidence(pos, { amount_minor: "100.5" })).rejects.toMatchObject({ code: "22P02" });
});

test("the app can't rewrite or delete what arrived", async () => {
  for (const sql of [
    "UPDATE notice SET body = 'x'",
    "DELETE FROM notice",
    "UPDATE evidence SET amount_minor = 1",
    "DELETE FROM evidence",
    "UPDATE payment SET amount_minor = 1",
    "DELETE FROM payment",
    "UPDATE payment_evidence SET payment_id = NULL",
    "DELETE FROM payment_evidence",
    "UPDATE event SET actor = 'x'",
    "DELETE FROM event",
    "DROP TABLE event",
    "TRUNCATE event",
    "CREATE TABLE mine (x int)",
  ])
    await expect(pool.query(sql), sql).rejects.toMatchObject({ code: "42501" });
});
