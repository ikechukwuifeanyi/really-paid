import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import type { ListKind } from "../src/core/lists.ts";
import { nameKey, readPhone, showPhone } from "../src/core/words.ts";
import { addImport, keepFile, listImports, listNow, undoImport } from "../src/db/lists.ts";
import { acceptList, previewList } from "../src/importer/lists.ts";
import { guessRoles, openList, readList } from "../src/importer/read.ts";
import { migratedDatabase } from "./database.ts";
import { random } from "./random.ts";
import { ME } from "./shop.ts";

let db: Awaited<ReturnType<typeof migratedDatabase>>;
let owner: Client;
beforeAll(async () => {
  db = await migratedDatabase();
  owner = new Client({ connectionString: db.owner });
  await owner.connect();
});
afterAll(async () => {
  await owner.end();
  await db.drop();
});
beforeEach(() => owner.query("TRUNCATE import_file, list_import, list_line"));

test.each([
  ["Rice, 50 kg", "RICE 50KG", true],
  ["Café au lait", "cafe  au-lait", true],
  ["Nails 1,000", "nails 1000", true],
  ["Oil 1.5 L", "Oil 15 L", false],
  ["Pipe 1 12m", "Pipe 11 2m", false],
  ["Tile 1/2", "Tile 12", false],
  ["Milk 70%", "Milk 70", false],
  ["★", "☆", false],
])("%j and %j: the same name is %s", (a, b, same) => {
  expect(nameKey(a) === nameKey(b)).toBe(same);
});

test.each([
  ["0803 123 4567", "+2348031234567"],
  ["+234 (0)803-123-4567", "+2348031234567"],
  ["2348031234567", "+2348031234567"],
  ["8031234567", "+2348031234567"],
  ["8031234567.0", "+2348031234567"],
  ["+447911123456", "+447911123456"],
  ["2.34803E+12", undefined],
  ["08031234567, 08051234567", undefined],
  ["12345", undefined],
])("the phone number %j", (text, wanted) => {
  expect(readPhone(text)).toBe(wanted);
});
test("a phone number is shown as people write it", () => {
  expect(showPhone("+2348031234567")).toBe("0803 123 4567");
  expect(showPhone("+447911123456")).toBe("+447911123456");
});

const file = (...lines: string[]) => Buffer.from(lines.join("\n"));
function read(kind: ListKind, raw: Buffer, given?: string[]) {
  const opened = openList(kind, raw);
  if ("problem" in opened) throw new Error(opened.problem);
  const got = readList(kind, opened, given ?? guessRoles(kind, opened.header));
  if ("problem" in got) throw new Error(got.problem);
  return got;
}

test.each<[ListKind, string, string[]]>([
  ["customers", "Customer ID,Customer Name,Phone Number,Email Address", ["", "name", "phone", ""]],
  ["customers", "First Name,Last Name,Mobile", ["name", "name", "phone"]],
  [
    "products",
    "SKU,Item Name,Category,Cost Price,Selling Price",
    ["code", "name", "", "", "amount"],
  ],
  ["products", "Product Code,Description,Unit,Unit Price", ["code", "name", "unit", "amount"]],
  ["products", "Product Name,Quantity,Price", ["name", "", "amount"]],
  ["balances", "Customer,Due Date,Invoice Total,Balance Due", ["name", "", "", "amount"]],
  ["balances", "Debtor,Amount", ["name", "amount"]],
])("%s: the columns %s", (kind, header, roles) => {
  expect(guessRoles(kind, header.split(","))).toEqual(roles);
});

test("a title above the headings, no headings, and one column", () => {
  const titled = read("products", file("Example Stores", "", "Item,Price", "Rice,85000"));
  expect(titled.lines).toEqual([{ name: "Rice", amount: 8_500_000n }]);
  const bare = file("Rice,85000", "Beans,60000");
  expect(openList("products", bare)).toMatchObject({ header: ["", ""], start: 0 });
  expect(read("products", bare, ["name", "amount"]).lines).toHaveLength(2);
  expect(read("customers", file("Name", "Ada Obi", "Musa Bello")).lines).toHaveLength(2);
  expect(openList("customers", file("", " "))).toHaveProperty("problem");
});

