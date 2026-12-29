import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { fieldsOf } from "../src/connections/anything.ts";
import {
  checkOrderFormat,
  guessOrder,
  type OrderFormat,
  orderFormatFrom,
  readOrdersWith,
} from "../src/connections/orders.ts";
import { asOrder } from "../src/core/arriving.ts";
import { shopOf } from "../src/db/arrivals.ts";
import { listAttention } from "../src/db/attention.ts";
import { addConnection, sampleOf, saveFormat } from "../src/db/connections.ts";
import { listMessages } from "../src/db/messages.ts";
import { addOrder, listOrders, openOrder } from "../src/db/orders.ts";
import { CONNECTORS } from "../src/receiving/connectors.ts";
import { codeHash, receive, sweep } from "../src/receiving/receive.ts";
import { migratedDatabase } from "./database.ts";
import { desk, message } from "./fake.ts";

const NOW = Date.UTC(2026, 11, 24, 12);
const bytes = (json: unknown) => Buffer.from(JSON.stringify(json));
const cart = {
  id: 5012345678901234,
  created_at: "2026-12-24T10:00:00+01:00",
  updated_at: "2026-12-24T10:05:00+01:00",
  status: "paid",
  customer: { name: "Ada Obi", phone: "0803 000 0000" },
  items: [
    { name: "Rice, 50 kg", quantity: 2, price: "85,000" },
    { name: "Beans", quantity: 1, price: 4000.5 },
  ],
  shipping_fee: 3500,
  discount: 500,
  total: 177000.5,
};
/** As an owner would accept it: everything as it was guessed. */
const accept = (sample: unknown): OrderFormat => {
  const fields = fieldsOf(bytes(sample), true);
  const format = orderFormatFrom(fields, guessOrder(fields));
  if ("problem" in format) throw new Error(format.problem);
  return checkOrderFormat(JSON.parse(JSON.stringify(format))) as OrderFormat;
};
const format = accept(cart);
const read = (json: unknown, by = format) => readOrdersWith(bytes(json), by, NOW);
const total = (json: unknown, by = format) => {
  const [one] = read(json, by).orders;
  const made = one && asOrder(one);
  return made && "order" in made ? made.order.total : made?.problem;
};

test("a shop's order is understood without code, to the kobo", () => {
  const [one] = read(cart).orders;
  expect(one).toMatchObject({
    ...{ record: "5012345678901234", number: "5012345678901234", state: "open" },
    ...{ placed: Date.UTC(2026, 11, 24, 9), changed: Date.UTC(2026, 11, 24, 9, 5) },
    typed: {
      ...{ customer: "Ada Obi", note: "Phone: 0803 000 0000" },
      lines: [
        { what: "Rice, 50 kg", quantity: "2", price: "85,000" },
        { what: "Beans", quantity: "1", price: "4000.5" },
        { what: "Delivery", quantity: "1", price: "3500" },
        { what: "Discount", quantity: "1", price: "-500" },
      ],
    },
  });
  expect(total(cart)).toBe(17700050n);
});

test("only the first product of a list is shown, and every one is read", () => {
  const many = { ...cart, items: Array.from({ length: 90 }, () => cart.items[0]) };
  expect(fieldsOf(bytes(many), true)).toHaveLength(fieldsOf(bytes(cart), true).length);
  expect(read(many).orders[0]?.typed.lines).toHaveLength(92);
});

