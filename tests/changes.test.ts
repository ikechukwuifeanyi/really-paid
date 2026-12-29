import { afterEach, beforeEach, expect, test } from "vitest";
import { onChange } from "../src/db/changes.ts";
import { addConnection } from "../src/db/connections.ts";
import { saveMailbox } from "../src/db/mailboxes.ts";
import { migratedDatabase } from "./database.ts";

let db: Awaited<ReturnType<typeof migratedDatabase>>;
let stop = () => {};
let heard = 0;
const soon = async (count: number) => {
  for (let i = 0; i < 100 && heard < count; i++) await new Promise((r) => setTimeout(r, 50));
  return heard;
};
const quiet = () => new Promise((r) => setTimeout(r, 300));
beforeEach(async () => {
  db = await migratedDatabase();
  heard = 0;
});
afterEach(async () => {
  stop();
  await quiet();
  await db.drop();
});
const listening = async () => {
  for (let i = 0; i < 100; i++) {
    const { rows } = await db.pool.query(
      "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND query = 'LISTEN really_paid_changed' AND state = 'idle'",
    );
    if (rows.length) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("nobody listens");
};
const add = () =>
  addConnection(db.pool, { connector: "mail-orders", label: "Mail", needsFormat: false }, "test");

test("a page hears of a change, also after the database was gone for a moment", async () => {
  stop = onChange(() => heard++, { url: db.app, linger: 0 });
  await listening();
  await add();
  expect(await soon(1)).toBeGreaterThan(0);
  await db.pool.query(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND query = 'LISTEN really_paid_changed'",
  );
  heard = 0;
  // What happened in between was not heard, so it is told to look again in any case.
  expect(await soon(1)).toBeGreaterThan(0);
  await listening();
  await quiet();
  heard = 0;
  await add();
  expect(await soon(1)).toBeGreaterThan(0);
});

test("what changed after a page was drawn and before it listened is told at once", async () => {
  const listen = (drawn: number) => onChange(() => heard++, { drawn, url: db.app, linger: 0 });
  // Nobody listened before, so nobody knows. It is told to look.
  stop = listen(Date.now());
  expect(await soon(1)).toBe(1);
  await add();
  expect(await soon(2)).toBeGreaterThan(1);
  await quiet();
  // The next screen, drawn before that change, and one drawn after it.
  heard = 0;
  listen(Date.now() - 5000)();
  expect(heard).toBe(1);
  listen(Date.now())();
  expect(heard).toBe(1);
});

test("opening a mailbox that holds nothing new disturbs nobody", async () => {
  const id = await add();
  const place = { validity: "7", last: 3 };
  await saveMailbox(db.pool, id, { place });
  stop = onChange(() => heard++, { url: db.app, linger: 0 });
  await listening();
  await saveMailbox(db.pool, id, { place });
  await quiet();
  expect(heard).toBe(0);
  await saveMailbox(db.pool, id, { problem: "key" });
  expect(await soon(1)).toBeGreaterThan(0);
});
