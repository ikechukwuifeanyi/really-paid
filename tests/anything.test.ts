import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import {
  anything,
  checkFormat,
  type Format,
  fieldsOf,
  formatFrom,
  guess,
  readWith,
} from "../src/connections/anything.ts";
import { faults, type Samples } from "../src/connections/samples.ts";
import {
  addConnection,
  openConnection,
  recentProblems,
  replaceAddress,
  sampleOf,
  saveFormat,
  setTrusted,
  turnOffConnection,
} from "../src/db/connections.ts";
import { CONNECTORS } from "../src/receiving/connectors.ts";
import { codeHash, receive, sweep } from "../src/receiving/receive.ts";
import { migratedDatabase } from "./database.ts";
import { desk, message } from "./fake.ts";

const bytes = (value: unknown) =>
  new Uint8Array(Buffer.from(typeof value === "string" ? value : JSON.stringify(value)));
/** A made-up shop app, with its fields in its own order and under its own names. */
const shop = (given = {}) => ({
  event: "sale.paid",
  sale: { ref: "SH-1001", total: 5000.5, state: "PAID", closed: "2026-12-01 10:00:00" },
  buyer: { name: "Ada Obi", phone: "08030000000" },
  charge: 25,
  ...given,
});
const choose = (value: unknown, roles: Record<string, string>) => {
  const fields = fieldsOf(bytes(value));
  return formatFrom(
    fields,
    fields.map(({ path }) => roles[path.join(".")] ?? ""),
  );
};
const ROLES = {
  "sale.ref": "number",
  "sale.total": "naira",
  "sale.closed": "when",
  "sale.state": "status",
  "buyer.name": "payer",
  charge: "fee",
};
const format = choose(shop(), ROLES) as Format;

test("it passes the shared tests, like any other connection", async () => {
  const at = Date.parse("2026-12-01T09:00:00Z");
  const means = [
    { record: "SH-1001", kind: "payment", shown: "5,000.50", fee: "25", at, payer: "Ada Obi" },
  ] as const;
  const sale = { ref: "SH-1001", total: 5000.5, state: "OPEN", closed: "2026-12-01 10:00:00" };
  const samples: Samples = {
    secrets: {},
    saved: format,
    neverGives: ["reversal"],
    messages: [
      { what: "a sale", body: JSON.stringify(shop()), means: [...means] },
      { what: "still open", body: JSON.stringify(shop({ sale })), means: [] },
    ],
  };
  expect(await faults(anything, samples)).toEqual([]);
});

test("a long payment number keeps every digit", () => {
  const body = '{"id":12345678901234567891,"amount":5000,"date":"2026-12-01"}';
  const f = choose(body, { id: "number", amount: "naira", date: "when" }) as Format;
  const read = (id: string) => readWith(bytes(body.replace(/\d{20}/, id)), f).reports[0]?.record;
  expect(read("12345678901234567891")).toBe("12345678901234567891");
  expect(read("12345678901234567892")).toBe("12345678901234567892");
});

test("naira and kobo are never mixed up", () => {
  const read = (amount: unknown, unit: "naira" | "kobo") =>
    readWith(bytes(shop({ sale: { ...shop().sale, total: amount } })), {
      ...format,
      unit,
      fee: undefined as never,
    }).reports[0]?.amount;
  expect(read(500050, "kobo")).toBe(500050n);
  expect(read("500050.00", "kobo")).toBe(500050n);
  expect(read(500050.5, "kobo")).toBeUndefined();
  expect(read("5,000.50", "kobo")).toBeUndefined();
  expect(read("5,000.50", "naira")).toBe(500050n);
  expect(read("₦5,000", "naira")).toBe(500000n);
  expect(read("$5,000", "naira")).toBeUndefined();
  expect(read(-5000, "naira")).toBeUndefined();
  expect(read("5.000", "naira")).toBeUndefined();
});

test("many payments in one message are each read, and a bad one is named by its place", () => {
  const list = [shop(), shop({ sale: { ...shop().sale, total: "soon" } }), "x"];
  const { reports, problems } = readWith(bytes(list), format);
  expect(reports).toHaveLength(1);
  expect(problems.map(({ line }) => line)).toEqual([2, 3]);
});

test("a web form is read too", () => {
  const body = "ref=SH-1&amount=5%2C000&date=2026-12-01+10%3A00&name=Ada+Obi";
  const f = choose(body, { ref: "number", amount: "naira", date: "when", name: "payer" }) as Format;
  expect(readWith(bytes(body), f).reports).toMatchObject([
    { record: "SH-1", amount: 500000n, payer: "Ada Obi" },
  ]);
});

test("a choice that can't work is explained", () => {
  const { "sale.closed": _, ...noDate } = ROLES;
  expect(choose(shop(), noDate)).toHaveProperty("problem");
  expect(choose(shop(), { ...ROLES, charge: "kobo" })).toHaveProperty("problem");
  expect(choose(shop(), { ...ROLES, event: "status" })).toHaveProperty("problem");
});

test("field names can't reach into the program", () => {
  for (const path of [["constructor", "name"], ["__proto__", "x"], ["length"]]) {
    const { reports } = readWith(bytes(shop()), { ...format, number: path });
    expect(reports).toEqual([]);
  }
  for (const bad of [
    null,
    "x",
    {},
    { ...format, unit: "dollars" },
    { ...format, number: [] },
    { ...format, fee: "x" },
    { ...format, status: {} },
  ])
    expect(checkFormat(bad)).toBeUndefined();
  expect(checkFormat(JSON.parse(JSON.stringify(format)))).toEqual(format);
});