test("lines that don't come to the total are never made to fit", () => {
  expect(total({ ...cart, total: 170000 })).toMatch(/don't add up/);
  const [broken] = read({ ...cart, items: [{ name: "Rice", quantity: "two", price: 5 }] }).orders;
  expect(broken && asOrder(broken)).toMatchObject({ problem: expect.stringMatching(/quantity/) });
});

test("a form with one product and what it comes to is an order", () => {
  const form = { order_id: "F-1", name: "Musa", product: "Cement", qty: 3, total: "10,000" };
  const by = accept(form);
  // 10,000 does not divide by 3, so it stays one line that says how many.
  expect(read(form, by).orders[0]?.typed.lines).toEqual([
    { what: "3 × Cement", quantity: "1", price: "10000" },
  ]);
  expect(total(form, by)).toBe(1000000n);
  expect(total({ ...form, qty: 4 }, by)).toBe(1000000n);
});

test("a status decides: chosen is open, a cancelled word closes it, and anything else waits", () => {
  const state = (status: string) => read({ ...cart, status }).orders[0]?.state;
  expect([state("PAID"), state("Cancelled"), state("refunded"), state("pending")]).toEqual([
    ...["open", "closed", "closed", "unfinished"],
  ]);
  expect(read({ ...cart, status: undefined }).problems).toHaveLength(1);
});

test.each<[string, object, RegExp]>([
  ["no number", { id: null }, /number is missing/],
  ["no products", { items: [] }, /no products/],
  ["a product without a name", { items: [{ price: 5 }] }, /no name/],
  ["a product without a price", { items: [{ name: "Rice" }] }, /price is missing/],
  ["a date that is not one", { created_at: "soon" }, /date is unclear/],
  ["a charge that is not one", { shipping_fee: "ask" }, /unclear/],
  ["a NUL", { customer: { name: "A\0" } }, /can't be shown/],
])("%s is explained, and never becomes an order", (_, change, why) => {
  const { orders, problems } = read({ ...cart, ...change });
  expect(orders).toEqual([]);
  expect(problems[0]?.why).toMatch(why);
});

test("a choice that can't work is refused, with the reason", () => {
  const fields = fieldsOf(bytes({ ...cart, message: "2 rice" }), true);
  const guessed = guessOrder(fields);
  const but = (role: string, to: string) =>
    orderFormatFrom(
      fields,
      guessed.map((r) => (r === role ? to : r)),
    );
  expect(but("number", "")).toMatchObject({ problem: expect.stringMatching(/order number/) });
  expect(but("what", "")).toMatchObject({ problem: expect.stringMatching(/product/) });
  expect(but("note", "words")).toMatchObject({ problem: expect.stringMatching(/Not both/) });
  expect(but("customer", "phone")).toMatchObject({
    problem: expect.stringMatching(/same meaning/),
  });
  expect(but("customer", "price")).toMatchObject({ problem: expect.stringMatching(/same/) });
  for (const bad of [null, [], {}, { ...format, fields: {} }, { ...format, list: "items" }])
    expect(checkOrderFormat(bad)).toBeUndefined();
});

let db: Awaited<ReturnType<typeof migratedDatabase>>;
beforeAll(async () => {
  db = await migratedDatabase();
});
afterAll(() => db?.drop());

const OWNER = "person:00000000-0000-0000-0000-000000000001";
const real = () => desk(db.pool, { connectors: CONNECTORS });
const start = async () => {
  const code = randomBytes(8).toString("hex");
  const given = { connector: "orders", label: "Order form", needsFormat: true };
  const id = await addConnection(db.pool, { ...given, codeHash: codeHash(code) }, OWNER);
  const say = async (body: unknown) => {
    expect((await receive(real(), code, message(JSON.stringify(body)))).status).toBe(200);
    await sweep(real());
  };
  return { id, say };
};
const today = (minute: number) => ({
  created_at: new Date(Date.now() + 1000).toISOString(),
  updated_at: new Date(Date.now() + minute * 60_000).toISOString(),
});

test("nothing comes in until the owner has said what the fields mean, then one order for each", async () => {
  const { id, say } = await start();
  await say({ ...cart, ...today(0) });
  expect((await listOrders(db.pool)).orders).toEqual([]);
  const shown = (await sampleOf(db.pool, id))?.id;
  await saveFormat(db.pool, id, format, shown, OWNER);
  await sweep(real());
  expect((await listOrders(db.pool)).orders).toEqual([]); // the try-out is never an order

  const dates = today(0);
  await say({ ...cart, ...dates, id: "A-1" });
  await say({ ...cart, ...dates, id: "A-1", again: true });
  const { orders } = await listOrders(db.pool);
  expect(orders).toMatchObject([{ customer: "Ada Obi", total: 17700050n }]);
  expect((await listAttention(db.pool)).arrived.total).toBe(1);
  await say({ ...cart, ...dates, id: "A-1", status: "cancelled" });
  expect((await openOrder(db.pool, orders[0]?.id as string))?.now.cancelled).toBe(true);
});

test("an order in the customer's own words waits for a person, and stays tied to where it came from", async () => {
  const { id, say } = await start();
  const form = {
    id: "W-1",
    name: "Bola Ade",
    phone: "08030000001",
    message: "2 bags of rice\n1 oil",
  };
  await saveFormat(db.pool, id, accept(form), undefined, OWNER);
  await say(form);
  await say({ ...form, again: true }); // the same words, sent twice
  const waiting = (await listMessages(db.pool, 10)).shown;
  expect(waiting).toHaveLength(1);
  expect(waiting[0]).toMatchObject({ by: "Order form", pasted: false });
  expect(waiting[0]?.body).toBe("2 bags of rice\n1 oil\n\nBola Ade\nPhone: 08030000001");

  const order = {
    ...{ customer: "Bola Ade", note: undefined, currency: "NGN", total: 9000000n },
    lines: [{ what: "Rice", quantity: 2000n, price: 4500000n, amount: 9000000n }],
  };
  const made = "00000000-0000-7000-8000-0000000000a1";
  expect(await addOrder(db.pool, made, order, OWNER, waiting[0]?.id)).toBe(true);
  expect(await shopOf(db.pool, made)).toMatchObject({ number: "W-1", differs: undefined });
  // They write again under the same number. The person's order stands, and the new words are shown.
  await say({ ...form, message: "Make it 3 bags" });
  expect((await openOrder(db.pool, made))?.now.total).toBe(9000000n);
  expect((await shopOf(db.pool, made))?.differs).toMatchObject({
    order: undefined,
    words: expect.stringContaining("Make it 3 bags"),
  });
});
