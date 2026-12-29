import { randomBytes } from "node:crypto";
import { inspect } from "node:util";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import type { Connector } from "../src/connections/contract.ts";
import { openPool } from "../src/db/pool.ts";
import { receive, sweep } from "../src/receiving/receive.ts";
import { migratedDatabase } from "./database.ts";
import { connect, desk, FAKES, message, report, write } from "./fake.ts";

// Threat T6: a planted key, name and phone number must never reach a log, whatever goes wrong.
const KEY = `sk_live_${randomBytes(8).toString("hex")}`;
const PHONE = "08030000000";
const NAME = "Planted Name";
const PLANTED = new RegExp([KEY, PHONE, NAME].join("|"));

const lines: string[] = [];
const keep = (...given: unknown[]) => {
  lines.push(given.map((g) => (typeof g === "string" ? g : inspect(g, { depth: 9 }))).join(" "));
};
let db: Awaited<ReturnType<typeof migratedDatabase>>;
beforeAll(async () => {
  db = await migratedDatabase();
  for (const level of ["error", "warn", "log", "info", "debug"] as const)
    vi.spyOn(console, level).mockImplementation(keep);
});
afterEach(() => {
  expect(lines.length).toBeGreaterThan(0); // something was logged, or the test proves nothing
  expect(lines.join("\n")).not.toMatch(PLANTED);
  lines.length = 0;
});
afterAll(() => db.drop());

const fails = () => {
  throw Object.assign(new Error(`${KEY} ${PHONE}`), { detail: `Failing row: ${NAME}` });
};
const planted = write(report({ payer: `${NAME} ${PHONE}` }));

test("a refused message, a broken connection and a lost nudge", async () => {
  const broken: Connector = { ...(FAKES.get("fake-plain") as Connector), translate: fails };
  const { code } = await connect(db.pool, "fake-plain");
  const signed = await connect(db.pool, "fake-signed");
  const given = {
    connectors: new Map([...FAKES, ["fake-plain", broken]]),
    secrets: async () => ({ key: KEY }),
    nudge: async () => fails(),
  };
  const send = (to: string) => receive(desk(db.pool, given), to, message(planted));
  expect((await send(code)).status).toBe(200);
  expect((await send(signed.code)).status).toBe(401);
  await sweep(desk(db.pool, given));
  expect(lines.length).toBeGreaterThanOrEqual(3);
});

test("a database that refuses what was read", async () => {
  const owner = new Client({ connectionString: db.owner });
  await owner.connect();
  await owner.query("ALTER TABLE evidence ADD CONSTRAINT made_up CHECK (payer IS NULL)");
  const { code } = await connect(db.pool, "fake-plain");
  expect((await receive(desk(db.pool), code, message(planted))).status).toBe(200);
  await sweep(desk(db.pool));
  await owner.end();
  expect(lines.join()).toContain("23514"); // it did fail, and only its code was written
});

test("a database that can't be reached, with a password in its address", async () => {
  const gone = openPool(`postgresql://rp_app:${KEY}@127.0.0.1:1/${PHONE}`);
  expect((await receive(desk(gone), "x", message(planted))).status).toBe(503);
  await gone.end();
});

test("an error from the database, printed whole by the framework", async () => {
  const error = await db.pool
    .query("INSERT INTO person (name, email, role) VALUES ($1, $2, NULL)", [NAME, PHONE])
    .catch((caught) => caught);
  expect(error.code).toBe("23502"); // PostgreSQL says "Failing row contains (…)" here
  console.error(error);
});
