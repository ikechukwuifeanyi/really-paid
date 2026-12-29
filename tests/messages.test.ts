import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { readOrder } from "../src/core/order.ts";
import { listAttention } from "../src/db/attention.ts";
import { keepMessage, messageOf, openMessage, sayMessage } from "../src/db/messages.ts";
import { addOrder, listOrders } from "../src/db/orders.ts";
import { migratedDatabase } from "./database.ts";
import { ME } from "./shop.ts";

let db: Awaited<ReturnType<typeof migratedDatabase>>;
beforeAll(async () => {
  db = await migratedDatabase();
});
afterAll(() => db.drop());

const WORDS = "Abeg send 2 bags rice\n\n  + 1 oil 🙏 <b>today</b>";
async function paste(words: string) {
  const id = randomUUID();
  expect(await keepMessage(db.pool, id, words, ME)).toBe(true);
  return id;
}
function typed(customer: string) {
  const lines = [{ what: "Rice", quantity: "2", price: "85,000" }];
  const read = readOrder({ customer, note: "", lines });
  if ("problem" in read) throw new Error(read.problem);
  return read.order;
}
const waiting = async () =>
  (await listAttention(db.pool)).messages.shown.map(({ id }) => id).sort();

test("R6: a message is kept exactly, and waits until it is an order", async () => {
  const id = await paste(WORDS);
  expect((await openMessage(db.pool, id))?.body).toBe(WORDS);
  expect(await waiting()).toEqual([id]);
  const order = randomUUID();
  expect(await addOrder(db.pool, order, typed("Ada"), ME, id)).toBe(true);
  expect(await waiting()).toEqual([]);
  expect((await messageOf(db.pool, order))?.body).toBe(WORDS);
  expect(await openMessage(db.pool, id)).toMatchObject({ order: { id: order } });
});

test("a message sent twice is kept once, and other words on a used form are not lost silently", async () => {
  const id = await paste("first");
  expect(await keepMessage(db.pool, id, "first", ME)).toBe(true);
  expect(await keepMessage(db.pool, id, "second", ME)).toBe(false);
  expect((await openMessage(db.pool, id))?.body).toBe("first");
  await sayMessage(db.pool, id, false, ME);
});

test("two people make an order of one message: one order exists, and the other is told", async () => {
  const id = await paste("3 cartons indomie");
  const before = (await listOrders(db.pool, 1, 200)).orders.length;
  const [a, b] = [randomUUID(), randomUUID()];
  const both = await Promise.all([
    addOrder(db.pool, a, typed("Ada"), ME, id),
    addOrder(db.pool, b, typed("Ada"), ME, id),
  ]);
  expect(both.sort()).toEqual(["taken", true]);
  expect((await listOrders(db.pool, 1, 200)).orders).toHaveLength(before + 1);
  // The one that won can be sent again without harm.
  const won = (await openMessage(db.pool, id))?.order?.id as string;
  expect(await addOrder(db.pool, won, typed("Ada"), ME, id)).toBe(true);
  expect(await sayMessage(db.pool, id, false, ME)).toBe(false);
});

test("an order that can't be saved leaves its message waiting", async () => {
  const id = await paste("half an order");
  const wrong = { ...typed("Ada"), total: 1n };
  await expect(addOrder(db.pool, randomUUID(), wrong, ME, id)).rejects.toThrow("add up");
  expect(await waiting()).toEqual([id]);
  await sayMessage(db.pool, id, false, ME);
});

test("a message that is not an order leaves the list, is kept, and can come back", async () => {
  const id = await paste("Good morning sir");
  expect(await sayMessage(db.pool, id, false, ME)).toBe(true);
  expect(await waiting()).toEqual([]);
  expect(await openMessage(db.pool, id)).toMatchObject({ aside: true, body: "Good morning sir" });
  await sayMessage(db.pool, id, true, ME);
  expect(await waiting()).toEqual([id]);
  await sayMessage(db.pool, id, false, ME);
  expect(await sayMessage(db.pool, randomUUID(), false, ME)).toBe(false);
});

test("the same words pasted again are pointed out, and nothing else is", async () => {
  const first = await paste("2 rice, same as always");
  const second = await paste("2 rice, same as always");
  const other = await paste("2 rice, same as alway");
  expect((await openMessage(db.pool, second))?.before?.id).toBe(first);
  expect((await openMessage(db.pool, first))?.before).toBeUndefined();
  expect((await openMessage(db.pool, other))?.before).toBeUndefined();
});

test("the database refuses empty words, a second order and a rewrite", async () => {
  await expect(keepMessage(db.pool, randomUUID(), " \n ", ME)).rejects.toMatchObject({
    code: "23514",
  });
  const id = await paste("one order only");
  const [a, b] = [randomUUID(), randomUUID()];
  await addOrder(db.pool, a, typed("Ada"), ME, id);
  await addOrder(db.pool, b, typed("Ada"), ME);
  const link = "INSERT INTO order_source (order_id, message_id) VALUES ($1, $2)";
  await expect(db.pool.query(link, [b, id])).rejects.toMatchObject({ code: "23505" });
  for (const sql of ["UPDATE order_message SET body = 'x'", "DELETE FROM order_source"])
    await expect(db.pool.query(sql)).rejects.toMatchObject({ code: "42501" });
});
