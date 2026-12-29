import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { Client } from "pg";
import { expect, test } from "vitest";
import { checkOrder } from "../src/core/checks.ts";
import { markOf } from "../src/db/approvals.ts";
import { allLists } from "../src/db/lists.ts";
import { openOrder } from "../src/db/orders.ts";
import { migratedDatabase } from "./database.ts";
import { PRESSES, type Press } from "./killed-order.ts";

type Db = Awaited<ReturnType<typeof migratedDatabase>>;
type Given = Record<string, unknown>;

/** Does something for real, before the press that will be killed. */
const press = (db: Db, name: Press, given: Given) =>
  (PRESSES[name] as (pool: Db["pool"], given: Given) => Promise<unknown>)(db.pool, given);
const file = (db: Db) => press(db, "keep a list file", { body: randomUUID() }) as Promise<string>;
const listNow = async (db: Db) =>
  (
    await db.pool.query(
      "SELECT id FROM list_import WHERE undone_at IS NULL ORDER BY number DESC LIMIT 1",
    )
  ).rows[0]?.id as string | undefined;
async function message(db: Db) {
  const id = randomUUID();
  await press(db, "keep a message", { id });
  return id;
}
async function order(db: Db) {
  const id = randomUUID();
  await press(db, "make an order of it", { id, message: await message(db) });
  return id;
}
async function toApprove(db: Db) {
  const id = await order(db);
  const now = (await openOrder(db.pool, id))?.now;
  if (!now) throw new Error("no such order");
  const { doubts } = checkOrder(now, await allLists(db.pool));
  return { id, seen: { version: 1, doubts: markOf(doubts), sure: true } };
}

/** What must be there before each press, made anew each time. */
const BEFORE: Record<Press, (db: Db) => Promise<Given>> = {
  "keep a list file": async () => ({ body: randomUUID() }),
  "use a list": async (db) => ({ file: await file(db), seen: await listNow(db) }),
  "undo a list": async (db) => {
    await press(db, "use a list", { file: await file(db), seen: await listNow(db) });
    return { list: await listNow(db) };
  },
  "keep a message": async () => ({ id: randomUUID() }),
  "make an order of it": async (db) => ({ id: randomUUID(), message: await message(db) }),
  "change an order": async (db) => ({ id: await order(db) }),
  "cancel an order": async (db) => ({ id: await order(db) }),
  "approve an order": toApprove,
  "put orders in a file": async (db) => {
    for (let i = 0; i < 2; i++) await press(db, "approve an order", await toApprove(db));
    return { id: randomUUID() };
  },
};

/** How many rows every table holds, and which list is in use. */
async function saved(db: Db, owner: Client) {
  const { rows } = await owner.query<{ name: string }>(
    "SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY 1",
  );
  const counts = rows.map(({ name }) => `(SELECT count(*)::int FROM "${name}") AS "${name}"`);
  const [all] = (await owner.query<Record<string, number>>(`SELECT ${counts.join()}`)).rows;
  const undone = (await db.pool.query("SELECT 1 FROM list_import WHERE undone_at IS NOT NULL"))
    .rowCount;
  return { ...all, undone: undone ?? 0 } as Record<string, number>;
}
const added = (from: Record<string, number>, to: Record<string, number>) =>
  Object.fromEntries(
    Object.entries(to).flatMap(([name, n]) =>
      n === from[name] ? [] : [[name, n - (from[name] ?? 0)]],
    ),
  );

const killedAt = (db: Db, name: Press, given: Given, step: number) =>
  new Promise<string>((done, fail) => {
    const child = spawn(
      process.execPath,
      [
        join(import.meta.dirname, "killed-order.ts"),
        db.app,
        name,
        JSON.stringify(given),
        `${step}`,
      ],
      { timeout: 15_000, killSignal: "SIGTERM", stdio: ["ignore", "pipe", "inherit"] },
    );
    let said = "";
    child.stdout.on("data", (part) => {
      said += part;
    });
    child.on("close", (_, signal) =>
      signal === "SIGKILL" ? done(said) : fail(new Error(`it ended by ${signal ?? "itself"}`)),
    );
  });

/** What one press saves in full. Written by hand, so a press that saves too little is seen too. */
const IN_FULL: Record<Press, Record<string, number>> = {
  "keep a list file": { import_file: 1 },
  "use a list": { list_import: 1, list_line: 3, event: 1 },
  "undo a list": { undone: 1, event: 1 },
  "keep a message": { order_message: 1, event: 1 },
  "make an order of it": {
    ...{ customer_order: 1, order_version: 1, order_line: 1, order_source: 1, event: 1 },
  },
  "change an order": { order_version: 1, order_line: 1, event: 1 },
  "cancel an order": { order_version: 1, order_line: 1, event: 1 },
  "approve an order": { order_approval: 1, event: 1 },
  "put orders in a file": { order_file: 1, order_sent: 2, event: 1 },
};

for (const name of Object.keys(PRESSES) as Press[])
  test.concurrent(`Q4: killed at every step, then pressed again: ${name}`, async () => {
    const db = await migratedDatabase();
    const owner = new Client({ connectionString: db.owner });
    await owner.connect();
    try {
      const steps: string[] = [];
      while (steps.at(-1) !== "saved") {
        const given = await BEFORE[name](db);
        const before = await saved(db, owner);
        steps.push(await killedAt(db, name, given, steps.length + 1));
        // All of it or none of it, and all of it only when the last step was taken.
        const left = added(before, await saved(db, owner));
        expect(left, `killed before ${steps.at(-1)}`).toEqual(
          steps.at(-1) === "saved" ? IN_FULL[name] : {},
        );
        // The person heard nothing, so they press again.
        const answer = await press(db, name, given);
        if (name === "put orders in a file") expect(answer).toBeTypeOf("number");
        expect(added(before, await saved(db, owner))).toEqual(IN_FULL[name]);
      }
      expect(steps.slice(-2)).toEqual(["COMMIT", "saved"]);
      expect(steps.length).toBeGreaterThan(3);
    } finally {
      await owner.end();
      await db.drop();
    }
  }, 100_000);
