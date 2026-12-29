import type { Pool } from "pg";
import type { Trust } from "../core/joining.ts";

export type Source = { id: string; connector: string; trusted: boolean };

/** The connection behind a private address. Nothing when it was replaced or turned off. */
export const findByAddress = async (pool: Pool, codeHash: Buffer) =>
  (
    await pool.query<Source>(
      `SELECT c.id, c.connector, c.trusted FROM address a JOIN connection c ON c.id = a.connection_id
       WHERE a.code_hash = $1 AND a.replaced_at IS NULL AND c.disabled_at IS NULL`,
      [codeHash],
    )
  ).rows[0];

export type Limits = { perMinute: number; bytesPerDay: number };

/** Keeps the original once. "full" means this connection has sent too much for now. */
export async function saveNotice(
  pool: Pool,
  connection: string,
  body: Buffer,
  trust: Trust,
  limits: Limits,
): Promise<{ id: string } | "known" | "full"> {
  const { rows } = await pool.query<{ id: string | null; known: boolean }>(
    `WITH before AS (
       SELECT EXISTS (SELECT 1 FROM notice
         WHERE connection_id = $1 AND fingerprint = sha256($2) AND trust = $3) AS known),
     room AS (
       SELECT count(*) FILTER (WHERE received_at > now() - interval '1 minute') < $4
          AND coalesce(sum(octet_length(body)), 0) + octet_length($2) <= $5 AS ok
       FROM notice WHERE connection_id = $1 AND received_at > now() - interval '1 day'
         -- What we looked up ourselves must not use up the room for messages.
         AND (trust = 'confirmed') = ($3 = 'confirmed')),
     saved AS (
       INSERT INTO notice (connection_id, body, trust)
       SELECT $1, $2, $3 FROM before, room WHERE room.ok AND NOT before.known
       ON CONFLICT DO NOTHING RETURNING id)
     SELECT (SELECT id FROM saved) AS id,
            known OR (SELECT ok FROM room) AS known FROM before`,
    [connection, body, trust, limits.perMinute, limits.bytesPerDay],
  );
  const [row] = rows;
  if (row?.id) return { id: row.id };
  // Not saved with room to spare: the same message arrived twice at the same moment.
  return row?.known ? "known" : "full";
}

export type Unread = {
  body: Buffer;
  received_at: Date;
  connector: string;
  format_id: string | null;
  format: unknown;
};

export const openNotice = async (pool: Pool, id: string) =>
  (
    await pool.query<Unread>(
      `SELECT u.body, n.received_at, u.connector, u.format_id, u.format
       FROM notice_unread u JOIN notice n ON n.id = u.id WHERE u.id = $1`,
      [id],
    )
  ).rows[0];

/** Saved, but never read: the program stopped in between, or the format has changed since. */
export const unread = async (pool: Pool, after: string | undefined) =>
  (
    await pool.query<{ id: string }>(
      "SELECT id FROM notice_unread WHERE $1::uuid IS NULL OR id > $1 ORDER BY id LIMIT 100",
      [after ?? null],
    )
  ).rows.map(({ id }) => id);
