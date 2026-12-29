import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { orderTrouble } from "../src/core/attention.ts";
import { type Attention, listAttention, noOrder, sayOf } from "../src/db/attention.ts";
import { listPayments } from "../src/db/ledger.ts";
import { listMatches, undoMatch } from "../src/db/matches.ts";
import { cancelOrder, listOrders } from "../src/db/orders.ts";
import { setAside, undoJoin } from "../src/db/payments.ts";
import { migratedDatabase } from "./database.ts";
import { ME, shop } from "./shop.ts";

const none = { claimed: 0n, reported: 0n, confirmed: 0n };
const fine = { cancelled: false, lost: false };
test.each([
  ["nobody has paid yet", {}, {}, undefined],
  ["only a claim", { claimed: 100n }, {}, undefined],
  ["paid", { confirmed: 100n }, {}, undefined],
  ["paid in part", { reported: 40n }, {}, "part"],
  ["paid too much", { reported: 60n, confirmed: 60n }, {}, "over"],
  ["the money went back", {}, { lost: true }, "lost"],
  ["some went back", { reported: 40n }, { lost: true }, "lost"],
  ["some went back, and it was paid again", { reported: 100n }, { lost: true }, undefined],
  ["cancelled", {}, { cancelled: true }, undefined],
  ["cancelled after paying", { reported: 1n }, { cancelled: true }, "cancelled"],
  ["cancelled, and the money went back", {}, { cancelled: true, lost: true }, undefined],
])("an order of 100: %s", (_, received, how, trouble) => {
  expect(orderTrouble(100n, { ...none, ...received }, { ...fine, ...how })).toBe(trouble);
});

let db: Awaited<ReturnType<typeof migratedDatabase>>;
let owner: Client;
let { pay, order, match } = shop(undefined as never);
beforeAll(async () => {
  db = await migratedDatabase();
  ({ pay, order, match } = shop(db.pool));
  owner = new Client({ connectionString: db.owner });
  await owner.connect();
});
afterAll(async () => {
  await owner?.end();
  await db?.drop();
});
beforeEach(() =>
  owner.query(
    "TRUNCATE connection, notice, evidence, payment, event, customer_order RESTART IDENTITY CASCADE",
  ),
);

const now = () => ({ from: Date.now() - 60_000, to: Date.now() - 60_000 });
/** Only the kinds that have something, by order number or by payment. */
async function list(): Promise<Record<string, unknown[]>> {
  const found: Attention = await listAttention(db.pool);
  const names = {
    lost: found.lost.shown.map((o) => o.number),
    cancelled: found.cancelled.shown.map((o) => o.number),
    over: found.over.shown.map((o) => o.number),
    part: found.part.shown.map((o) => o.number),
    waiting: found.waiting.shown.map((r) => r.id),
    claimed: found.claimed.shown.map((p) => p.id),
    loose: found.loose.shown.map((p) => p.payment.id),
  };
  return Object.fromEntries(Object.entries(names).filter(([, ids]) => ids.length));
}

test("a shop with nothing wrong has an empty list", async () => {
  expect(await list()).toEqual({});
  const id = await order("Ada Obi", 5_000);
  await order("Musa Bello", 7_000); // not paid yet, which is no problem by itself
  await match(id, (await pay(5_000, now())).id);
  expect(await list()).toEqual({});
});

test("paid too little: it shows what came, and goes when the rest comes", async () => {
  const id = await order("Ada Obi", 5_000);
  const first = await pay(3_000, { payer: "ADA OBI" });
  await match(id, first.id);
  expect((await listAttention(db.pool)).part).toMatchObject({
    total: 1,
    shown: [
      {
        number: "1",
        customer: "Ada Obi",
        total: 5_000_00n,
        received: { reported: 3_000_00n },
        payments: [{ id: first.id, payer: "ADA OBI", amount: 3_000_00n, trust: "reported" }],
      },
    ],
  });
  await match(id, (await pay(2_000)).id);
  expect(await list()).toEqual({});
});

test("money sent back: it shows what is left, and goes when the match is undone or paid again", async () => {
  const [a, b] = [await order("Ada Obi", 5_000), await order("Musa Bello", 6_000)];
  const [first, second] = [await pay(5_000), await pay(6_000)];
  await match(a, first.id);
  await match(b, second.id);
  await first.sendBack(5_000, "1");
  await second.sendBack(1_000, "1");
  expect(await list()).toEqual({ lost: ["2", "1"] });
  expect((await listAttention(db.pool)).lost.shown[0]?.payments).toMatchObject([
    { amount: 6_000_00n, counts: 5_000_00n },
  ]);
  await undoMatch(db.pool, (await listMatches(db.pool, { order: a })).live[0]?.id as string, ME);
  await match(b, (await pay(1_000)).id);
  expect(await list()).toEqual({});
});

test("a cancelled order that was paid goes when its match is undone", async () => {
  const id = await order("Ada Obi", 5_000);
  await match(id, (await pay(5_000)).id);
  await cancelOrder(db.pool, id, 1, true, ME);
  expect(await list()).toEqual({ cancelled: ["1"] });
  await undoMatch(db.pool, (await listMatches(db.pool, { order: id })).live[0]?.id as string, ME);
  expect(await list()).toEqual({});
});

