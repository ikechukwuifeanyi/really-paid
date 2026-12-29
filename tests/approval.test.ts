import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { checkOrder } from "../src/core/checks.ts";
import { readOrder } from "../src/core/order.ts";
import { approveOrder, markOf } from "../src/db/approvals.ts";
import { addImport, allLists, keepFile, listNow } from "../src/db/lists.ts";
import { addOrder, cancelOrder, changeOrder, listOrders, openOrder } from "../src/db/orders.ts";
import { migratedDatabase } from "./database.ts";
import { random } from "./random.ts";
import { ME } from "./shop.ts";

let db: Awaited<ReturnType<typeof migratedDatabase>>;
beforeAll(async () => {
  db = await migratedDatabase();
  await prices(8_500_000n);
});
afterAll(() => db.drop());

function typed(price: string, quantity = "1") {
  const lines = [{ what: "Rice", quantity, price }];
  const read = readOrder({ customer: "Ada", note: "", lines });
  if ("problem" in read) throw new Error(read.problem);
  return read.order;
}
async function prices(amount: bigint) {
  const file = (await keepFile(db.pool, "products", Buffer.from("made up"), ME)) as string;
  const seen = (await listNow(db.pool, "products"))?.id;
  const lines = [{ name: "Rice", amount }];
  await addImport(db.pool, { kind: "products", file, columns: [], lines, seen }, ME);
}
async function order(price: string) {
  const id = randomUUID();
  await addOrder(db.pool, id, typed(price), ME);
  return id;
}
/** What a page would carry if it was opened now. */
async function look(id: string, sure = false) {
  const now = (await openOrder(db.pool, id))?.now;
  if (!now) throw new Error("no such order");
  const { doubts } = checkOrder(now, await allLists(db.pool));
  return { version: now.version, doubts: markOf(doubts), sure };
}
const approve = async (id: string, seen?: Awaited<ReturnType<typeof look>>) =>
  approveOrder(db.pool, id, seen ?? (await look(id)), ME);
const approved = async (id: string) => Boolean((await openOrder(db.pool, id))?.now.approved);
const listed = async (id: string) =>
  (await listOrders(db.pool, 1, 200)).orders.find((o) => o.id === id)?.approval;

test("R8: an edit after approval needs a new approval, and the old one stays in the history", async () => {
  const id = await order("85,000");
  expect(await listed(id)).toBe("none");
  expect(await approve(id)).toBe("approved");
  expect(await approve(id)).toBe("approved"); // sent twice
  expect(await listed(id)).toBe("approved");
  await changeOrder(db.pool, id, 1, typed("85,000", "2"), ME);
  expect(await approved(id)).toBe(false);
  expect(await listed(id)).toBe("changed");
  // Even when it says again exactly what was approved.
  await changeOrder(db.pool, id, 2, typed("85,000"), ME);
  expect(await approved(id)).toBe(false);
  expect(await approve(id)).toBe("approved");
  const history = (await openOrder(db.pool, id))?.history ?? [];
  expect(history.map((v) => Boolean(v.approved))).toEqual([true, false, true]);
});

test("T18: what changed after the page was opened is not approved", async () => {
  const id = await order("85,000");
  const page = await look(id);
  await changeOrder(db.pool, id, 1, typed("8,500"), ME);
  expect(await approve(id, page)).toBe("changed");
  expect(await approved(id)).toBe(false);

  const other = await order("85,000");
  const old = await look(other);
  await prices(9_000_000n);
  expect(await approve(other, old)).toBe("other doubts");
  await prices(8_500_000n);
  expect(await approve(other, old)).toBe("approved");
});

test("doubts must be accepted, and what was accepted is kept", async () => {
  const id = await order("80,000");
  expect(await approve(id)).toBe("not sure");
  expect(await approved(id)).toBe(false);
  expect(await approve(id, await look(id, true))).toBe("approved");
  await prices(1n);
  expect((await openOrder(db.pool, id))?.now.approved?.doubts).toEqual([
    "Line 1: ₦80,000.00 is less than your price of ₦85,000.00.",
  ]);
  await prices(8_500_000n);
});

test("a cancelled order can't be approved, and opening it again needs a new approval", async () => {
  const id = await order("85,000");
  await approve(id);
  await cancelOrder(db.pool, id, 1, true, ME);
  expect(await approve(id)).toBe("changed");
  await cancelOrder(db.pool, id, 2, false, ME);
  expect(await approved(id)).toBe(false);
  expect(await approve(randomUUID(), { version: 1, doubts: "", sure: true })).toBe("changed");
});

test("approving and changing at the same moment never approves the change", async () => {
  for (let i = 0; i < 20; i++) {
    const id = await order("85,000");
    const page = await look(id);
    const [, changed] = await Promise.all([
      approve(id, page),
      changeOrder(db.pool, id, 1, typed("1"), ME),
      approve(id, page),
    ]);
    expect(changed).toBe(true);
    expect(await approved(id)).toBe(false);
  }
});

test("on random days an order is approved only if its last change was an approval", async () => {
  for (const seed of [1, 2, 3]) {
    const { below } = random(seed);
    const id = await order("85,000");
    const model = { version: 1, cancelled: false, approved: false };
    for (let step = 0; step < 40; step++) {
      const what = below(4);
      if (what === 0) {
        const old = below(3) === 0 && model.version > 1;
        const page = await look(id, true);
        const got = await approve(id, old ? { ...page, version: model.version - 1 } : page);
        const may = !old && !model.cancelled;
        expect(got).toBe(may ? "approved" : "changed");
        if (may) model.approved = true;
      } else if (what === 1) {
        await cancelOrder(db.pool, id, model.version, !model.cancelled, ME);
        Object.assign(model, { version: model.version + 1, cancelled: !model.cancelled });
        model.approved = false;
      } else if (!model.cancelled) {
        await changeOrder(db.pool, id, model.version, typed(`${step + 1}`), ME);
        Object.assign(model, { version: model.version + 1, approved: false });
      }
      const now = (await openOrder(db.pool, id))?.now;
      expect([now?.version, Boolean(now?.approved)], `seed ${seed}, step ${step}`).toEqual([
        model.version,
        model.approved,
      ]);
    }
  }
});

test("the database refuses an approval of an old or cancelled version, and a rewrite", async () => {
  const id = await order("85,000");
  await changeOrder(db.pool, id, 1, typed("2"), ME);
  const add = (version: number) =>
    db.pool.query(
      "INSERT INTO order_approval (order_id, version, doubts, approved_by) VALUES ($1, $2, '{}', 'x')",
      [id, version],
    );
  await expect(add(1)).rejects.toThrow("only the newest version");
  await expect(add(3)).rejects.toThrow();
  await cancelOrder(db.pool, id, 2, true, ME);
  await expect(add(3)).rejects.toThrow("only the newest version");
  for (const sql of ["UPDATE order_approval SET version = 2", "DELETE FROM order_approval"])
    await expect(db.pool.query(sql)).rejects.toMatchObject({ code: "42501" });
});
