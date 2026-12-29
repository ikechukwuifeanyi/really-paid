import { afterAll, beforeAll, expect, test } from "vitest";
import { checkOrder, type Lists } from "../src/core/checks.ts";
import type { ListKind, ListLine } from "../src/core/lists.ts";
import { type Order, readOrder } from "../src/core/order.ts";
import {
  addImport,
  allLists,
  keepFile,
  linesToOffer,
  listNow,
  undoImport,
} from "../src/db/lists.ts";
import { migratedDatabase } from "./database.ts";
import { ME } from "./shop.ts";

const PRODUCTS: ListLine[] = [
  { name: "Rice, 50 kg", unit: "bag", code: "R50", amount: 8_500_000n },
  { name: "Oil", unit: "5 L", amount: 1_200_000n },
  { name: "Oil", unit: "1.5 L", amount: 400_000n },
  { name: "Salt" },
  { name: "Soap", code: "S1", amount: 50_000n },
  { name: "Soap", code: "S2", amount: 50_000n },
];
const LISTS: Lists = {
  products: PRODUCTS,
  customers: [{ name: "Ada Obi" }, { name: "Musa" }, { name: "MUSA", phone: "+2348031234567" }],
  balances: [
    { name: "ada obi", amount: 200_000n },
    { name: "Ada Obi", amount: 300_000n },
  ],
};
function order(customer: string, ...lines: [what: string, price: string][]): Order {
  const typed = lines.map(([what, price]) => ({ what, quantity: "1", price }));
  const read = readOrder({ customer, note: "", lines: typed });
  if ("problem" in read) throw new Error(read.problem);
  return read.order;
}
const kinds = (what: string, price: string, lists = LISTS) =>
  checkOrder(order("Bola", [what, price], ["Soap", "500"]), lists).doubts.map(
    (d) => `${d.line} ${d.kind}`,
  );

test.each([
  ["Rice, 50 kg", "85,000", []],
  ["RICE 50KG", "85,000", []],
  ["rice 50kg bag", "85,000", []],
  ["R50", "85,000", []],
  ["Rice 50 kg", "80,000", ["1 price"]],
  ["Rice 50 kg", "0", ["1 price"]],
  ["Rice 5 kg", "85,000", ["1 unknown"]], // near is not the same
  ["Rice", "85,000", ["1 unknown"]],
  ["Rice 50 kg carton", "85,000", ["1 unknown"]], // another unit
  ["Oil 1.5L", "4,000", []],
  ["Oil 15L", "4,000", ["1 unknown"]],
  ["Oil", "4,000", ["1 several"]], // even though one of them has this price
  ["Salt", "500", ["1 no price"]],
  ["Discount", "-100", ["1 discount"]],
])("R7: %s at %s", (what, price, wanted) => {
  expect(kinds(what, price)).toEqual(wanted);
});

test("without a list of products nothing is called wrong, and that is said", () => {
  expect(kinds("Anything", "5", {})).toEqual([]);
  expect(checkOrder(order("Ada Obi", ["Rice", "1"]), {}).notes).toHaveLength(1);
});

test("what a customer owes is added up, and an unknown or shared name is only noted", () => {
  const check = (name: string) => checkOrder(order(name, ["Soap", "500"]), LISTS);
  expect(check("Ada  Obi")).toMatchObject({ doubts: [{ kind: "owes" }], notes: [] });
  expect(check("Ada Obi").doubts[0]?.text).toContain("₦5,000.00");
  expect(check("Bola")).toMatchObject({
    doubts: [],
    notes: ["Bola is not on your list of customers."],
  });
  expect(check("Musa").notes).toEqual(["2 customers on your list have this name."]);
});

test("the words name both prices, and what it could be", () => {
  const { doubts } = checkOrder(order("Bola", ["R50", "80,000"], ["Oil", "1"]), LISTS);
  expect(doubts.map((d) => d.text)).toEqual([
    "₦80,000.00 is less than your price of ₦85,000.00.",
    "It could be one of these on your list: Oil (5 L) at ₦12,000.00; Oil (1.5 L) at ₦4,000.00.",
  ]);
});

let db: Awaited<ReturnType<typeof migratedDatabase>>;
beforeAll(async () => {
  db = await migratedDatabase();
});
afterAll(() => db.drop());
async function use(kind: ListKind, lines: ListLine[]) {
  const file = (await keepFile(db.pool, kind, Buffer.from(kind), ME)) as string;
  const seen = (await listNow(db.pool, kind))?.id;
  await addImport(db.pool, { kind, file, columns: [], lines, seen }, ME);
}

test("an order is checked against the list in use now, also after an undo", async () => {
  const rice = order("Ada", ["Rice", "900"]);
  const doubts = async () => checkOrder(rice, await allLists(db.pool)).doubts.map((d) => d.kind);
  await use("products", [{ name: "Rice", amount: 90_000n }]);
  expect(await doubts()).toEqual([]);
  await use("products", [{ name: "Rice", amount: 95_000n }]);
  expect(await doubts()).toEqual(["price"]);
  expect(await linesToOffer(db.pool, "products")).toEqual([{ name: "Rice", amount: "95000" }]);
  await undoImport(db.pool, "products", (await listNow(db.pool, "products"))?.id as string, ME);
  expect(await doubts()).toEqual([]);
});

test("three full lists are checked within a second, and are too long to offer", async () => {
  const many = (amount?: bigint) =>
    Array.from({ length: 10_000 }, (_, i) => ({ name: `Name ${i}`, ...(amount && { amount }) }));
  await use("customers", many());
  await use("products", many(100n));
  await use("balances", many(100n));
  const started = performance.now();
  const { doubts } = checkOrder(order("Name 7", ["Name 9", "1"]), await allLists(db.pool));
  expect(performance.now() - started).toBeLessThan(1_000);
  expect(doubts.map((d) => d.kind)).toEqual(["owes"]);
  expect(await linesToOffer(db.pool, "products")).toEqual([]);
});