test("money for no order: matched, or said to be for none", async () => {
  const old = await pay(900); // from long before the first order
  const early = await pay(1_100, now());
  expect(await list()).toEqual({}); // nobody types orders yet, so no payment misses one
  const id = await order("Ada Obi", 4_000);
  const { id: payment } = await pay(5_000, now());
  expect((await list()).loose?.sort()).toEqual([early.id, payment].sort());
  expect((await list()).loose).not.toContain(old.id);
  await sayOf(db.pool, early.id, "payment.no_order", ME);

  await match(id, payment);
  expect((await listAttention(db.pool)).loose.shown).toMatchObject([{ free: 1_000_00n }]);
  await sayOf(db.pool, payment, "payment.no_order", ME);
  expect(await list()).toEqual({});
  expect(await noOrder(db.pool, payment)).toMatchObject({ at: expect.any(Date) });

  // It comes back when someone changes their mind, or takes the match off.
  await sayOf(db.pool, payment, "payment.for_order", ME);
  expect(await list()).toEqual({ loose: [payment] });
  expect(await noOrder(db.pool, payment)).toBeUndefined();
  await sayOf(db.pool, payment, "payment.no_order", ME);
  await undoMatch(db.pool, (await listMatches(db.pool, { order: id })).live[0]?.id as string, ME);
  expect(await list()).toEqual({ loose: [payment] });
  expect(await sayOf(db.pool, id, "payment.no_order", ME)).toBe(false); // not a payment
});

test("a claim waits an hour for proof, and goes when it is proven or stopped", async () => {
  const age = () => owner.query("UPDATE payment SET created_at = now() - interval '61 minutes'");
  await order("Ada Obi", 9_000);
  const claim = await pay(5_000, now(), "fake-plain");
  expect(await list()).toEqual({});
  await age();
  expect(await list()).toEqual({ claimed: [claim.id] });
  await undoJoin(db.pool, claim.report, ME);
  expect(await list()).toEqual({ waiting: [claim.report] });
  await setAside(db.pool, claim.report, ME);
  expect(await list()).toEqual({});

  const proven = await pay(6_000, now(), "fake-plain");
  await age();
  expect(await list()).toEqual({ claimed: [proven.id] });
  await proven.confirm();
  expect(await list()).toEqual({ loose: [proven.id] }); // real now, and for no order yet
});

test("the count says how many there are, when only some are shown", async () => {
  for (const naira of [1_000, 2_000, 3_000])
    await match(await order(`Customer ${naira}`, 9_000), (await pay(naira)).id);
  const { part } = await listAttention(db.pool, 2);
  expect([part.total, part.shown.map((o) => o.number)]).toEqual([3, ["3", "2"]]);
});

test("on random days, the list agrees with the orders and payments themselves", async () => {
  let seed = 5;
  const pick = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const ids: string[] = [];
  for (let i = 0; i < 6; i++) ids.push(await order(`Customer ${i}`, 1_000 * (1 + pick(9))));
  const paid: Awaited<ReturnType<typeof pay>>[] = [];
  for (let i = 0; i < 6; i++) paid.push(await pay(1_000 * (i + 1), now()));
  const seen = new Set<string>();
  const version = new Map(ids.map((id) => [id, 1]));
  for (let step = 0; step < 60; step++) {
    const [one, id] = [paid[pick(6)] as (typeof paid)[0], ids[pick(6)] as string];
    const what = pick(12);
    if (what < 6) await match(id, one.id, pick(2) ? 1 + pick(3_000) : undefined);
    else if (what < 8) {
      const { live } = await listMatches(db.pool, { payment: one.id });
      if (live[0]) await undoMatch(db.pool, live[0].id, ME);
    } else if (what < 10) await one.sendBack(1 + pick(900), `part ${step}`);
    else {
      const at = version.get(id) ?? 1;
      await cancelOrder(db.pool, id, at, at % 2 === 1, ME);
      version.set(id, at + 1);
    }

    const found = await listAttention(db.pool);
    const listed = Object.fromEntries(
      [found.lost, found.cancelled, found.over, found.part].flatMap(({ shown }) =>
        shown.map((o) => [o.id, o.trouble]),
      ),
    );
    const expected: Record<string, string> = {};
    for (const o of (await listOrders(db.pool, 1, 200)).orders) {
      const { live } = await listMatches(db.pool, { order: o.id });
      const lost = live.some((m) => m.counts < m.amount);
      const trouble = orderTrouble(o.total, o.received, { cancelled: o.cancelled, lost });
      if (!trouble) continue;
      expected[o.id] = trouble;
      seen.add(trouble);
    }
    expect(listed, `step ${step}`).toEqual(expected);

    const free: Record<string, bigint> = {};
    for (const p of (await listPayments(db.pool, 1, 200)).payments) {
      const { live } = await listMatches(db.pool, { payment: p.id });
      const left = p.amount - p.sentBack - live.reduce((sum, m) => sum + m.amount, 0n);
      if (left > 0n) free[p.id] = left;
    }
    expect(
      Object.fromEntries(found.loose.shown.map((l) => [l.payment.id, l.free])),
      `step ${step}`,
    ).toEqual(free);
  }
  expect([...seen].sort()).toEqual(expect.arrayContaining(["cancelled", "lost", "part"]));
}, 60_000);
