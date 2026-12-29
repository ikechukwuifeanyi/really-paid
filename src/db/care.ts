import type { Pool, PoolClient } from "pg";
import { type Backup, type Backups, FIRST_PLAN, type Plan } from "../core/care.ts";
import { inTransaction, record, WHO } from "./people.ts";

type BackupRow = {
  asked_at: Date;
  by: string | null;
  finished_at: Date | null;
  file: string | null;
  bytes: string | null;
  problem: string | null;
};
const toBackup = (r: BackupRow): Backup => ({
  asked: r.asked_at.getTime(),
  by: r.by,
  finished: r.finished_at?.getTime() ?? null,
  file: r.file,
  bytes: r.bytes === null ? null : BigInt(r.bytes),
  problem: r.problem,
});
export async function listBackups(pool: Pool, most = 10): Promise<Backup[]> {
  const { rows } = await pool.query<BackupRow>(
    `SELECT asked_at, ${WHO("asked_by")} AS by, finished_at, file, bytes, problem
     FROM backup ORDER BY asked_at DESC, id DESC LIMIT $1`,
    [most],
  );
  return rows.map(toBackup);
}

export async function howBackupsAre(pool: Pool): Promise<Backups> {
  const [plan, keeper, good, [newest], first] = await Promise.all([
    pool.query<{ every_night: boolean; keep: number }>(
      "SELECT every_night, keep FROM backup_plan ORDER BY id DESC LIMIT 1",
    ),
    pool.query<{ seen_at: Date; free_bytes: string | null }>("SELECT * FROM backup_keeper"),
    pool.query<BackupRow>(
      `SELECT asked_at, NULL AS by, finished_at, file, bytes, problem FROM backup
       WHERE file IS NOT NULL ORDER BY finished_at DESC LIMIT 1`,
    ),
    listBackups(pool, 1),
    pool.query<{ at: Date }>("SELECT min(applied_at) AS at FROM migration"),
  ]);
  const [chosen, alive, last] = [plan.rows[0], keeper.rows[0], good.rows[0]];
  return {
    plan: chosen ? { everyNight: chosen.every_night, keep: chosen.keep } : FIRST_PLAN,
    keeper: alive
      ? {
          seen: alive.seen_at.getTime(),
          free: alive.free_bytes === null ? null : BigInt(alive.free_bytes),
        }
      : null,
    good: last ? toBackup(last) : null,
    newest: newest ?? null,
    since: first.rows[0]?.at?.getTime() ?? Date.now(),
  };
}

export const planBackups = (pool: Pool, { everyNight, keep }: Plan, actor: string) =>
  inTransaction(pool, async (client) => {
    await client.query("INSERT INTO backup_plan (every_night, keep, made_by) VALUES ($1, $2, $3)", [
      everyNight,
      keep,
      actor,
    ]);
    await record(client, actor, "backup.planned");
  });

/** Asks for one now. False when one is being made already: pressing twice makes one. */
export const askBackup = (pool: Pool, actor: string): Promise<boolean> =>
  inTransaction(pool, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(7265619)");
    const { rowCount } = await client.query(
      "SELECT 1 FROM backup WHERE finished_at IS NULL AND asked_at > now() - interval '1 day'",
    );
    if (rowCount) return false;
    await client.query("INSERT INTO backup (asked_by) VALUES ($1)", [actor]);
    await record(client, actor, "backup.asked");
    return true;
  });

/** Something the owner turns on. The history holds who did, and the newest word counts. */
export async function isOn(client: Pool | PoolClient, name: string): Promise<boolean> {
  const { rows } = await client.query<{ action: string }>(
    `SELECT action FROM event WHERE subject_id IS NULL AND action IN ($1, $2)
     ORDER BY at DESC, id DESC LIMIT 1`,
    [`${name}.on`, `${name}.off`],
  );
  return rows[0]?.action === `${name}.on`;
}
export const turn = (pool: Pool, name: string, on: boolean, actor: string) =>
  record(pool, actor, `${name}.${on ? "on" : "off"}`);

export type ReleaseCheck = { at: number; version: string | null; problem: string | null };
export async function newestCheck(pool: Pool): Promise<ReleaseCheck | undefined> {
  const { rows } = await pool.query<{
    asked_at: Date;
    version: string | null;
    problem: string | null;
  }>("SELECT asked_at, version, problem FROM release_check ORDER BY id DESC LIMIT 1");
  const [r] = rows;
  return r && { at: r.asked_at.getTime(), version: r.version, problem: r.problem };
}
export const saveCheck = (pool: Pool, found: { version: string } | { problem: string }) =>
  pool.query("INSERT INTO release_check (version, problem) VALUES ($1, $2)", [
    "version" in found ? found.version : null,
    "problem" in found ? found.problem : null,
  ]);

/** What the database says of itself. How long the answer took says how well it is. */
export async function aboutDatabase(pool: Pool) {
  const began = performance.now();
  await pool.query("SELECT 1");
  const took = performance.now() - began;
  const { rows } = await pool.query<{
    version: string;
    bytes: string;
    waiting: number;
    changes: number;
    updated: Date;
  }>(
    `SELECT current_setting('server_version') AS version,
       pg_database_size(current_database())::text AS bytes,
       (SELECT count(*)::int FROM (SELECT 1 FROM notice_unread LIMIT 1000) u) AS waiting,
       (SELECT count(*)::int FROM migration) AS changes,
       (SELECT max(applied_at) FROM migration) AS updated`,
  );
  const [r] = rows;
  if (!r) throw new Error("the database said nothing of itself");
  return {
    version: r.version.split(" ")[0] ?? r.version,
    bytes: BigInt(r.bytes),
    waiting: r.waiting,
    changes: r.changes,
    updated: r.updated.getTime(),
    took,
  };
}
