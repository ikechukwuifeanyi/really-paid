import { afterEach, beforeEach, expect, test } from "vitest";
import { claimCopy } from "../src/auth/auth.ts";
import { listAttention } from "../src/db/attention.ts";
import { addConnection } from "../src/db/connections.ts";
import { listPayments, listWaiting } from "../src/db/ledger.ts";
import { listOrders } from "../src/db/orders.ts";
import { isDemo } from "../src/db/people.ts";
import { listFiles } from "../src/db/sent.ts";
import { fillDemo } from "../src/demo/fill.ts";
import { MESSAGES, ORDERS, POS, SHOP_ORDERS, TRANSFERS } from "../src/demo/shop.ts";
import { migratedDatabase } from "./database.ts";

const SETTINGS = {
  setupCode: "a-made-up-setup-code",
  masterKey: "a-made-up-master-key-that-is-long-enough",
};
let db: Awaited<ReturnType<typeof migratedDatabase>>;
beforeEach(async () => {
  db = await migratedDatabase();
});
afterEach(() => db.drop());
const total = async (table: string) =>
  Number((await db.pool.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);

// Midday, just before midnight in Nigeria on New Year's Eve, and the first of March.
test.each(["2026-12-23T11:00:00Z", "2025-12-31T22:59:59Z", "2026-03-01T00:30:00Z"])(
  "a new copy is filled, and its money adds up: %s",
  async (now) => {
    const made = await fillDemo(db.pool, { ...SETTINGS, now: Date.parse(now) });
    expect(made?.password.length).toBeGreaterThan(12);
    expect(await isDemo(db.pool)).toBe(true);

    const { payments } = await listPayments(db.pool, 1, 200);
    const counted = payments.reduce((sum, { amount }) => sum + amount, 0n);
    const real = [...TRANSFERS, ...POS].reduce((sum, [, , , naira]) => sum + naira, 0);
    expect(counted).toBe(BigInt(real) * 100n);
    // The alert and the statement about one transfer are one payment.
    const twice = payments.filter(({ reports }) => reports === 2);
    expect(twice.map(({ trust }) => trust)).toEqual(TRANSFERS.map(() => "confirmed"));
    expect((await db.pool.query("SELECT count(*)::int AS n FROM order_match")).rows[0].n).toBe(
      ORDERS.filter(({ paid }) => paid).length,
    );
    expect(await total("order_message")).toBe(
      MESSAGES.length + 1 + ORDERS.filter(({ message }) => message).length,
    );
    expect((await listOrders(db.pool, 1, 200)).orders).toHaveLength(
      ORDERS.length + SHOP_ORDERS.length,
    );
    expect((await listAttention(db.pool)).arrived.total).toBe(SHOP_ORDERS.length);
    expect((await listFiles(db.pool)).map(({ orders }) => orders)).toEqual([2]);
    expect(JSON.stringify(await listWaiting(db.pool), (_, v) => `${v}`)).toBeTruthy();
    // The strip on every screen says that it is a demo, so no name has to.
    expect(await isDemo(db.pool)).toBe(true);
    const { rows } = await db.pool.query("SELECT label FROM connection");
    expect(rows).toHaveLength(5);
    for (const { label } of rows) expect(label).not.toMatch(/made.?up/i);
  },
);

const fill = () => fillDemo(db.pool, SETTINGS);
test("a copy that someone uses is left alone", async () => {
  const ada = { name: "Ada", email: "ada@example.com", password: "made-up words for a test" };
  expect(await claimCopy(db.pool, SETTINGS.setupCode, ada, SETTINGS.setupCode)).toBe("done");
  const events = await total("event");
  expect(await fill()).toBeUndefined();
  expect([await total("person"), await total("event")]).toEqual([1, events]);
  expect(await isDemo(db.pool)).toBe(false);
});

test("a copy with only a connection is left alone too", async () => {
  const given = { connector: "statement", label: "Real account", needsFormat: true };
  await addConnection(db.pool, given, "server");
  expect(await fill()).toBeUndefined();
  expect([await total("person"), await total("connection")]).toEqual([0, 1]);
  expect(await isDemo(db.pool)).toBe(false);
});

test("two at once fill it once, and a filled one is not filled again", async () => {
  const made = await Promise.all([fill(), fill()]);
  expect(made.filter(Boolean)).toHaveLength(1);
  expect(await fill()).toBeUndefined();
  expect(await total("customer_order")).toBe(ORDERS.length + SHOP_ORDERS.length);
});

test("the program can't take the mark off", async () => {
  await fill();
  for (const change of [
    "DELETE FROM event WHERE action = 'demo.started'",
    "UPDATE event SET action = 'demo.over' WHERE action = 'demo.started'",
    "TRUNCATE event",
  ])
    await expect(db.pool.query(change)).rejects.toMatchObject({ code: "42501" });
  expect(await isDemo(db.pool)).toBe(true);
});
