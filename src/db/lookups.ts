import type { Pool } from "pg";

export type Asked = { asked_at: Date; records: number; problem: string | null };

/** Turned on, with keys, and not asked in the last hour. Whether its keys are enough is checked later. */
export const dueForLookup = async (pool: Pool, connectors: string[]) =>
  (
    await pool.query<{ id: string }>(
      `SELECT c.id FROM connection c WHERE c.disabled_at IS NULL AND c.connector = ANY($1)
         AND EXISTS (SELECT 1 FROM connection_key k WHERE k.connection_id = c.id AND k.removed_at IS NULL)
         AND NOT EXISTS (SELECT 1 FROM lookup l WHERE l.connection_id = c.id
           AND l.asked_at > now() - interval '1 hour')
       ORDER BY c.id`,
      [connectors],
    )
  ).rows.map(({ id }) => id);

/** What to ask, and when asking last worked. */
export const lookupSource = async (pool: Pool, id: string) =>
  (
    await pool.query<{ connector: string; created_at: Date; worked_at: Date | null }>(
      `SELECT connector, created_at, (SELECT max(asked_at) FROM lookup WHERE connection_id = c.id AND problem IS NULL)
         AS worked_at FROM connection c WHERE id = $1 AND disabled_at IS NULL`,
      [id],
    )
  ).rows[0];

export const saveLookup = (
  pool: Pool,
  connection: string,
  {
    asked,
    since,
    records,
    problem,
  }: { asked: Date; since: Date; records: number; problem?: string },
) =>
  pool.query(
    "INSERT INTO lookup (connection_id, asked_at, since, records, problem) VALUES ($1, $2, $3, $4, $5)",
    [connection, asked, since, records, problem ?? null],
  );

export const newestLookup = async (pool: Pool, connection: string) =>
  (
    await pool.query<Asked>(
      `SELECT asked_at, records, problem FROM lookup WHERE connection_id = $1
       ORDER BY asked_at DESC LIMIT 1`,
      [connection],
    )
  ).rows[0];
