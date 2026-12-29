import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { clues, mostFor, orderNamed, standing, suggest } from "../src/core/matching.ts";
import { approveOrder, markOf } from "../src/db/approvals.ts";
import { sayOf } from "../src/db/attention.ts";
import { goingBack, paidGoingBack } from "../src/db/back.ts";
import { turn } from "../src/db/care.ts";
import { findPayments, listPayments } from "../src/db/ledger.ts";
import {
  freeOf,
  howItMatched,
  listMatches,
  matchNamed,
  matchPayment,
  ordersFor,
  paymentsFor,
  undoMatch,
} from "../src/db/matches.ts";
import { cancelOrder, listOrders } from "../src/db/orders.ts";
import { undoJoin } from "../src/db/payments.ts";
import { migratedDatabase } from "./database.ts";
import { ME, shop } from "./shop.ts";

const none = { claimed: 0n, reported: 0n, confirmed: 0n };

test.each([
  [{}, "unpaid", 100n, 0n],
  [{ claimed: 500n }, "unpaid", 100n, 0n], // someone's word pays for nothing
  [{ reported: 40n }, "part", 60n, 0n],
  [{ reported: 100n }, "awaiting", 0n, 0n],
  [{ reported: 1n, confirmed: 99n }, "awaiting", 0n, 0n],
  [{ confirmed: 100n }, "paid", 0n, 0n],
  [{ confirmed: 100n, reported: 5n }, "paid", 0n, 5n],
])("an order of 100 that received %o is %s", (received, state, owed, over) => {
  expect(standing(100n, { ...none, ...received })).toEqual({ state, owed, over });
});

test("a claim can't keep real money out", () => {
  const claimed = { ...none, claimed: 100n };
  expect(mostFor(100n, claimed, 70n, "claimed")).toBe(0n);
  expect(mostFor(100n, claimed, 70n, "reported")).toBe(70n);
  expect(mostFor(100n, { ...none, confirmed: 80n }, 70n, "confirmed")).toBe(20n);
});

test("suggestions need a clue, and the best comes first", () => {
  const pair = (customer: string, payer: string | null, free: bigint) => ({
    customer,
    payer,
    owed: 100n,
    free,
  });
  expect(clues(pair("Ada Obi", "OBI ADA NKEM", 100n))).toEqual(["amount", "name"]);
  expect(clues(pair("Ada", "Ada", 99n))).toEqual([]); // one word is too little to go by
  const from = [
    pair("Ada Obi", "Musa Bello", 5n),
    pair("Ada Obi", "Ada Obi", 5n),
    pair("Ada Obi", null, 100n),
    pair("Ada Obi", "Ada Obi", 100n),
  ];
  expect(suggest(from, (one) => one).map(({ one }) => from.indexOf(one))).toEqual([3, 2, 1]);
});

