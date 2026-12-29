import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { PgBoss } from "pg-boss";
import { QUEUES } from "../worker/queues.ts";

export const MIGRATIONS = fileURLToPath(new URL("../../migrations/", import.meta.url));
export const APP_ROLE = "rp_app";
const LOCK = 7_265_616; // any fixed number: two copies must not migrate at once

type Migration = { name: string; sql: string; fingerprint: string };

export async function readMigrations(folder = MIGRATIONS): Promise<Migration[]> {
  const names = (await readdir(folder)).filter((name) => name.endsWith(".sql")).sort();
  return Promise.all(
    names.map(async (name, index) => {
      if (!name.startsWith(`${String(index + 1).padStart(4, "0")}_`))
        throw new Error(`${name}: migration numbers must run 0001, 0002 and so on, without gaps`);
      const sql = await readFile(`${folder}/${name}`, "utf8");
      return { name, sql, fingerprint: createHash("sha256").update(sql).digest("hex") };
    }),
  );
}

/**
 * An update was undone: everything this version knows is there, unchanged, and then something newer.
 * Database changes always work with the version before them, so that one may start.
 */
export class NewerDatabase extends Error {}

/** Bring a database up to date. Safe to repeat. Returns the names of what was applied. */
export async function migrate(ownerUrl: string, appUrl: string, folder = MIGRATIONS) {
  const migrations = await readMigrations(folder);
  const client = new Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [LOCK]);
    await prepareAppRole(client, appUrl);
    await client.query(`CREATE TABLE IF NOT EXISTS migration (
      name text PRIMARY KEY, fingerprint text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    const { rows } = await client.query<{ name: string; fingerprint: string }>(
      "SELECT name, fingerprint FROM migration ORDER BY name",
    );
    const known = new Map(migrations.map((m) => [m.name, m.fingerprint]));
    for (const [i, row] of rows.entries()) {
      if (!known.has(row.name)) {
        const Refusal = i === migrations.length ? NewerDatabase : Error;
        throw new Refusal(`${row.name} was applied but is missing here`);
      }
      if (known.get(row.name) !== row.fingerprint)
        throw new Error(`${row.name} changed after it was applied. Add a new migration instead`);
    }
    const waiting = migrations.slice(rows.length);
    for (const { name, sql, fingerprint } of waiting) {
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO migration (name, fingerprint) VALUES ($1, $2)", [
          name,
          fingerprint,
        ]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }
    await prepareQueues(ownerUrl, client);
    return waiting.map((m) => m.name);
  } finally {
    await client.end(); // also releases the lock
  }
}

/** Hosts hand out one all-powerful login. We make a limited one, so the app never runs as the owner. */
async function prepareAppRole(client: Client, appUrl: string) {
  const { username, password } = new URL(appUrl);
  if (username !== APP_ROLE) throw new Error(`DATABASE_URL must sign in as ${APP_ROLE}`);
  if (!password) throw new Error("DATABASE_URL needs a password");
  const secret = client.escapeLiteral(decodeURIComponent(password));
  try {
    await client.query(`CREATE ROLE ${APP_ROLE} LOGIN PASSWORD ${secret}`);
    return;
  } catch (error) {
    // A login belongs to the whole server, so another database's migration may have made it first.
    if (!["42710", "23505"].includes((error as { code?: string }).code ?? "")) throw error;
  }
  // Change the password only when the one we were given no longer works.
  const probe = new Client({ connectionString: appUrl });
  try {
    await probe.connect();
  } catch (error) {
    if ((error as { code?: string }).code !== "28P01") throw error;
    await client.query(`ALTER ROLE ${APP_ROLE} PASSWORD ${secret}`);
  } finally {
    await probe.end().catch(() => {});
  }
}

/** The job library's own tables. Made by the owner, so the app login never needs to create anything. */
async function prepareQueues(ownerUrl: string, client: Client) {
  const boss = new PgBoss({ connectionString: ownerUrl, supervise: false, schedule: false });
  boss.on("error", () => {});
  await boss.start();
  try {
    for (const queue of QUEUES) if (!(await boss.getQueue(queue))) await boss.createQueue(queue);
  } finally {
    await boss.stop({ graceful: false });
  }
  await client.query(`GRANT USAGE ON SCHEMA pgboss TO ${APP_ROLE}`);
  await client.query(
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO ${APP_ROLE}`,
  );
  await client.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pgboss TO ${APP_ROLE}`);
}
