import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import shop from "../connectors/woocommerce/connector.ts";
import samples from "../connectors/woocommerce/samples.ts";
import { atSite, siteIn } from "../src/connections/client.ts";
import type { Connector } from "../src/connections/contract.ts";
import { faults } from "../src/connections/samples.ts";
import { asOrder, decideArrival, type Incoming, incomingProblem } from "../src/core/arriving.ts";
import { type Order, readOrder } from "../src/core/order.ts";
import { approveOrder, markOf } from "../src/db/approvals.ts";
import { settleShop, shopOf } from "../src/db/arrivals.ts";
import { listAttention } from "../src/db/attention.ts";
import { healthFacts } from "../src/db/health.ts";
import type { PaymentLine } from "../src/db/ledger.ts";
import { ordersFor, paymentsFor } from "../src/db/matches.ts";
import { listMessages } from "../src/db/messages.ts";
import { addOrder, cancelOrder, changeOrder, listOrders, openOrder } from "../src/db/orders.ts";
import { lookUp } from "../src/receiving/lookup.ts";
import { receive, sweep } from "../src/receiving/receive.ts";
import { migratedDatabase } from "./database.ts";
import { connect, desk, message, report, write } from "./fake.ts";

let db: Awaited<ReturnType<typeof migratedDatabase>>;
let owner: Client;
const logged = vi.spyOn(console, "error").mockImplementation(() => {});
beforeAll(async () => {
  db = await migratedDatabase();
  owner = new Client({ connectionString: db.owner });
  await owner.connect();
});
afterAll(async () => {
  await owner.end();
  await db.drop();
});
const ours = (given = {}) =>
  desk(db.pool, {
    connectors: new Map([[shop.name, shop]]),
    secrets: async () => samples.secrets,
    ...given,
  });
let at: { id: string; code: string };
beforeEach(async () => {
  logged.mockClear();
  await owner.query("TRUNCATE connection, customer_order, order_message, event, payment CASCADE");
  at = await connect(db.pool, shop.name);
  await owner.query("UPDATE connection SET created_at = '2026-11-30' WHERE id = $1", [at.id]);
});

const first = JSON.parse(samples.messages[0]?.body as string);
const T = (minute: number) => ({
  date_modified_gmt: `2026-12-01T12:${String(minute).padStart(2, "0")}:00`,
});
const send = async (given: object, sign = true) => {
  const body = JSON.stringify({ ...first, ...given });
  return (
    await receive(
      ours(),
      at.code,
      message(body, sign ? samples.sign?.(body, samples.secrets, 0) : {}),
    )
  ).status;
};
/** Sent, and read. */
const say = async (...all: object[]) => {
  for (const given of all) {
    expect(await send(given)).toBe(200);
    await sweep(ours());
  }
};
const orders = async () => (await listOrders(db.pool)).orders;
const only = async () => {
  const all = await orders();
  expect(all).toHaveLength(1);
  const id = all[0]?.id as string;
  return {
    id,
    ...((await openOrder(db.pool, id)) as NonNullable<Awaited<ReturnType<typeof openOrder>>>),
  };
};
const attention = () => listAttention(db.pool);
const two = {
  ...T(5),
  total: "88500.75",
  line_items: [{ ...first.line_items[0], quantity: 1, total: "85000.75" }],
};
const ME = "person:00000000-0000-0000-0000-000000000001";

test("an order placed in the shop waits here for a yes, to the kobo", async () => {
  await say({});
  const { id, now, number } = await only();
  expect(now).toMatchObject({ customer: "Ada Obi", total: 17350150n, by: "Made-up", version: 1 });
  expect(now.lines.map(({ what, quantity, amount }) => [what, quantity, amount])).toEqual([
    ["Rice, 50 kg", 2000n, 17000150n],
    ["Delivery: Lagos delivery", 1000n, 350000n],
  ]);
  expect((await attention()).arrived).toMatchObject({
    total: 1,
    shown: [{ id, number, customer: "Ada Obi", shop: "Made-up, order 727" }],
  });
  const seen = { version: 1, doubts: markOf([]), sure: true };
  expect(await approveOrder(db.pool, id, seen, ME)).toBe("approved");
  expect((await attention()).arrived.total).toBe(0);
});

test("sent many times at once, and by both topics, it is one order", async () => {
  await Promise.all(Array.from({ length: 6 }, (_, i) => send({ again: i })));
  await Promise.all([sweep(ours()), sweep(ours()), sweep(ours())]);
  expect((await only()).now.version).toBe(1);
});

