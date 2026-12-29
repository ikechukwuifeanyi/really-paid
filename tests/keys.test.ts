import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { masterKey } from "../src/config.ts";
import { turnOffConnection } from "../src/db/connections.ts";
import { KeyNotOpened, open, openKeys, saveKeys, seal } from "../src/db/keys.ts";
import { receive } from "../src/receiving/receive.ts";
import { migratedDatabase } from "./database.ts";
import { connect, desk, message, report, sign, write } from "./fake.ts";

const MASTER = "a-made-up-master-key-of-enough-length";
const OTHER = "another-made-up-master-key-of-that-length";
const KEY = "made-up-signing-key"; // the one tests/fake.ts signs with

let db: Awaited<ReturnType<typeof migratedDatabase>>;
let owner: Client;
const logged = vi.spyOn(console, "error").mockImplementation(() => {});
beforeAll(async () => {
  db = await migratedDatabase();
  owner = new Client({ connectionString: db.owner });
  await owner.connect();
});
afterAll(async () => {
  await owner.end();
  await db.drop();
});
beforeEach(() => logged.mockClear());

const save = (id: string, keys: Record<string, string>) =>
  saveKeys(db.pool, MASTER, id, keys, "person:test");
const keysOf = (id: string, master = MASTER) => openKeys(db.pool, () => master, id);
const rowsOf = async (id: string) =>
  (await owner.query("SELECT * FROM connection_key WHERE connection_id = $1 ORDER BY id", [id]))
    .rows;

test("a sealed key opens only with the same master key, connection and name", () => {
  const sealed = seal(MASTER, "one", "key", KEY);
  expect(open(MASTER, "one", "key", sealed)).toBe(KEY);
  expect(seal(MASTER, "one", "key", KEY).equals(sealed)).toBe(false);
  for (const [master, connection, name] of [
    [OTHER, "one", "key"],
    [MASTER, "two", "key"],
    [MASTER, "one", "other"],
  ] as const)
    expect(() => open(master, connection, name, sealed)).toThrow(KeyNotOpened);
});

test("a key that was changed or cut anywhere does not open", () => {
  const sealed = seal(MASTER, "one", "key", KEY);
  for (let i = 0; i < sealed.length; i++) {
    const changed = Buffer.from(sealed);
    changed[i] = (changed[i] ?? 0) ^ 1;
    expect(() => open(MASTER, "one", "key", changed)).toThrow(KeyNotOpened);
    expect(() => open(MASTER, "one", "key", sealed.subarray(0, i))).toThrow(KeyNotOpened);
  }
});

test("the whole database holds no key that can be read", async () => {
  const { id } = await connect(db.pool, "fake-signed");
  expect(await save(id, { key: KEY, second: "₦-made-up" })).toBe(true);
  expect(await keysOf(id)).toEqual({ key: KEY, second: "₦-made-up" });
  const { rows } = await owner.query(
    "SELECT query_to_xml('SELECT * FROM ' || t, true, false, '')::text AS all FROM unnest(ARRAY['connection_key', 'connection', 'event']) t",
  );
  const everything = rows.map((r) => r.all).join("\n");
  expect(everything).toContain(id);
  for (const shape of ["utf8", "hex", "base64"] as const)
    expect(everything).not.toContain(Buffer.from(KEY).toString(shape));
});

test("a new key wipes the old one, and turning off wipes them all", async () => {
  const { id } = await connect(db.pool, "fake-signed");
  await save(id, { key: "first", second: "stays" });
  await save(id, { key: KEY });
  expect(await keysOf(id)).toEqual({ key: KEY, second: "stays" });
  expect((await rowsOf(id)).filter((r) => r.sealed === null)).toHaveLength(1);

  await turnOffConnection(db.pool, id, "person:test");
  expect(await keysOf(id)).toEqual({});
  const kept = await rowsOf(id);
  expect(kept).toHaveLength(3);
  expect(kept.every((r) => r.sealed === null && r.removed_at)).toBe(true);
  expect(await save(id, { key: KEY })).toBe(false);
});

test("two people saving at once leave one key", async () => {
  const { id } = await connect(db.pool, "fake-signed");
  await Promise.all(["a", "b", "c", "d"].map((key) => save(id, { key })));
  expect((await rowsOf(id)).filter((r) => r.sealed)).toHaveLength(1);
});

test("an empty or huge key is refused, and nothing changes", async () => {
  const { id } = await connect(db.pool, "fake-signed");
  await save(id, { key: KEY });
  for (const key of ["", "x".repeat(2001)])
    await expect(save(id, { second: "fine", key })).rejects.toThrow("no usable size");
  expect(await keysOf(id)).toEqual({ key: KEY });
});

test("the app login can wipe a key, but not change, swap, revive or delete one", async () => {
  const { id } = await connect(db.pool, "fake-signed");
  await save(id, { old: "gone", key: KEY });
  await save(id, { old: "new" });
  for (const sql of [
    "UPDATE connection_key SET sealed = sealed || '\\x00' WHERE removed_at IS NULL",
    "UPDATE connection_key SET removed_at = now() WHERE removed_at IS NULL",
    "UPDATE connection_key SET removed_at = NULL WHERE removed_at IS NOT NULL",
    "UPDATE connection_key SET name = 'other'",
    "UPDATE connection_key SET made_by = 'nobody'",
    "DELETE FROM connection_key",
  ])
    await expect(db.pool.query(sql), sql).rejects.toThrow();
  expect(await keysOf(id)).toEqual({ old: "new", key: KEY });
});

test("a signed message is checked with the stored key", async () => {
  const { id, code } = await connect(db.pool, "fake-signed");
  const body = write(report());
  const send = async (master = MASTER) =>
    (
      await receive(
        desk(db.pool, { secrets: (c) => openKeys(db.pool, () => master, c) }),
        code,
        message(body, { "x-signature": sign(body) }),
      )
    ).status;
  const saved = async () =>
    (await db.pool.query("SELECT trust FROM notice WHERE connection_id = $1", [id])).rows;

  await save(id, { key: "not-the-right-key" });
  expect(await send()).toBe(401);
  await save(id, { key: KEY });
  // With the wrong master key we can't tell. "Try again" keeps the payment alive at the provider.
  expect(await send(OTHER)).toBe(503);
  expect(await saved()).toEqual([]);
  expect(await send()).toBe(200);
  expect(await saved()).toEqual([{ trust: "reported" }]);
  const lines = logged.mock.calls.flat().join("\n");
  expect(lines).toContain("key_not_opened");
  for (const text of [KEY, MASTER, OTHER, "not-the-right-key"]) expect(lines).not.toContain(text);
});

test("the master key is not needed until a key is stored", async () => {
  const { id } = await connect(db.pool, "fake-plain");
  const missing = () =>
    masterKey({ NODE_ENV: "test" as const, APP_URL: "https://paid.example.com" });
  expect(await openKeys(db.pool, missing, id)).toEqual({});
  await save(id, { key: KEY });
  await expect(openKeys(db.pool, missing, id)).rejects.toThrow("MASTER_KEY is not set");
});

test("a short or example master key is refused", () => {
  const at = { NODE_ENV: "test" as const, APP_URL: "https://paid.example.com" };
  expect(() => masterKey({ ...at, MASTER_KEY: "short" })).toThrow("at least 32");
  expect(() => masterKey({ ...at, MASTER_KEY: `local-only-${"x".repeat(40)}` })).toThrow("example");
  expect(masterKey({ ...at, MASTER_KEY: MASTER })).toBe(MASTER);
});