test("each line that can't be used is left out, and says why", () => {
  const products = read(
    "products",
    file(
      "Name,Code,Price",
      "Rice,R1,85000",
      "rice,R1,85000.00", // says the same
      "Beans,,5.000", // five, or five thousand?
      "Salt,,0", // nobody set a price
      "Oil,1.23E+12,9000",
      ",X,100",
      "Total,,94000",
      "Soap,,-5",
    ),
  );
  expect(products.lines).toEqual([
    { name: "Rice", code: "R1", amount: 8_500_000n },
    { name: "Salt" },
    { name: "Oil", amount: 900_000n },
  ]);
  expect(products.repeats).toBe(1);
  expect(products.problems.map(({ line, kept }) => [line, kept])).toEqual([
    [4, false],
    [6, true],
    [7, false],
    [8, false],
    [9, false],
  ]);
  const balances = read(
    "balances",
    file(
      "Name,Balance",
      "Ada,5000 Dr",
      "Ada,5000",
      "Musa,0",
      "Bola,(500)",
      "Chi,-20",
      "Dan,900 CR",
    ),
  );
  expect(balances.lines).toHaveLength(2); // two unpaid invoices are two debts
  expect(balances.nothing).toBe(1);
  expect(balances.problems).toHaveLength(3);
  expect(read("customers", file("Name,Phone", "Ada,123")).lines).toEqual([{ name: "Ada" }]);
});

test("a missing or repeated column is said", () => {
  const opened = openList("products", file("Name,Price", "Rice,1"));
  if ("problem" in opened) throw new Error();
  expect(readList("products", opened, ["", "amount"])).toEqual({
    problem: "Choose which column holds: Product.",
  });
  expect(readList("products", opened, ["name", "name"])).toHaveProperty("problem");
});

const ROLES: Record<ListKind, string[]> = {
  customers: ["name", "phone"],
  products: ["name", "amount"],
  balances: ["name", "amount"],
};
async function accept(kind: ListKind, raw: Buffer, sure = true, seen?: string | null) {
  const saved = (await keepFile(db.pool, kind, raw, ME)) as string;
  const now = seen === undefined ? (await listNow(db.pool, kind))?.id : (seen ?? undefined);
  const given = { kind, file: saved, roles: ROLES[kind], seen: now, sure };
  return acceptList(db.pool, given, ME);
}
const names = async (kind: ListKind) => (await listNow(db.pool, kind))?.lines.map((l) => l.name);

test("a preview changes nothing, and says what would change", async () => {
  await accept("products", file("Name,Price", "Rice,85000", "Beans,60000", "Salt,500"));
  const next = file("Name,Price", "RICE,90000", "Salt,500", "Oil,9000");
  const preview = await previewList(db.pool, "products", next, ROLES.products);
  if ("problem" in preview) throw new Error(preview.problem);
  expect(preview.added.map((l) => l.name)).toEqual(["Oil"]);
  expect(preview.gone.map((l) => l.name)).toEqual(["Beans"]);
  expect(preview.changed).toMatchObject([{ was: [8_500_000n], is: [9_000_000n] }]);
  expect(preview.warnings).toHaveLength(1);
  expect(await names("products")).toEqual(["Rice", "Beans", "Salt"]);

  expect(await accept("products", next, false)).toBe("not sure");
  expect(await names("products")).toEqual(["Rice", "Beans", "Salt"]);
  expect(await accept("products", next)).toBe("accepted");
  expect(await names("products")).toEqual(["RICE", "Salt", "Oil"]);
});

test("a product with two prices is pointed out", async () => {
  const twice = file("Name,Price", "Rice,1", "rice,2");
  const read = await previewList(db.pool, "products", twice, ROLES.products);
  expect(read).toMatchObject({ warnings: [expect.stringContaining("more than one price")] });
});