test("the first guess is sensible, and never gives two fields one meaning", () => {
  const fields = fieldsOf(
    bytes({ id: "T-100", amount: 5000, total: 5000, status: "ok", created_at: "2026-12-01" }),
  );
  expect(guess(fields)).toEqual(["number", "naira", "", "status", "when"]);
  // Written the way most web tools write them.
  const web = { id: "SH-1", amount: 5000, paidAt: "2026-12-01", customer: "Ada", customerId: "77" };
  expect(guess(fieldsOf(bytes(web)))).toEqual(["number", "naira", "when", "payer", ""]);
});

let db: Awaited<ReturnType<typeof migratedDatabase>>;
beforeAll(async () => {
  db = await migratedDatabase();
});
afterAll(() => db.drop());

const OWNER = "person:test";
const start = async () => {
  const code = randomBytes(8).toString("hex");
  const given = { connector: "anything", label: "Shop app", needsFormat: true };
  const id = await addConnection(db.pool, { ...given, codeHash: codeHash(code) }, OWNER);
  return { id, code };
};
const real = () => desk(db.pool, { connectors: CONNECTORS });
const send = async (code: string, body: unknown) =>
  (await receive(real(), code, message(JSON.stringify(body)))).status;
const sale = (ref: string, total: unknown = 5000) =>
  shop({ sale: { ref, total, state: "PAID", closed: "2026-12-01 10:00:00" } });
const evidence = async (id: string) =>
  (
    await db.pool.query(
      "SELECT record_id, trust, amount_minor::int AS amount FROM evidence WHERE connection_id = $1 ORDER BY id",
      [id],
    )
  ).rows.map((r) => [r.record_id, r.trust, r.amount]);

test("a made-up shop app is connected without code", async () => {
  const { id, code } = await start();
  expect(await send(code, sale("TEST"))).toBe(200);
  expect(await sweep(real())).toBe(0); // it waits until someone says what the fields mean
  expect((await openConnection(db.pool, id))?.has_format).toBe(false);

  const sample = await sampleOf(db.pool, id);
  const fields = fieldsOf(sample?.body as Buffer);
  const roles = fields.map(({ path }) => (ROLES as Record<string, string>)[path.join(".")] ?? "");
  await saveFormat(db.pool, id, formatFrom(fields, roles), sample?.id, OWNER);
  await sweep(real());
  expect(await evidence(id)).toEqual([]); // the try-out is never money
  await saveFormat(db.pool, id, formatFrom(fields, roles), undefined, OWNER);
  await sweep(real());
  expect(await evidence(id)).toEqual([]); // not even when the fields are corrected later

  await send(code, sale("SH-1"));
  await sweep(real());
  expect(await evidence(id)).toEqual([["SH-1", "claimed", 500000]]);
  await setTrusted(db.pool, id, true, OWNER);
  await send(code, sale("SH-2"));
  await sweep(real());
  expect((await evidence(id))[1]).toEqual(["SH-2", "reported", 500000]);
});

test("only a test means the messages that were on the page, not one that came since", async () => {
  const { id, code } = await start();
  await send(code, sale("TEST-1"));
  await send(code, sale("TEST-2"));
  const page = await sampleOf(db.pool, id);
  expect(page?.waiting).toBe(2);
  await send(code, sale("SH-1")); // a customer pays while the owner is choosing the fields
  await saveFormat(db.pool, id, format, page?.id, OWNER);
  await sweep(real());
  expect(await evidence(id)).toEqual([["SH-1", "claimed", 500000]]);
});

test("a corrected format reads again what gave nothing, and nothing else", async () => {
  const { id, code } = await start();
  await send(code, sale("SH-1", 5000));
  await send(code, sale("SH-2", 500050.5));
  // By mistake, kobo. The first is read as ₦50, and the second can't be read.
  await saveFormat(db.pool, id, { ...format, unit: "kobo" }, undefined, OWNER);
  await sweep(real());
  expect(await evidence(id)).toEqual([["SH-1", "claimed", 5000]]);
  expect(await recentProblems(db.pool, id)).toHaveLength(1);
  await saveFormat(db.pool, id, format, undefined, OWNER);
  await sweep(real());
  expect(await evidence(id)).toEqual([
    ["SH-1", "claimed", 5000],
    ["SH-2", "claimed", 50005050],
  ]);
  expect(await recentProblems(db.pool, id)).toHaveLength(0);
  expect(await sweep(real())).toBe(0);
});

test("the old address stops at once when it is replaced, and all do when it is turned off", async () => {
  const { id, code } = await start();
  const next = randomBytes(8).toString("hex");
  expect(await replaceAddress(db.pool, id, codeHash(next), OWNER)).toBe(true);
  expect([await send(code, sale("A")), await send(next, sale("A"))]).toEqual([404, 200]);
  expect(await turnOffConnection(db.pool, id, OWNER)).toBe(true);
  expect(await send(next, sale("B"))).toBe(404);
  expect(await replaceAddress(db.pool, id, codeHash("x"), OWNER)).toBe(false);
});

test("two people replacing an address at once leave one that works", async () => {
  const { id } = await start();
  const codes = ["a", "b", "c", "d"].map((c) => `${id}${c}`);
  await Promise.all(codes.map((c) => replaceAddress(db.pool, id, codeHash(c), OWNER)));
  const answers = await Promise.all(codes.map((c, i) => send(c, sale(`T-${i}`))));
  expect(answers.sort()).toEqual([200, 404, 404, 404]);
});
