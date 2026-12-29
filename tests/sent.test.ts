import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { sheetOf } from "../src/app/orders/files/sheet.ts";
import { checkOrder } from "../src/core/checks.ts";
import { readOrder } from "../src/core/order.ts";
import { approveOrder, markOf } from "../src/db/approvals.ts";
import { addOrder, cancelOrder, changeOrder, openOrder } from "../src/db/orders.ts";
import { countWaiting, filesOf, listFiles, listStale, makeFile, openFile } from "../src/db/sent.ts";
import { readWorkbook } from "../src/importer/xlsx.ts";
import { migratedDatabase } from "./database.ts";
import { random } from "./random.ts";
import { ME } from "./shop.ts";

let db: Awaited<ReturnType<typeof migratedDatabase>>;
beforeAll(async () => {
  db = await migratedDatabase();
});
afterAll(() => db.drop());

function typed(customer: string, price: string, quantity = "1", note = "") {
  const read = readOrder({ customer, note, lines: [{ what: "Rice", quantity, price }] });
  if ("problem" in read) throw new Error(read.problem);
  return read.order;
}
async function order(customer = "Ada", price = "85,000") {
  const id = randomUUID();
  await addOrder(db.pool, id, typed(customer, price), ME);
  return id;
}
async function approve(id: string) {
  const now = (await openOrder(db.pool, id))?.now;
  if (!now) throw new Error("no such order");
  const { doubts } = checkOrder(now, {});
  const seen = { version: now.version, doubts: markOf(doubts), sure: true };
  expect(await approveOrder(db.pool, id, seen, ME)).toBe("approved");
}
const make = (id = randomUUID()) => makeFile(db.pool, id, ME);
const empty = async () => {
  while (await make());
};

test("R9: only an approved order goes out, and only once", async () => {
  const [yes, no, gone] = [await order(), await order(), await order()];
  await approve(yes);
  await approve(gone);
  await cancelOrder(db.pool, gone, 1, true, ME);
  expect(await countWaiting(db.pool)).toBe(1);
  const number = await make();
  expect(number).toBe(1);
  expect((await openFile(db.pool, 1)).map((l) => l.customer)).toEqual(["Ada"]);
  expect(await filesOf(db.pool, yes)).toMatchObject([{ version: 1, file: 1 }]);
  expect(await filesOf(db.pool, no)).toEqual([]);
  expect(await make()).toBeUndefined();
});

test("Q5: after a lost reply the same file is found, and one order exists", async () => {
  const id = await order("Lost Reply");
  await approve(id);
  const page = randomUUID();
  const number = await make(page); // the answer never reached the person, who presses again
  const later = await order("Later");
  await approve(later);
  expect(await make(page)).toBe(number);
  expect(await filesOf(db.pool, id)).toHaveLength(1);
  expect(await filesOf(db.pool, later)).toEqual([]);
  // A download that was cut off is asked for again, and is the same to the last byte.
  const twice = await Promise.all([1, 2].map(() => openFile(db.pool, number as number)));
  const [first, second] = twice.map(sheetOf);
  expect(first?.equals(second as Buffer)).toBe(true);
  await empty();
});

test("many people pressing at once put each order in one file", async () => {
  const ids = await Promise.all(Array.from({ length: 12 }, () => order()));
  for (const id of ids) await approve(id);
  const made = await Promise.all(Array.from({ length: 8 }, () => make()));
  expect(made.filter(Boolean)).toHaveLength(1);
  for (const id of ids) expect(await filesOf(db.pool, id)).toHaveLength(1);
  const numbers = (await listFiles(db.pool)).map((f) => f.number);
  expect(numbers).toEqual([...numbers].sort((a, b) => b - a));
});

test("a change goes out again only after a new approval, and says what it replaces", async () => {
  const id = await order("Changed", "1,000");
  await approve(id);
  const first = await make();
  await changeOrder(db.pool, id, 1, typed("Changed", "1,000", "2.5", "=call me"), ME);
  expect(await countWaiting(db.pool)).toBe(0);
  expect(await listStale(db.pool)).toMatchObject([{ id, cancelled: false, file: first }]);
  await approve(id);
  expect(await listStale(db.pool)).toEqual([]);
  const second = (await make()) as number;
  const [, row] = readWorkbook(sheetOf(await openFile(db.pool, second)));
  expect(row?.slice(1, 9)).toEqual([
    ...[`Changed: replaces it in file ${first}`, "Changed", "1", "Rice"],
    ...["2.5", "1000", "2500", "=call me"],
  ]);
  // The earlier file still says what it said.
  expect((await openFile(db.pool, first as number))[0]?.milli).toBe(1000n);
  await cancelOrder(db.pool, id, 2, true, ME);
  expect(await listStale(db.pool)).toMatchObject([{ id, cancelled: true, file: second }]);
});

test("the database itself refuses what was not approved, and a second time", async () => {
  const id = await order();
  const file = randomUUID();
  await db.pool.query("INSERT INTO order_file (id, number, made_by) VALUES ($1, 9999, $2)", [
    file,
    ME,
  ]);
  const send = () =>
    db.pool.query("INSERT INTO order_sent (order_id, version, file_id) VALUES ($1, 1, $2)", [
      id,
      file,
    ]);
  await expect(send()).rejects.toThrow(/foreign key/);
  await approve(id);
  await send();
  await expect(send()).rejects.toThrow(/duplicate key/);
  await expect(db.pool.query("DELETE FROM order_sent")).rejects.toThrow(/permission denied/);
});

test("on random days, everything approved is out once and nothing else is", async () => {
  await empty();
  const { pick, below, chance } = random(6);
  const ids: string[] = [];
  /** What a careful person would remember: each approved version, and if it was still so at a press. */
  const model = new Map<
    string,
    { version: number; cancelled: boolean; approved: Set<number>; sent: number[] }
  >();
  for (let i = 0; i < 250; i++) {
    const id = ids.length && chance(0.8) ? pick(ids) : await order(`Day ${i}`);
    const now = model.get(id) ?? { version: 1, cancelled: false, approved: new Set(), sent: [] };
    if (!model.has(id)) ids.push(id);
    model.set(id, now);
    const what = below(4);
    if (what === 0 && !now.cancelled) {
      await approve(id);
      now.approved.add(now.version);
    } else if (what === 1 && !now.cancelled) {
      await changeOrder(db.pool, id, now.version, typed(`Day ${i}`, String(1000 + i)), ME);
      now.version++;
    } else if (what === 2 && chance(0.4)) {
      now.cancelled = !now.cancelled;
      await cancelOrder(db.pool, id, now.version, now.cancelled, ME);
      now.version++;
    } else if (what === 3) {
      await make();
      for (const one of model.values())
        if (!one.cancelled && one.approved.has(one.version) && !one.sent.includes(one.version))
          one.sent.push(one.version);
    }
  }
  for (const [id, { sent }] of model)
    expect((await filesOf(db.pool, id)).map((f) => f.version).reverse()).toEqual(sent);
});