test("R10: random imports and undos always leave the list as it was", async () => {
  for (const seed of [1, 2, 3]) {
    await owner.query("TRUNCATE import_file, list_import, list_line");
    const { below } = random(seed);
    const stack: { id: string; lines: unknown }[] = [];
    for (let step = 0; step < 25; step++) {
      const top = stack.at(-1);
      if (top && below(3) === 0) {
        expect(await undoImport(db.pool, "products", top.id, ME)).toBe(true);
        stack.pop();
      } else {
        const rows = Array.from({ length: 1 + below(5) }, () => `P${below(6)},${1 + below(9)}00`);
        expect(await accept("products", file("Name,Price", ...rows))).toBe("accepted");
        const { id, lines } = (await listNow(db.pool, "products")) as {
          id: string;
          lines: unknown;
        };
        stack.push({ id, lines });
      }
      const now = await listNow(db.pool, "products");
      expect(now && { id: now.id, lines: now.lines }, `seed ${seed}, step ${step}`).toEqual(
        stack.at(-1),
      );
    }
  }
});

test("two people at once: one wins, and the other is told", async () => {
  const [a, b] = [file("Name,Price", "Rice,1"), file("Name,Price", "Beans,1")];
  const both = await Promise.all([
    accept("products", a, true, null),
    accept("products", b, true, null),
  ]);
  expect(both.sort()).toEqual(["accepted", "moved"]);
  const id = (await listNow(db.pool, "products"))?.id as string;
  const undone = await Promise.all([1, 2].map(() => undoImport(db.pool, "products", id, ME)));
  expect(undone.sort()).toEqual([false, true]);
  expect(await listNow(db.pool, "products")).toBeUndefined();
  // The same file can be used again after an undo.
  expect(await accept("products", a)).toBe("accepted");
  expect(await listImports(db.pool, "products")).toHaveLength(2);
});

test("lists don't touch each other, and a file of one kind is not another", async () => {
  await accept("customers", file("Name,Phone", "Ada,08031234567"));
  await accept("balances", file("Name,Balance", "Ada,5000"));
  const id = (await listNow(db.pool, "customers"))?.id as string;
  expect(await undoImport(db.pool, "balances", id, ME)).toBe(false);
  expect(await names("customers")).toEqual(["Ada"]);
  const saved = (await keepFile(db.pool, "customers", file("x"), ME)) as string;
  const given = { kind: "products", file: saved, roles: ["name"], seen: undefined, sure: true };
  expect(await acceptList(db.pool, given as Parameters<typeof acceptList>[1], ME)).toBe("gone");
});

test("the database refuses half an import, a later line and a rewrite", async () => {
  const saved = (await keepFile(db.pool, "products", file("x"), ME)) as string;
  const add = (lines: { name: string; amount?: bigint }[]) =>
    addImport(
      db.pool,
      { kind: "products", file: saved, columns: ["name"], lines, seen: undefined },
      ME,
    );
  // One line in the middle is impossible, so none of them is saved.
  await expect(add([{ name: "Rice" }, { name: "Oil", amount: -1n }])).rejects.toThrow();
  expect(await listNow(db.pool, "products")).toBeUndefined();
  await add([{ name: "Rice" }]);
  expect(await add([{ name: "Oil" }])).toBe(false); // it still says that there was no list
  expect(await names("products")).toEqual(["Rice"]);
  const id = (await listNow(db.pool, "products"))?.id;
  const line =
    "INSERT INTO list_line (import_id, kind, place, name) VALUES ($1, 'products', 2, 'X')";
  await expect(db.pool.query(line, [id])).rejects.toThrow("can't be added to later");
  await expect(
    db.pool.query(
      `INSERT INTO list_import (kind, file_id, columns, lines, made_by)
       VALUES ('products', $1, '{name}', 5, 'me')`,
      [saved],
    ),
  ).rejects.toThrow("all its lines");
  for (const sql of [
    "UPDATE list_line SET amount_minor = 1",
    "DELETE FROM list_line",
    "UPDATE list_import SET lines = 2",
    "DELETE FROM import_file",
  ])
    await expect(db.pool.query(sql)).rejects.toMatchObject({ code: "42501" });
});

test("the largest list is read, saved and opened quickly enough", async () => {
  const rows = Array.from({ length: 9_999 }, (_, i) => `Product number ${i},${i + 1}00`);
  const started = performance.now();
  expect(await accept("products", file("Name,Price", ...rows))).toBe("accepted");
  expect((await listNow(db.pool, "products"))?.lines).toHaveLength(9_999);
  expect(performance.now() - started).toBeLessThan(5_000);
});
