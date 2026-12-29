import { PgBoss } from "pg-boss";
import { afterEach, expect, test, vi } from "vitest";
import { approveOrder, markOf } from "../src/db/approvals.ts";
import { turn } from "../src/db/care.ts";
import { listMatches } from "../src/db/matches.ts";
import { migrate } from "../src/db/migrate.ts";
import { openPool } from "../src/db/pool.ts";
import { receive } from "../src/receiving/receive.ts";
import { SELF_CHECK } from "../src/worker/queues.ts";
import { keepStarting, nudge, startWorker, stopWorker, workerReady } from "../src/worker/worker.ts";
import { emptyDatabase, migratedDatabase } from "./database.ts";
import { connect, desk, message, report, sign } from "./fake.ts";
import { ME, shop } from "./shop.ts";

let drop: (() => Promise<void>) | undefined;
afterEach(async () => {
  await stopWorker().catch(() => {});
  await drop?.();
  drop = undefined;
});

test("a job travels through the database using only the limited login", async () => {
  const db = await migratedDatabase();
  drop = db.drop;
  expect(workerReady()).toBe(false);
  await startWorker(db.app, () => "", desk(db.pool));
  await vi.waitFor(() => expect(workerReady()).toBe(true), { timeout: 15_000 });
});

test("a busy minute is read in seconds, and one message that fails holds up no other", async () => {
  const db = await migratedDatabase();
  drop = db.drop;
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const ours = desk(db.pool, { nudge });
  await startWorker(db.app, () => "", ours);
  const { code } = await connect(db.pool, "fake-signed");
  await nudge("not a number of a message");
  for (let i = 0; i < 150; i++) {
    const body = JSON.stringify({ reports: [report()] }, (_, value) =>
      typeof value === "bigint" ? String(value) : value,
    );
    expect((await receive(ours, code, message(body, { "x-signature": sign(body) }))).status).toBe(
      200,
    );
  }
  const read = async () =>
    (await db.pool.query("SELECT count(*)::int AS many FROM evidence")).rows[0].many;
  await vi.waitFor(async () => expect(await read()).toBe(150), { timeout: 30_000 });
  log.mockRestore();
}, 60_000);

test("the worker matches by itself what names its order, once the owner has said so", async () => {
  const db = await migratedDatabase();
  drop = db.drop;
  const { pay, order } = shop(db.pool);
  const id = await order("Ada Obi", 5_000);
  await approveOrder(db.pool, id, { version: 1, doubts: markOf([]), sure: true }, ME);
  await (await pay(5_000, { words: "TRF order 1" })).confirm();
  await turn(db.pool, "matching", true, ME);
  await startWorker(db.app, () => "", desk(db.pool));
  await vi.waitFor(
    async () => expect((await listMatches(db.pool, { order: id })).live).toHaveLength(1),
    { timeout: 10_000 },
  );
});

test("a new copy becomes ready while the old one still takes jobs", async () => {
  const db = await migratedDatabase();
  const old = new PgBoss({ connectionString: db.app, migrate: false, max: 2 });
  drop = async () => {
    await old.stop({ graceful: false });
    await db.drop();
  };
  old.on("error", () => {});
  await old.start();
  let taken = 0;
  await old.work(SELF_CHECK, { pollingIntervalSeconds: 0.5 }, async () => {
    taken++;
  });
  // The old copy is quicker, so it takes the first job every time.
  await old.send(SELF_CHECK, {});
  await vi.waitFor(() => expect(taken).toBe(1), { timeout: 5_000 });
  await startWorker(db.app, () => "", desk(db.pool));
  await vi.waitFor(() => expect(workerReady()).toBe(true), { timeout: 25_000 });
}, 30_000);

test("without its own job back it is not ready, and it keeps asking", async () => {
  const db = await migratedDatabase();
  drop = db.drop;
  const lost = vi.spyOn(PgBoss.prototype, "fetch").mockResolvedValue([]);
  await startWorker(db.app, () => "", desk(db.pool));
  expect(workerReady()).toBe(false);
  lost.mockRestore();
  await vi.waitFor(() => expect(workerReady()).toBe(true), { timeout: 5_000 });
});

test("a database that was never migrated is refused, not quietly set up", async () => {
  const db = await emptyDatabase();
  drop = db.drop;
  const error = await startWorker(db.app, () => "", {
    pool: openPool(db.app),
    connectors: new Map(),
  }).catch((caught) => caught);
  expect(error).toBeInstanceOf(Error);
  expect(error.code).not.toBe("42501"); // it must not even try to create tables
  expect(workerReady()).toBe(false);
});

/** Starts with a database that nobody has prepared, as after a power cut or a half-done update. */
async function startedTooSoon() {
  const db = await emptyDatabase();
  const pool = openPool(db.app);
  drop = async () => {
    await pool.end();
    await db.drop();
  };
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const starting = keepStarting(db.app, () => "", { pool, connectors: new Map() });
  return { db, log, starting };
}

test("started before its database is ready, it waits, says why once, and then works", async () => {
  const { db, log, starting } = await startedTooSoon();
  await new Promise((done) => setTimeout(done, 2000)); // long enough for a second try
  expect(workerReady()).toBe(false);
  await migrate(db.owner, db.app);
  await starting;
  await vi.waitFor(() => expect(workerReady()).toBe(true), { timeout: 10_000 });
  const lines = log.mock.calls.flat().filter((line) => String(line).includes("worker.waiting"));
  log.mockRestore();
  expect(lines.length).toBeGreaterThan(0);
  expect(new Set(lines).size).toBe(lines.length);
  expect(lines.join()).not.toMatch(/local-only|rp_app/);
});

test("stopping ends the wait", async () => {
  const { log, starting } = await startedTooSoon();
  await stopWorker();
  await starting;
  log.mockRestore();
  expect(workerReady()).toBe(false);
});