test("its changes are followed, and an old message that comes late changes nothing", async () => {
  await say({}, two);
  expect((await only()).now).toMatchObject({ version: 2, total: 8850075n });
  await say({ ...T(3), customer_note: "older" }, { ...two, ...T(6), status: "completed" });
  expect((await only()).now).toMatchObject({ version: 2, total: 8850075n });
  await say({ ...two, ...T(7), status: "cancelled" });
  expect((await only()).now).toMatchObject({ version: 3, cancelled: true });
  await say({ ...T(6), status: "processing" });
  expect((await only()).now.cancelled).toBe(true);
  await say({ ...two, ...T(8), status: "processing" });
  expect((await only()).now).toMatchObject({ version: 4, cancelled: false, total: 8850075n });
});

test("a change after a yes takes the yes away", async () => {
  await say({});
  const { id } = await only();
  await approveOrder(db.pool, id, { version: 1, doubts: markOf([]), sure: true }, ME);
  await say(two);
  expect((await orders())[0]?.approval).toBe("changed");
  expect((await attention()).arrived.total).toBe(1);
});

const typed = (customer: string): Order => {
  const read = readOrder({
    customer,
    note: "",
    lines: [{ what: "Rice", quantity: "1", price: "80000" }],
  });
  if ("problem" in read) throw new Error(read.problem);
  return read.order;
};

test("once a person changed it here, the shop never overwrites it, and the difference is shown", async () => {
  await say({});
  const { id } = await only();
  expect(await changeOrder(db.pool, id, 1, typed("Ada O."), ME)).toBe(true);
  await say({ ...T(1), status: "processing" }); // nothing new was said about what was ordered
  expect((await attention()).apart.total).toBe(0);
  await say(two);
  expect((await only()).now).toMatchObject({ version: 2, customer: "Ada O." });
  const { apart, arrived } = await attention();
  expect([apart.total, arrived.total]).toEqual([1, 0]);
  // Another change here settles nothing, and later news that changes nothing does not hide it.
  await changeOrder(db.pool, id, 2, typed("Ada Obi O."), ME);
  await say({ ...two, ...T(9), status: "completed" });
  expect((await attention()).apart.total).toBe(1);
  expect((await shopOf(db.pool, id))?.differs).toMatchObject({
    cancelled: false,
    order: { total: 8850075n },
  });

  expect(await settleShop(db.pool, id, 2, true, ME)).toBe(false); // an old page
  expect(await settleShop(db.pool, id, 3, true, ME)).toBe(true);
  expect((await only()).now).toMatchObject({ version: 4, total: 8850075n, customer: "Ada Obi" });
  expect((await attention()).apart.total).toBe(0);
  expect(await settleShop(db.pool, id, 4, true, ME)).toBe(false);
});

test("a person can keep what stands here, also when the shop cancelled it", async () => {
  await say({});
  const { id } = await only();
  await changeOrder(db.pool, id, 1, typed("Ada O."), ME);
  await say({ ...T(5), status: "cancelled" });
  expect((await shopOf(db.pool, id))?.differs?.cancelled).toBe(true);
  expect(await settleShop(db.pool, id, 2, false, ME)).toBe(true);
  expect((await only()).now).toMatchObject({ version: 2, cancelled: false });
  expect((await attention()).apart.total).toBe(0);
});

test("an order cancelled here stays cancelled when the shop only says it was paid", async () => {
  await say({});
  const { id } = await only();
  await cancelOrder(db.pool, id, 1, true, ME);
  await say({ ...T(5), status: "processing" });
  expect((await only()).now.cancelled).toBe(true);
});

test("what was never placed, already over, or from before it was connected makes no order", async () => {
  await say(
    { status: "pending" },
    { id: 2, status: "checkout-draft" },
    { id: 3, status: "refunded" },
  );
  await say({ id: 4, date_created_gmt: "2026-11-29T09:00:00" });
  expect(await orders()).toEqual([]);
  expect((await attention()).messages.total).toBe(0);
  await say({ ...T(1), status: "on-hold" }); // now the customer finished it
  expect((await only()).now.customer).toBe("Ada Obi");
});

test("an order thrown away in the shop is cancelled here", async () => {
  await say({});
  const body = '{"id":727}';
  await receive(ours(), at.code, message(body, samples.sign?.(body, samples.secrets, 0)));
  await sweep(ours());
  expect((await only()).now.cancelled).toBe(true);
});

