import type { Pool } from "pg";
import { inTransaction, record } from "./people.ts";

/** The copy we already have of this very file, if there is one. */
export const findFile = async (pool: Pool, connection: string, body: Buffer) =>
  (
    await pool.query<{ id: string }>(
      "SELECT id FROM notice WHERE connection_id = $1 AND fingerprint = sha256($2) AND trust = 'confirmed'",
      [connection, body],
    )
  ).rows[0]?.id;

export const openFile = async (pool: Pool, connection: string, notice: string) =>
  (
    await pool.query<
      { body: Buffer; received_at: Date; approved: boolean; format: unknown } & {
        /** Its words were removed with a customer. */
        erased: boolean;
      }
    >(
      `SELECT n.body, n.received_at, n.erased_at IS NOT NULL AS erased,
         EXISTS (SELECT 1 FROM notice_approved a WHERE a.notice_id = n.id) AS approved,
         (SELECT body FROM format f WHERE f.connection_id = $1 ORDER BY f.id DESC LIMIT 1) AS format
       FROM notice n WHERE n.id = $2 AND n.connection_id = $1`,
      [connection, notice],
    )
  ).rows[0];

export const listFiles = async (pool: Pool, connection: string) =>
  (
    await pool.query<{ id: string; received_at: Date; approved: boolean; lines: number | null }>(
      `SELECT n.id, n.received_at, EXISTS (SELECT 1 FROM notice_approved a WHERE a.notice_id = n.id) AS approved,
         (SELECT max(r.reports) FROM notice_read r WHERE r.notice_id = n.id) AS lines
       FROM notice n WHERE n.connection_id = $1 ORDER BY n.received_at DESC LIMIT 20`,
      [connection],
    )
  ).rows;

/** One record can be a payment and, read in another way, a lump sum. They are kept apart. */
export const lineKey = ({ kind, record }: { kind: string; record: string }) => `${kind} ${record}`;
export type Known = { records: Set<string>; spans: { from: number; to: number }[] };

/** Which of these lines we have already, and which days each earlier file covered. */
export async function knownLines(
  pool: Pool,
  connection: string,
  records: string[],
): Promise<Known> {
  const [have, spans] = await Promise.all([
    pool.query<{ kind: string; record: string }>(
      "SELECT kind, record_id AS record FROM evidence WHERE connection_id = $1 AND record_id = ANY($2)",
      [connection, records],
    ),
    pool.query<{ first: Date; last: Date }>(
      `SELECT min(occurred_at) AS first, max(coalesce(occurred_until, occurred_at)) AS last
       FROM evidence WHERE connection_id = $1 GROUP BY notice_id`,
      [connection],
    ),
  ]);
  return {
    records: new Set(have.rows.map(lineKey)),
    spans: spans.rows.map(({ first, last }) => ({ from: first.getTime(), to: last.getTime() })),
  };
}

/** Accepts a file, with the columns it was previewed with. False when it was accepted before. */
export const approveFile = (
  pool: Pool,
  connection: string,
  notice: string,
  format: object,
  actor: string,
) =>
  inTransaction(pool, async (client) => {
    // Holding the connection keeps two people from accepting one file at once.
    const { rowCount: open } = await client.query(
      `SELECT 1 FROM connection WHERE id = $1 AND needs_approval AND disabled_at IS NULL FOR UPDATE`,
      [connection],
    );
    const { rowCount: waits } = await client.query(
      `SELECT 1 FROM notice n WHERE n.id = $2 AND n.connection_id = $1
         AND NOT EXISTS (SELECT 1 FROM notice_approved WHERE notice_id = n.id)`,
      [connection, notice],
    );
    if (!open || !waits) return false;
    await client.query(
      `INSERT INTO format (connection_id, body, made_by) SELECT $1, $2, $3
       WHERE $2::jsonb IS DISTINCT FROM
         (SELECT body FROM format WHERE connection_id = $1 ORDER BY id DESC LIMIT 1)`,
      [connection, JSON.stringify(format), actor],
    );
    await client.query(
      `INSERT INTO notice_approved (notice_id, approved_by, format_id)
       SELECT $2, $3, id FROM format WHERE connection_id = $1 ORDER BY id DESC LIMIT 1`,
      [connection, notice, actor],
    );
    await record(client, actor, "file.approved", notice);
    return true;
  });
