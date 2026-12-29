import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { showMoney } from "../src/core/money.ts";
import {
  changes,
  lineAmount,
  type Order,
  readOrder,
  readPrice,
  readQuantity,
  showQuantity,
} from "../src/core/order.ts";
import { addOrder, cancelOrder, changeOrder, listOrders, openOrder } from "../src/db/orders.ts";
import { migratedDatabase } from "./database.ts";

const line = (what: string, quantity: string, price: string) => ({ what, quantity, price });
const RICE = line("Rice, 50 kg", "2", "85,000");
const OIL = line("Oil, 5 litres", "1.5", "12,000.50");
function typed(customer: string, ...lines: ReturnType<typeof line>[]): Order {
  const read = readOrder({ customer, note: "", lines });
  if ("problem" in read) throw new Error(read.problem);
  return read.order;
}

test.each<[string, bigint | undefined]>([
  ["", 1000n],
  ["2", 2000n],
  ["2.5", 2500n],
  ["0.125", 125n],
  ["1,000", 1_000_000n],
  ["1,000,000", 1_000_000_000n],
  ["1,000,001", undefined],
  ["0", undefined],
  ["-1", undefined],
  ["1,00", undefined],
  ["1.2345", undefined],
  ["2 cartons", undefined],
  ["1e3", undefined],
])("the quantity %j", (text, wanted) => {
  expect(readQuantity(text)).toBe(wanted);
  if (wanted) expect(readQuantity(showQuantity(wanted))).toBe(wanted);
});

test.each<[string, bigint | undefined]>([
  ["5,000", 500_000n],
  ["₦5k", 500_000n],
  ["-500", -50_000n],
  ["- ₦500", -50_000n],
  ["0", 0n],
  ["", undefined],
  ["5.000", undefined],
  ["--5", undefined],
  ["$5", undefined],
])("the price %j", (text, wanted) => {
  expect(readPrice(text, "NGN")).toBe(wanted);
});

test("a line is rounded to the nearest kobo, a half away from zero", () => {
  expect(lineAmount(1500n, 1n)).toBe(2n);
  expect(lineAmount(1500n, -1n)).toBe(-2n);
  expect(lineAmount(333n, 100n)).toBe(33n);
});

test("what is wrong is said, with its line", () => {
  const say = (customer: string, ...lines: ReturnType<typeof line>[]) => {
    const read = readOrder({ customer, note: "", lines });
    return "problem" in read ? read.problem : "fine";
  };
  const empty = line("", "", "");
  expect(say("  ", RICE)).toMatch("who the customer is");
  expect(say("Ada", empty)).toMatch("at least one line");
  expect(say("Ada", RICE, empty, line("Oil", "two", "5"))).toMatch("Line 3: the quantity");
  expect(say("Ada", line("Oil", "2", ""))).toMatch("Line 1: the price");
  expect(say("Ada", line("", "2", "5"))).toMatch("Line 1: say what it is");
  expect(say("Ada", line("Gift", "1", "0"))).toMatch("more than zero");
  expect(say("Ada", RICE, line("Discount", "", "-170,000"))).toMatch("more than zero");
  expect(say("Ada", line("Rice", "1,000,000", "10,000,000"))).toMatch("too large");
  expect(say("Ada", ...Array(201).fill(RICE))).toMatch("200 lines");
  expect(typed(" Ada\n Obi ", RICE, empty, OIL, line("Discount", "", "-0.75"))).toMatchObject({
    customer: "Ada Obi",
    total: 18_800_000n,
    lines: [{ amount: 17_000_000n }, { amount: 1_800_075n }, { amount: -75n }],
  });
});

test("the history says what changed, also when a line stands twice", () => {
  const money = (minor: bigint) => showMoney({ minor, currency: "NGN" });
  const say = (a: Order, b: Order) =>
    changes({ ...a, cancelled: false }, { ...b, cancelled: false }, money);
  expect(say(typed("Ada", RICE, RICE), typed("Ada Obi", RICE, OIL))).toEqual([
    "changed the customer from Ada to Ada Obi",
    "took off 2 × Rice, 50 kg at ₦85,000.00",
    "added 1.5 × Oil, 5 litres at ₦12,000.50",
    "changed the total from ₦340,000.00 to ₦188,000.75",
  ]);
  expect(say(typed("Ada", RICE, OIL), typed("Ada", OIL, RICE))).toEqual([
    "changed the order of the lines",
  ]);
});

let db: Awaited<ReturnType<typeof migratedDatabase>>;
let me: string;
beforeAll(async () => {
  db = await migratedDatabase();
  const { rows } = await db.pool.query(
    "INSERT INTO person (name, email, role) VALUES ('Musa Bello', 'musa@example.com', 'staff') RETURNING id",
  );
  me = `person:${rows[0].id}`;
});
afterAll(() => db?.drop());