test("an order we can't make by itself waits as a message, and a person makes it once", async () => {
  await say({ currency: "USD" });
  expect(await orders()).toEqual([]);
  const [waiting] = (await listMessages(db.pool, 5)).shown;
  expect(waiting).toMatchObject({ by: "Made-up", pasted: false });
  expect(waiting?.body).toContain("priced in USD");
  const id = "00000000-0000-4000-8000-000000000009";
  await addOrder(db.pool, id, typed("Ada"), ME, waiting?.id);
  await say({ ...T(4), status: "completed", currency: "USD" });
  expect(await orders()).toHaveLength(1);
  await say(two); // it can be read now, but a person already made the order
  expect(await orders()).toHaveLength(1);
});

test("a message that a person still has open doesn't become a second order", async () => {
  await say({ currency: "USD" });
  const [waiting] = (await listMessages(db.pool, 5)).shown;
  await say(two); // meanwhile the shop corrects it, and the order makes itself
  expect(await orders()).toHaveLength(1);
  const id = "00000000-0000-4000-8000-000000000010";
  expect(await addOrder(db.pool, id, typed("Ada"), ME, waiting?.id)).toBe("taken");
  expect(await orders()).toHaveLength(1);
});

test("a message that waits is over when the shop corrects the order or cancels it", async () => {
  await say({ total: "9.00" });
  expect((await listMessages(db.pool, 5)).total).toBe(1);
  await say({ ...T(1), total: "8.00" });
  expect((await listMessages(db.pool, 5)).total).toBe(1);
  await say(T(2));
  expect((await listMessages(db.pool, 5)).total).toBe(0);
  expect((await only()).now.total).toBe(17350150n);
  await say({ id: 9, currency: "USD" }, { id: 9, ...T(3), currency: "USD", status: "cancelled" });
  expect((await listMessages(db.pool, 5)).total).toBe(0);
});

test("only the shop itself is believed, and its hello is answered without being kept", async () => {
  expect(await send({}, false)).toBe(401);
  const hello = async (body: string) => (await receive(ours(), at.code, message(body))).status;
  expect(await hello("webhook_id=12")).toBe(200);
  expect(await hello('webhook_id=12&{"id":727}')).toBe(401);
  expect((await db.pool.query("SELECT 1 FROM notice")).rowCount).toBe(0);
});

test("a shop's word that it is paid is never money", async () => {
  await say({
    status: "completed",
    transaction_id: "T123456789",
    date_paid_gmt: "2026-12-01T10:00:00",
  });
  expect((await db.pool.query("SELECT 1 FROM evidence UNION SELECT 1 FROM payment")).rowCount).toBe(
    0,
  );
  expect((await orders())[0]?.received).toEqual({ claimed: 0n, reported: 0n, confirmed: 0n });
});

test("orders that a webhook missed are found by asking, once, at the owner's own site", async () => {
  const asked: string[] = [];
  const given = ours({
    client: (operations: { url: string }[]) => {
      asked.push(...operations.map(({ url }) => url));
      return async () => ({
        status: 200,
        body: Buffer.from(JSON.stringify([first, { ...first, id: 800 }])),
      });
    },
  } as never);
  await say({});
  expect(await lookUp(given, at.id)).toBe("ok");
  expect(await lookUp(given, at.id)).toBe("ok");
  expect(asked[0]).toBe("https://shop.example/wp-json/wc/v3/orders");
  expect(await orders()).toHaveLength(2);
  const { rows } = await db.pool.query("SELECT body FROM notice WHERE trust = 'confirmed'");
  expect(rows.map(({ body }) => body.toString()).join()).not.toMatch(/example\.com|Street/);
});

test.each([
  ["myshop.com", "myshop.com"],
  [" https://www.MyShop.com.ng/shop/ ", "www.myshop.com.ng"],
  ["http://shop.example", "shop.example"],
  ["127.0.0.1", undefined],
  ["https://[::1]/", undefined],
  ["2130706433", undefined],
  ["localhost", undefined],
  ["printer.local", undefined],
  ["db.internal", undefined],
  ["https://user:pass@shop.example", undefined],
  ["shop.example:8443", undefined],
  ["file:///etc/passwd", undefined],
  ["shop.example@evil.example", undefined],
  ["", undefined],
])("the site in %j is %j", (pasted, host) => {
  expect(siteIn(pasted)).toBe(host);
  if (!host) expect(() => atSite(shop.operations, pasted)).toThrow("bad_site");
});

