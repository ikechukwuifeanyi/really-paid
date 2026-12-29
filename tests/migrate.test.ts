import { execFile } from "node:child_process";
import { cp, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Client } from "pg";
import { afterEach, beforeEach, expect, test } from "vitest";
import { MIGRATIONS, migrate, NewerDatabase } from "../src/db/migrate.ts";
import { emptyDatabase } from "./database.ts";

let db: Awaited<ReturnType<typeof emptyDatabase>>;
let folder: string;

beforeEach(async () => {
  db = await emptyDatabase();
  folder = await mkdtemp(join(tmpdir(), "rp-"));
  await cp(MIGRATIONS, folder, { recursive: true });
});
afterEach(async () => {
  await db?.drop();
  await rm(folder, { recursive: true });
});

/** The path of a migration that would come `ahead` places after the real ones. */
const later = async (ahead: number, name: string) => {
  const next = (await readdir(MIGRATIONS)).length + ahead;
  return join(folder, `${String(next).padStart(4, "0")}_${name}.sql`);
};

const tables = async () => {
  const client = new Client({ connectionString: db.owner });
  await client.connect();
  const { rows } = await client.query(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public'",
  );
  await client.end();
  return rows.map((row) => row.tablename);
};

test("migrating twice changes nothing the second time", async () => {
  expect((await migrate(db.owner, db.app, folder)).length).toBeGreaterThan(0);
  expect(await migrate(db.owner, db.app, folder)).toEqual([]);
});

test("two copies migrating at once do the work once", async () => {
  const runs = await Promise.all([
    migrate(db.owner, db.app, folder),
    migrate(db.owner, db.app, folder),
  ]);
  expect(runs.map((run) => run.length > 0).sort()).toEqual([false, true]);
});

test("a changed, missing or misnumbered migration stops everything", async () => {
  await migrate(db.owner, db.app, folder);
  const gap = await later(2, "gap");
  await writeFile(gap, "SELECT 1");
  await expect(migrate(db.owner, db.app, folder)).rejects.toThrow("without gaps");
  await rm(gap);
  const last = join(folder, (await readdir(folder)).sort().at(-1) as string);
  await writeFile(last, "SELECT 1");
  await expect(migrate(db.owner, db.app, folder)).rejects.toThrow("changed after it was applied");
  await rm(last);
  await expect(migrate(db.owner, db.app, folder)).rejects.toThrow("missing here");
});

test("a migration that fails leaves nothing behind", async () => {
  await writeFile(await later(1, "bad"), "CREATE TABLE half (x int); SELECT 1/0;");
  await expect(migrate(db.owner, db.app, folder)).rejects.toMatchObject({ code: "22012" });
  expect(await tables()).not.toContain("half");
  await rm(await later(1, "bad"));
  expect(await migrate(db.owner, db.app, folder)).toEqual([]);
});

test("a migration that can't be recorded is not applied", async () => {
  await writeFile(
    await later(1, "bad"),
    "CREATE TABLE half (x int); ALTER TABLE migration ADD CHECK (name NOT LIKE '%bad.sql');",
  );
  await expect(migrate(db.owner, db.app, folder)).rejects.toMatchObject({ code: "23514" });
  expect(await tables()).not.toContain("half");
});

test("the app may not sign in as the owner", async () => {
  await expect(migrate(db.owner, db.owner, folder)).rejects.toThrow("rp_app");
});

test("an older version is told apart from a broken one, so that an update can be undone", async () => {
  const newest = await later(1, "newer");
  await writeFile(newest, "CREATE TABLE newer (x int)");
  await migrate(db.owner, db.app, folder);
  await rm(newest);
  await expect(migrate(db.owner, db.app, folder)).rejects.toThrow(NewerDatabase);
  expect(await tables()).toContain("newer"); // left as it is
  // A hole in the middle, or a changed file, is never just "newer".
  const last = join(folder, (await readdir(folder)).sort().at(-1) as string);
  await writeFile(last, "SELECT 1");
  const refused = await migrate(db.owner, db.app, folder).catch((error) => error);
  expect(refused.message).toContain("changed after it was applied");
  expect(refused).not.toBeInstanceOf(NewerDatabase);
});

test("the command that prepares a database lets an older version start, and nothing else", async () => {
  const run = () =>
    promisify(execFile)(process.execPath, ["src/db/cli.ts"], {
      env: { ...process.env, DATABASE_OWNER_URL: db.owner, DATABASE_URL: db.app },
    }).then(
      ({ stdout }) => ({ code: 0, said: stdout }),
      ({ code, stderr }) => ({ code, said: stderr }),
    );
  expect(await run()).toMatchObject({ code: 0, said: expect.stringContaining("applied 0001") });
  const client = new Client({ connectionString: db.owner });
  await client.connect();
  await client.query("INSERT INTO migration (name, fingerprint) VALUES ('9999_newer.sql', 'x')");
  expect(await run()).toMatchObject({ code: 0, said: expect.stringContaining("newer version") });
  await client.query("UPDATE migration SET fingerprint = 'x' WHERE name LIKE '0001%'");
  await client.end();
  expect(await run()).toMatchObject({ code: 1, said: expect.stringContaining("changed after") });
});
