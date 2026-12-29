import { Client } from "pg";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { GET } from "../src/app/readyz/route.ts";
import { database } from "../src/db/pool.ts";
import { startWorker, stopWorker, workerReady } from "../src/worker/worker.ts";
import { migratedDatabase } from "./database.ts";

let db: Awaited<ReturnType<typeof migratedDatabase>>;
beforeAll(async () => {
  db = await migratedDatabase();
  vi.stubEnv("DATABASE_URL", db.app);
});
afterAll(async () => {
  await stopWorker();
  await database().end();
  await db.drop();
});

const ask = async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const answer = await GET();
  const logged = log.mock.calls.flat().join("\n");
  log.mockRestore();
  return { status: answer.status, body: await answer.text(), logged };
};

test("ready only once the worker has proved itself", async () => {
  expect(await ask()).toMatchObject({ status: 503, body: '{"status":"not ready"}' });
  await startWorker(db.app, () => "");
  await vi.waitFor(() => expect(workerReady()).toBe(true), { timeout: 15_000 });
  expect(await ask()).toMatchObject({ status: 200, body: '{"status":"ready"}' });
});

test("a database that stops answering gives a quick no, and no secrets in the log", async () => {
  const blocker = new Client({ connectionString: db.owner });
  await blocker.connect();
  await blocker.query("BEGIN; LOCK TABLE payment IN ACCESS EXCLUSIVE MODE");
  const started = Date.now();
  const { status, logged } = await ask();
  expect(status).toBe(503);
  expect(Date.now() - started).toBeLessThan(7_000);
  expect(logged).not.toContain("local-only");
  await blocker.query("ROLLBACK");
  await blocker.end();
  expect((await ask()).status).toBe(200);
});