test("the payment that the shop names is offered first, and still only offered", async () => {
  const till = await connect(db.pool, "fake-plain");
  const paid = report({
    record: "madeup_ref_9",
    amount: 100_00n,
    from: Date.now(),
    to: Date.now(),
  });
  const other = report({ amount: 17350150n, from: Date.now(), to: Date.now(), payer: "Ada Obi" });
  await receive(desk(db.pool), till.code, message(write(paid, other)));
  await sweep(desk(db.pool));
  await say({ status: "processing", transaction_id: "madeup_ref_9" });
  const { id } = await only();
  const offers = await paymentsFor(db.pool, id);
  expect(offers.map(({ why }) => why)).toEqual([["named"], ["amount", "name"]]);
  const line = offers[0]?.one as PaymentLine;
  expect((await ordersFor(db.pool, line)).map(({ why }) => why)).toEqual([["named"]]);
  expect((await orders())[0]?.received.claimed).toBe(0n);
  // The shop corrects itself: the first number counts for nothing.
  await say({ ...T(5), status: "processing", transaction_id: "another" });
  expect((await paymentsFor(db.pool, id)).map(({ why }) => why)).toEqual([["amount", "name"]]);
});

test("an order is found by the number that the shop shows", async () => {
  await say({ number: "A-727" });
  expect((await listOrders(db.pool, 1, 50, { find: "A-727" })).orders).toHaveLength(1);
  expect((await listOrders(db.pool, 1, 50, { find: "A-72" })).total).toBe(0);
});

test("when a shop stops sending, the owner is told", async () => {
  await say({});
  const told = async () =>
    (await healthFacts(db.pool, new Date(Date.now() + 3_600_000)))[0]?.facts.untold;
  expect(await told()).toBe(0);
  const missed = Buffer.from(JSON.stringify([{ ...first, id: 900 }]));
  const client = () => async () => ({ status: 200, body: missed });
  await lookUp(ours({ client } as never), at.id);
  expect(await told()).toBe(1);
  await say({ id: 901 }); // it sends again
  expect(await told()).toBe(0);
});

const given = samples.messages[0]?.orders?.[0] as Incoming;
test("lines that don't come to the shop's total are never made to fit", () => {
  expect(asOrder(given)).toHaveProperty("order");
  expect(asOrder({ ...given, total: "173501.49" })).toHaveProperty("problem");
});
test.each([
  [{ record: "" }],
  [{ number: "a\u0000b" }],
  [{ state: "paid" }],
  [{ changed: Number.NaN }],
  [{ placed: Date.UTC(1999, 0, 1) }],
  [{ currency: "naira" }],
  [{ total: "" }],
  [{ reference: "x".repeat(201) }],
  [{ typed: { ...given.typed, note: "\0" } }],
])("an impossible order is refused: %j", (part) => {
  expect(incomingProblem({ ...given, ...part } as Incoming)).toBeTypeOf("string");
});
test("what a person did always stands", () => {
  const order = typed("Ada");
  const known = {
    last: undefined,
    connected: 0,
    order: { now: typed("Obi"), cancelled: false, ours: false },
  };
  for (const state of ["open", "closed"] as const)
    expect(decideArrival({ changed: 2, placed: 1, state }, order, known)).toBe("apart");
});

const change = (how: (one: Incoming) => Partial<Incoming>): Partial<Connector> => ({
  translate: (raw, saved, arrived) => {
    const read = shop.translate(raw, saved, arrived);
    return { ...read, orders: (read.orders ?? []).map((one) => ({ ...one, ...how(one) })) };
  },
});
test.each<[string, string, Partial<Connector>]>([
  ["forgets that it was cancelled", "misreads the order", change(() => ({ state: "open" }))],
  ["a total that is not the shop's", "misreads the order", change(() => ({ total: "1" }))],
  [
    "counts a shop's word as money",
    "impossible report",
    {
      translate: (...all) => ({ ...shop.translate(...all), reports: [{} as never] }),
    },
  ],
  ["does not say that it brings orders", "doesn't say so", { brings: undefined as never }],
  ["accepts every signature", "edited", { verify: () => true }],
])("a shop connection with this fault is caught: %s", async (_, expected, broken) => {
  expect((await faults({ ...shop, ...broken }, samples)).join("\n")).toContain(expected);
});
