import { afterAll, beforeAll, expect, test, vi } from "vitest";
import moniepoint from "../connectors/moniepoint/connector.ts";
import samples from "../connectors/moniepoint/samples.ts";
import { ARRIVED } from "../src/connections/samples.ts";
import { addConnection, newestReport, openConnection } from "../src/db/connections.ts";
import { openKeys, saveKeys } from "../src/db/keys.ts";
import { CONNECTORS } from "../src/receiving/connectors.ts";
import { codeHash, receive, sweep } from "../src/receiving/receive.ts";
import { migratedDatabase } from "./database.ts";
import { desk, message } from "./fake.ts";

const [sale] = samples.messages;
const example = JSON.parse(sale?.body ?? "");
const read = (change: object, eventType = example.eventType) =>
  moniepoint.translate(
    Buffer.from(JSON.stringify({ ...example, eventType, data: { ...example.data, ...change } })),
    undefined,
    ARRIVED,
  );

test.each([
  ["no payment number", { transactionReference: "" }, "count it twice"],
  ["approved in part", { responseCode: "10" }, "only part"],
  ["completed, with a refused code", { responseCode: "51" }, "do not agree"],
  ["a status we have never seen", { transactionStatus: "SETTLING", responseCode: "00" }, "agree"],
  ["no code", { responseCode: null }, "do not agree"],
  ["an amount in words", { amount: "500050" }, "amount"],
  ["an amount with a fraction", { amount: 5000.5 }, "amount"],
  ["money going out", { amount: -500050 }, "amount"],
  ["no date", { transactionTime: null }, "date"],
])("is explained, and not counted: %s", (_, change, why) => {
  const { reports, problems } = read(change);
  expect(reports).toEqual([]);
  expect(problems[0]?.why).toContain(why);
});

test("a kind of message added later is explained, never counted by guessing", () => {
  const { reports, problems } = read({}, "V2_BUSINESS_MAIN_ACCOUNT_INFLOW");
  expect(reports).toEqual([]);
  expect(problems).toHaveLength(1);
});

test("strange customer details lose no money", () => {
  for (const metaData of ["{", "null", "[]", 7, `{"customerName":{"a":1}}`])
    expect(read({ metaData }).reports[0]).toMatchObject({ amount: 500050n, payer: undefined });
  const long = read({ narration: `a\u0000b\n${"x".repeat(900)}` }).reports[0]?.words;
  expect(long).toMatch(/^a b x+$/);
  expect(long).toHaveLength(300);
});

let db: Awaited<ReturnType<typeof migratedDatabase>>;
beforeAll(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  db = await migratedDatabase();
});
afterAll(() => db.drop());

test("from a pasted key to one payment, however often Moniepoint tries", async () => {
  const master = "a-made-up-master-key-of-enough-length";
  const id = await addConnection(
    db.pool,
    { connector: "moniepoint", label: "Shop", needsFormat: false, codeHash: codeHash("code") },
    "test",
  );
  const secrets = (connection: string) => openKeys(db.pool, () => master, connection);
  const given = desk(db.pool, { connectors: CONNECTORS, secrets });
  const send = async (body: string, headers: Record<string, string>) =>
    (await receive(given, "code", message(body, headers))).status;
  const body = sale?.body ?? "";
  const good = samples.sign?.(body, samples.secrets, ARRIVED) ?? {};

  // Before the key is there, nothing is believed. A refusal makes Moniepoint try again later.
  expect((await openConnection(db.pool, id))?.keys).toEqual([]);
  expect(await send(body, good)).toBe(401);
  await saveKeys(db.pool, master, id, samples.secrets, "test");
  expect((await openConnection(db.pool, id))?.keys).toEqual(["webhookSecret"]);
  expect(await send(body, good)).toBe(200);
  // The signature covers the number and the time too, so neither can be swapped.
  for (const name of ["moniepoint-webhook-id", "moniepoint-webhook-timestamp"])
    expect(await send(body, { ...good, [name]: "1785833755211" })).toBe(401);
  // The same sale again, once word for word and once in a new event.
  const again = body.replace("7a35b4d4", "8b46c5e5");
  expect(await send(body, good)).toBe(200);
  expect(await send(again, samples.sign?.(again, samples.secrets, ARRIVED) ?? {})).toBe(200);
  await sweep(given);

  const { rows } = await db.pool.query("SELECT amount_minor, trust FROM payment_now");
  expect(rows).toEqual([{ amount_minor: "500050", trust: "reported" }]);
  expect(await newestReport(db.pool, id)).toMatchObject({ amount_minor: "500050" });
});