test.each([
  ["order 12", "12"],
  ["TRF/ORDER12/ADA OBI", "12"],
  ["Order No. 0012 rice", "12"],
  ["ORD-12", "12"],
  ["inv #12", "12"],
  ["#12", "12"],
  ["Order 12 and order 12", "12"],
  ["order 12, order 13", undefined],
  ["12", undefined],
  ["rice 12 bags", undefined],
  ["order 5,000", undefined],
  ["order 12.5", undefined],
  ["border 12", undefined],
  ["order of 12 bags", undefined],
  ["order 2 cartons", undefined],
  ["order 2kg rice", undefined],
  ["order 12 and 13", undefined],
  ["inv 2024-0012", undefined],
  ["Order number 12-ab9", undefined],
  ["order 12 from Ada", "12"],
  ["order 12 thanks", "12"],
  ["#12 and #13", undefined],
  ["order 12 or #13", undefined],
  ["ORD-12-ORD-13", undefined],
  ["order 12 - 15", undefined],
  ["order 12 / 13", undefined],
  ["order 3 shirts", undefined],
  ["", undefined],
])("a transfer that says %o names order %s", (words, number) => {
  expect(orderNamed([words])).toBe(number);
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

/** What the list of orders says about each. */
const orders = async () =>
  Object.fromEntries(
    (await listOrders(db.pool, 1, 200)).orders.map((o) => {
      const { state, owed, over } = standing(o.total, o.received);
      return [o.customer, over ? `${state}, ${over / 100n} over` : `${state}, owes ${owed / 100n}`];
    }),
  );

test("an order paid in parts, first reported and then confirmed", async () => {
  const id = await order("Ada Obi", 10_000);
  const [first, second] = [await pay(6_000), await pay(5_000)];
  expect(await match(id, first.id)).toEqual({ order: id });
  expect(await orders()).toEqual({ "Ada Obi": "part, owes 4000" });
  expect(await match(id, second.id)).toEqual({ order: id }); // only what is owed is used
  expect(await orders()).toEqual({ "Ada Obi": "awaiting, owes 0" });
  expect(await freeOf(db.pool, second.id)).toBe(1_000_00n);
  await first.confirm();
  expect(await orders()).toEqual({ "Ada Obi": "awaiting, owes 0" });
  await second.confirm();
  expect(await orders()).toEqual({ "Ada Obi": "paid, owes 0" });
  expect(await match(id, second.id)).toBe("nothing owed");
});

test("one payment split between orders, never beyond what it is", async () => {
  const [a, b] = [await order("Ada Obi", 6_000), await order("Musa Bello", 9_000)];
  const { id } = await pay(10_000);
  expect(await match(a, id, 7_000)).toEqual({ most: 6_000_00n });
  expect(await match(a, id)).toEqual({ order: a });
  expect(await match(b, id, 5_000)).toEqual({ most: 4_000_00n });
  expect(await match(b, id, 1_500)).toEqual({ order: b });
  expect(await match(b, id)).toEqual({ order: b });
  expect(await orders()).toEqual({
    "Ada Obi": "awaiting, owes 0",
    "Musa Bello": "part, owes 5000",
  });
  expect(await match(b, id)).toBe("changed"); // nothing is left
});

test("undoing a match frees the money, keeps the history, and works once", async () => {
  const [a, b] = [await order("Ada Obi", 5_000), await order("Musa Bello", 5_000)];
  const { id } = await pay(5_000);
  await match(a, id);
  const [made] = (await listMatches(db.pool, { order: a })).live;
  const both = await Promise.all([1, 2].map(() => undoMatch(db.pool, made?.id as string, ME)));
  expect(both.sort()).toEqual([false, true]);
  expect(await match(b, id)).toEqual({ order: b });
  expect(await orders()).toEqual({
    "Ada Obi": "unpaid, owes 5000",
    "Musa Bello": "awaiting, owes 0",
  });
  expect(await listMatches(db.pool, { order: a })).toMatchObject({
    live: [],
    undone: [{ amount: 5_000_00n, payment: id }],
  });
  const { rows } = await db.pool.query(
    "SELECT action FROM event WHERE subject_id = $1 ORDER BY id",
    [a],
  );
  expect(rows.map((r) => r.action)).toEqual(["order.added", "order.matched", "order.unmatched"]);
});

test("a payment that is sent back reopens its order, and the match stays in the history", async () => {
  const id = await order("Ada Obi", 5_000);
  const paid = await pay(5_000);
  await paid.confirm();
  await match(id, paid.id);
  expect(await orders()).toEqual({ "Ada Obi": "paid, owes 0" });
  await paid.sendBack(2_000, "1");
  expect(await orders()).toEqual({ "Ada Obi": "part, owes 2000" });
  await paid.sendBack(3_000, "2");
  expect(await orders()).toEqual({ "Ada Obi": "unpaid, owes 5000" });
  expect((await listMatches(db.pool, { order: id })).live).toMatchObject([
    { amount: 5_000_00n, counts: 0n },
  ]);
  const again = await pay(5_000);
  expect(await match(id, again.id)).toEqual({ order: id });
  expect(await orders()).toEqual({ "Ada Obi": "awaiting, owes 0" });
});

test("a part refund of a split payment is held against each order, because we can't tell which", async () => {
  const [a, b] = [await order("Ada Obi", 6_000), await order("Musa Bello", 3_000)];
  const paid = await pay(10_000);
  await match(a, paid.id);
  await match(b, paid.id);
  await paid.sendBack(1_000, "1"); // what was for no order covers it
  expect(await orders()).toEqual({
    "Ada Obi": "awaiting, owes 0",
    "Musa Bello": "awaiting, owes 0",
  });
  await paid.sendBack(2_000, "2");
  expect(await orders()).toEqual({ "Ada Obi": "part, owes 2000", "Musa Bello": "part, owes 2000" });
  // A person who knows says so, and the other is whole again.
  const [, toB] = (await listMatches(db.pool, { payment: paid.id })).live;
  await undoMatch(db.pool, toB?.id as string, ME);
  expect(await match(b, paid.id)).toEqual({ order: b });
  expect(await orders()).toEqual({
    "Ada Obi": "awaiting, owes 0",
    "Musa Bello": "part, owes 2000",
  });
});

test("a payment that loses its last report pays for nothing", async () => {
  const id = await order("Ada Obi", 5_000);
  const paid = await pay(5_000);
  await match(id, paid.id);
  await undoJoin(db.pool, paid.report, ME);
  expect(await orders()).toEqual({ "Ada Obi": "unpaid, owes 5000" });
  expect((await listMatches(db.pool, { order: id })).live).toMatchObject([
    { counts: 0n, trust: null },
  ]);
});

test("a claim is shown, settles nothing, and gives way to real money", async () => {
  const id = await order("Ada Obi", 5_000);
  const claim = await pay(5_000, {}, "fake-plain");
  expect(await match(id, claim.id)).toEqual({ order: id });
  expect(await orders()).toEqual({ "Ada Obi": "unpaid, owes 5000" });
  expect((await listOrders(db.pool, 1, 200)).orders[0]?.received.claimed).toBe(5_000_00n);
  expect(await match(id, (await pay(5_000, {}, "fake-plain")).id)).toBe("nothing owed");
  expect(await match(id, (await pay(5_000)).id)).toEqual({ order: id });
  expect(await orders()).toEqual({ "Ada Obi": "awaiting, owes 0" });
});

test("sent twice, or by two people at once, a match is made once", async () => {
  const [a, b] = [await order("Ada Obi", 20_000), await order("Musa Bello", 20_000)];
  const { id } = await pay(10_000);
  const seenFree = await freeOf(db.pool, id);
  const send = (orderId: string) =>
    matchPayment(db.pool, { order: { id: orderId }, payment: id, amount: 4_000_00n, seenFree }, ME);
  const answers = await Promise.all([send(a), send(a), send(b)]);
  expect(answers.filter((x) => x === "changed")).toHaveLength(2);
  expect(await freeOf(db.pool, id)).toBe(6_000_00n);
});

test("suggestions both ways, and a number for the rest", async () => {
  const [ada, musa] = [await order("Ada Obi", 5_000), await order("Musa Bello", 7_000)];
  const [exact, named, other] = [
    await pay(5_000, { payer: "OBI ADA" }),
    await pay(2_000, { payer: "Bello Musa" }),
    await pay(1_234, { payer: "Someone Else" }),
  ];
  const offers = async (id: string) =>
    (await paymentsFor(db.pool, id)).map((o) => [o.one.id, o.why]);
  expect(await offers(ada)).toEqual([[exact.id, ["amount", "name"]]]);
  expect(await offers(musa)).toEqual([[named.id, ["name"]]]);
  const forPayment = async (id: string) => {
    const [line] = await findPayments(db.pool, [id]);
    return line ? (await ordersFor(db.pool, line)).map((o) => [o.one.number, o.most]) : [];
  };
  expect(await forPayment(exact.id)).toEqual([["1", 5_000_00n]]);
  expect(await forPayment(named.id)).toEqual([["2", 2_000_00n]]);
  expect(await forPayment(other.id)).toEqual([]);
  const byNumber = (number: string) =>
    matchPayment(
      db.pool,
      { order: { number }, payment: other.id, amount: undefined, seenFree: 1_234_00n },
      ME,
    );
  expect(await byNumber("99")).toBe("no order");
  expect(await byNumber("2")).toEqual({ order: musa });
  await match(ada, exact.id);
  expect(await offers(ada)).toEqual([]);
  expect(await forPayment(exact.id)).toEqual([]);
});

describe("matching by itself", () => {
  const approve = (id: string) =>
    approveOrder(db.pool, id, { version: 1, doubts: markOf([]), sure: true }, ME);
  /** An approved order of 5,000, and confirmed money that names it. */
  async function both({ naira = 5_000, words = "order 1", confirm = true } = {}) {
    const id = await order("Ada Obi", 5_000);
    expect(await approve(id)).toBe("approved");
    const paid = await pay(naira, { words });
    if (confirm) await paid.confirm();
    return { id, paid };
  }

  test("it does nothing until the owner turns it on, and again once it is off", async () => {
    const { id, paid } = await both();
    expect(await matchNamed(db.pool)).toBe(0);
    await turn(db.pool, "matching", true, ME);
    expect(await matchNamed(db.pool)).toBe(1);
    expect(await matchNamed(db.pool)).toBe(0);
    expect(await orders()).toEqual({ "Ada Obi": "paid, owes 0" });
    const { live } = await listMatches(db.pool, { order: id });
    expect(live).toMatchObject([{ payment: paid.id, alone: true, by: null }]);
    // What a person undid stays undone.
    await undoMatch(db.pool, live[0]?.id as string, ME);
    expect(await matchNamed(db.pool)).toBe(0);
    expect(await howItMatched(db.pool)).toEqual({ made: 1, undone: 1 });
    await turn(db.pool, "matching", false, ME);
    const next = await order("Musa Bello", 700);
    await approve(next);
    await (await pay(700, { words: "order 2" })).confirm();
    expect(await matchNamed(db.pool)).toBe(0);
  });

  test("twice at once, it matches once", async () => {
    await turn(db.pool, "matching", true, ME);
    await both();
    await (await pay(5_000, { words: "order 1 again" })).confirm(); // and money sent twice is not
    const made = await Promise.all([1, 2, 3].map(() => matchNamed(db.pool)));
    expect(made.sort()).toEqual([0, 0, 1]);
    expect(await orders()).toEqual({ "Ada Obi": "paid, owes 0" });
  });

  test("anything less than certain waits for a person", async () => {
    await turn(db.pool, "matching", true, ME);
    const waits = async (what: string) => expect(await matchNamed(db.pool), what).toBe(0);
    const { id } = await both({ confirm: false });
    await waits("only reported");
    for (const [words, naira] of [
      ["order 1", 4_999],
      ["order 1", 5_001],
      ["rice", 5_000],
      ["order 9", 5_000],
    ] as const) {
      await (await pay(naira, { words })).confirm();
      await waits(`${words}, ${naira}`);
    }
    const back = await pay(5_000, { words: "order 1" });
    await back.confirm();
    await back.sendBack(1, "a");
    await waits("partly sent back");
    const going = await pay(5_000, { words: "order 1" });
    await going.confirm();
    await db.pool.query(
      `INSERT INTO notice (connection_id, body, trust)
       SELECT connection_id, 'going back', 'confirmed' FROM evidence WHERE id = $1`,
      [going.report],
    );
    await db.pool.query(
      `INSERT INTO notice_read (notice_id, reports, problems)
       SELECT n.id, 0, jsonb_build_array(jsonb_build_object('back', e.record_id)) FROM notice n
       JOIN evidence e USING (connection_id) WHERE e.id = $1 AND n.body = 'going back'`,
      [going.report],
    );
    expect(await goingBack(db.pool, [going.id])).toEqual(new Set([going.id]));
    await waits("its company says that it is going back");
    // Matched by hand all the same, the order says so in every list.
    await owner.query(
      "INSERT INTO order_match (order_id, payment_id, currency, amount_minor, matched_by) VALUES ($1, $2, 'NGN', 1, $3)",
      [id, going.id, ME],
    );
    expect(await paidGoingBack(db.pool, [id])).toEqual(new Set([id]));
    await owner.query("UPDATE order_match SET undone_by = $1, undone_at = now()", [ME]);
    expect(await paidGoingBack(db.pool, [id])).toEqual(new Set());
    const other = await pay(5_000, { words: "order 1" });
    await sayOf(db.pool, other.id, "payment.no_order", ME);
    await other.confirm();
    await waits("a person said that it is for no order");
    const unapproved = await order("Musa Bello", 800);
    await (await pay(800, { words: "order 2" })).confirm();
    await waits("nobody approved the order");
    await cancelOrder(db.pool, id, 1, true, ME);
    await (await pay(5_000, { words: "order 1" })).confirm();
    await waits("cancelled");
    await approve(unapproved);
    expect(await matchNamed(db.pool)).toBe(1); // and the yes was all that this one lacked
  });

  test("a shop's own number counts too, unless two orders fit", async () => {
    await turn(db.pool, "matching", true, ME);
    const ids = [await order("Ada Obi", 5_000), await order("Musa Bello", 5_000)];
    for (const id of ids) await approve(id);
    const { rows } = await db.pool.query(
      "INSERT INTO connection (connector, label) VALUES ('fake-signed', 'Shop') RETURNING id",
    );
    const from = (id: string | undefined, number: string) =>
      db.pool.query("INSERT INTO order_from VALUES ($1, $2, $3, $3)", [id, rows[0].id, number]);
    await from(ids[0], "1042");
    await from(ids[1], "1"); // the shop's order 1 is our order 2
    await (await pay(5_000, { words: "order 1" })).confirm();
    expect(await matchNamed(db.pool)).toBe(0);
    await (await pay(5_000, { words: "order 1042" })).confirm();
    expect(await matchNamed(db.pool)).toBe(1);
    // Ours is paid now. The money for "order 1" may still be ours, paid twice.
    expect(await matchNamed(db.pool)).toBe(0);
  });

  test("a year in a shop's number is not the number of the order", async () => {
    await turn(db.pool, "matching", true, ME);
    await order("Ada Obi", 9_000);
    const id = await order("Musa Bello", 5_000);
    await approve(id);
    const { rows } = await db.pool.query(
      "INSERT INTO connection (connector, label) VALUES ('fake-signed', 'Shop') RETURNING id",
    );
    await db.pool.query("INSERT INTO order_from VALUES ($1, $2, 'a', '7/2026')", [id, rows[0].id]);
    await (await pay(5_000, { words: "order 2026" })).confirm();
    expect(await matchNamed(db.pool)).toBe(0);
  });

  test.each(["#1", "0001", "WC-1", "1/2026"])(
    "a shop that writes its order as %s is seen beside our own order 1",
    async (written) => {
      await turn(db.pool, "matching", true, ME);
      const ids = [await order("Ada Obi", 5_000), await order("Musa Bello", 5_000)];
      for (const id of ids) await approve(id);
      const { rows } = await db.pool.query(
        "INSERT INTO connection (connector, label) VALUES ('fake-signed', 'Shop') RETURNING id",
      );
      await db.pool.query("INSERT INTO order_from VALUES ($1, $2, 'a', $3)", [
        ids[1],
        rows[0].id,
        written,
      ]);
      await (await pay(5_000, { words: "order 1" })).confirm();
      expect(await matchNamed(db.pool)).toBe(0);
    },
  );
});

test("a cancelled order takes no money, and says what it already had", async () => {
  const id = await order("Ada Obi", 5_000);
  const [first, second] = [await pay(3_000), await pay(2_000, { payer: "Ada Obi" })];
  await match(id, first.id);
  await cancelOrder(db.pool, id, 1, true, ME);
  expect(await match(id, second.id)).toBe("no order");
  expect(await paymentsFor(db.pool, id)).toEqual([]);
  expect((await listOrders(db.pool, 1, 200)).orders[0]).toMatchObject({
    cancelled: true,
    received: { reported: 3_000_00n },
  });
});

test("the database itself refuses too much, a cancelled order, and rewriting", async () => {
  const [open, gone] = [await order("Ada Obi", 9_000), await order("Musa Bello", 9_000)];
  await cancelOrder(db.pool, gone, 1, true, ME);
  const { id } = await pay(5_000);
  const insert = (orderId: string, kobo: number, currency = "NGN") =>
    db.pool.query(
      `INSERT INTO order_match (order_id, payment_id, currency, amount_minor, matched_by)
       VALUES ($1, $2, $3, $4, 'test')`,
      [orderId, id, currency, kobo],
    );
  await expect(insert(open, 500_001)).rejects.toThrow("can't exceed the payment");
  await expect(insert(gone, 1)).rejects.toThrow("cancelled");
  await expect(insert(open, 1, "USD")).rejects.toThrow();
  // Together too much: one of them has to lose, whoever comes first.
  const both = await Promise.allSettled([insert(open, 300_000), insert(open, 300_000)]);
  expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  await expect(db.pool.query("UPDATE order_match SET amount_minor = 1")).rejects.toThrow(
    "permission denied",
  );
  await expect(db.pool.query("DELETE FROM order_match")).rejects.toThrow("permission denied");
  await db.pool.query("UPDATE order_match SET undone_by = 'test', undone_at = now()");
  await expect(
    db.pool.query("UPDATE order_match SET undone_by = NULL, undone_at = NULL"),
  ).rejects.toThrow("already undone");
});

test("on random days, orders never receive more than the money that is there", async () => {
  let seed = 11;
  const pick = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const ids = [];
  for (let i = 0; i < 6; i++) ids.push(await order(`Customer ${i}`, 1_000 * (1 + pick(9))));
  const paid = [];
  for (let i = 0; i < 6; i++) paid.push(await pay(1_000 * (1 + pick(9))));
  let shrunk = 0;
  for (let step = 0; step < 80; step++) {
    const one = paid[pick(6)] as (typeof paid)[0];
    const what = pick(10);
    if (what < 6)
      await match(ids[pick(6)] as string, one.id, pick(2) ? 1 + pick(3_000) : undefined);
    else if (what < 9) {
      const { live } = await listMatches(db.pool, { payment: one.id });
      const chosen = live[pick(Math.max(1, live.length))];
      if (chosen) await undoMatch(db.pool, chosen.id, ME);
    } else await one.sendBack(1 + pick(1_500), `part ${step}`);

    const { payments } = await listPayments(db.pool, 1, 200);
    for (const { id, amount, sentBack } of payments) {
      const there = amount > sentBack ? amount - sentBack : 0n;
      const { live } = await listMatches(db.pool, { payment: id });
      const counts = live.reduce((sum, m) => sum + m.counts, 0n);
      expect(counts <= there, `step ${step}`).toBe(true);
      if (live.some((m) => m.counts < m.amount)) shrunk++;
    }
    // An order may be over, when an undo gives a shrunken match its money back. All of them together
    // may not.
    const all = (await listOrders(db.pool, 1, 200)).orders.map((o) => o.received.reported);
    const money = payments.map((p) => (p.amount > p.sentBack ? p.amount - p.sentBack : 0n));
    const sum = (of: bigint[]) => of.reduce((a, b) => a + b, 0n);
    expect(sum(all) <= sum(money), `step ${step}`).toBe(true);
  }
  expect(shrunk).toBeGreaterThan(5);
}, 60_000);