test("an order is typed, changed, cancelled and opened again, and every version stays", async () => {
  const id = randomUUID();
  expect(await addOrder(db.pool, id, typed("Ada", RICE), me)).toBe(true);
  expect(await changeOrder(db.pool, id, 1, typed("Ada", RICE, OIL), me)).toBe(true);
  expect(await changeOrder(db.pool, id, 2, typed("Ada", RICE, OIL), me)).toBe(true); // no change
  expect(await cancelOrder(db.pool, id, 2, true, me)).toBe(true);
  expect(await changeOrder(db.pool, id, 3, typed("Ada", RICE), me)).toBe(false);
  expect(await cancelOrder(db.pool, id, 3, true, me)).toBe(false);
  expect(await cancelOrder(db.pool, id, 3, false, me)).toBe(true);
  const order = await openOrder(db.pool, id);
  expect(order?.now).toMatchObject({ ...typed("Ada", RICE, OIL), cancelled: false });
  expect(order?.history.map((v) => [v.version, v.cancelled, v.total, v.by])).toEqual([
    [4, false, 18_800_075n, "Musa Bello"],
    [3, true, 18_800_075n, "Musa Bello"],
    [2, false, 18_800_075n, "Musa Bello"],
    [1, false, 17_000_000n, "Musa Bello"],
  ]);
  const { rows } = await db.pool.query(
    "SELECT action FROM event WHERE subject_id = $1 ORDER BY id",
    [id],
  );
  expect(rows.map((r) => r.action)).toEqual([
    "order.added",
    "order.changed",
    "order.cancelled",
    "order.reopened",
  ]);
  expect(await openOrder(db.pool, randomUUID())).toBeUndefined();
});

test("a form sent twice makes one order, and one used again never hides a second order", async () => {
  const id = randomUUID();
  const send = (order: Order) => addOrder(db.pool, id, order, me);
  const both = await Promise.all([send(typed("Bola", RICE)), send(typed("Bola", RICE))]);
  expect(both).toEqual([true, true]);
  expect(await send(typed("Chidi", OIL))).toBe(false);
  await changeOrder(db.pool, id, 1, typed("Bola", OIL), me);
  expect(await send(typed("Bola", RICE))).toBe(true); // a late repeat of the first
  expect((await openOrder(db.pool, id))?.history).toHaveLength(2);
});

test("two people changing the same order can't undo each other unseen", async () => {
  const id = randomUUID();
  await addOrder(db.pool, id, typed("Ada", RICE), me);
  const answers = await Promise.all([
    changeOrder(db.pool, id, 1, typed("Ada", OIL), me),
    changeOrder(db.pool, id, 1, typed("Ada Obi", RICE), me),
    cancelOrder(db.pool, id, 1, true, me),
  ]);
  expect(answers.filter(Boolean)).toHaveLength(1);
  expect((await openOrder(db.pool, id))?.history).toHaveLength(2);
});

test("the list is newest first, and turns its pages without losing one", async () => {
  const mine = await migratedDatabase();
  try {
    for (const name of ["One", "Two", "Three"])
      await addOrder(mine.pool, randomUUID(), typed(name, RICE), "person:test");
    const first = await listOrders(mine.pool, 1, 2);
    expect(first.orders.map((o) => [o.number, o.customer])).toEqual([
      ["3", "Three"],
      ["2", "Two"],
    ]);
    expect(first.total).toBe(3);
    const next = await listOrders(mine.pool, 2, 2);
    expect(next).toMatchObject({ orders: [{ customer: "One" }], total: 3 });
    expect((await listOrders(mine.pool, 3, 2)).orders).toEqual([]);
  } finally {
    await mine.drop();
  }
});

test("orders are found by customer, product and number, and by what is still to do", async () => {
  const mine = await migratedDatabase();
  try {
    const ids = [randomUUID(), randomUUID(), randomUUID()] as [string, string, string];
    await addOrder(mine.pool, ids[0], typed("Ada", RICE), "person:test");
    await addOrder(mine.pool, ids[1], typed("Musa", OIL), "person:test");
    await addOrder(mine.pool, ids[2], typed("Ada", OIL), "person:test");
    await cancelOrder(mine.pool, ids[2], 1, true, "person:test");
    const found = async (filter: Parameters<typeof listOrders>[3]) => {
      const { orders, total } = await listOrders(mine.pool, 1, 25, filter);
      expect(total).toBe(orders.length);
      return orders.map(({ number }) => number);
    };
    expect(await found({})).toEqual(["3", "2", "1"]);
    expect(await found({ find: "ada" })).toEqual(["3", "1"]);
    expect(await found({ find: "oil" })).toEqual(["3", "2"]);
    expect(await found({ find: "2" })).toContain("2");
    expect(await found({ find: "%" })).toEqual([]);
    expect(await found({ find: "'--" })).toEqual([]);
    expect(await found({ show: "cancelled" })).toEqual(["3"]);
    expect(await found({ show: "approve", find: "ada" })).toEqual(["1"]);
    expect(await found({ show: "owed" })).toEqual(["2", "1"]);
    expect(await found({ show: "paid" })).toEqual([]);
  } finally {
    await mine.drop();
  }
});

test("the database itself refuses an order that does not add up, or a change to an old version", async () => {
  const id = randomUUID();
  await addOrder(db.pool, id, typed("Ada", RICE), me);
  const wrong = { ...typed("Ada", RICE), total: 1n };
  await expect(addOrder(db.pool, randomUUID(), wrong, me)).rejects.toThrow("add up to its lines");
  await expect(
    db.pool.query(
      `INSERT INTO order_line (version_id, place, what, quantity_milli, price_minor, amount_minor)
       SELECT id, 2, 'Slipped in later', 1000, 5, 5 FROM order_version WHERE order_id = $1`,
      [id],
    ),
  ).rejects.toThrow("add up to its lines");
  for (const change of [
    "UPDATE order_version SET total_minor = 1",
    "DELETE FROM order_line",
    "DELETE FROM customer_order",
  ])
    await expect(db.pool.query(change)).rejects.toThrow("permission denied");
});
