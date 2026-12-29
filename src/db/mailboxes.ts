import type { Pool } from "pg";

export type MailboxState = {
  validity: string | null;
  last_uid: string;
  asked_at: Date;
  worked_at: Date | null;
  problem: string | null;
};

/**
 * Turned on, with keys, and whose turn it is: every minute while it works. A password that was refused
 * is tried once an hour, because many wrong ones can lock an account.
 */
export const mailboxesDue = async (pool: Pool, connectors: string[]) =>
  (
    await pool.query<{ id: string }>(
      `SELECT c.id FROM connection c LEFT JOIN mailbox m ON m.connection_id = c.id
       WHERE c.disabled_at IS NULL AND c.connector = ANY($1)
         AND EXISTS (SELECT 1 FROM connection_key k WHERE k.connection_id = c.id AND k.removed_at IS NULL)
         AND (m.asked_at IS NULL OR m.asked_at < now() - CASE
           WHEN m.problem IS NULL THEN interval '50 seconds'
           WHEN m.problem IN ('key', 'key_not_opened') THEN interval '1 hour'
           ELSE interval '4 minutes' END)
       ORDER BY c.id`,
      [connectors],
    )
  ).rows.map(({ id }) => id);

export const mailboxSource = async (pool: Pool, id: string) =>
  (
    await pool.query<{ connector: string; created_at: Date } & Partial<MailboxState>>(
      `SELECT c.connector, c.created_at, m.validity, m.last_uid, m.asked_at, m.worked_at, m.problem
       FROM connection c LEFT JOIN mailbox m ON m.connection_id = c.id
       WHERE c.id = $1 AND c.disabled_at IS NULL`,
      [id],
    )
  ).rows[0];

export const mailboxState = async (pool: Pool, id: string) =>
  (await pool.query<MailboxState>("SELECT * FROM mailbox WHERE connection_id = $1", [id])).rows[0];

/** The bookmark moves only over what was kept or left alone for good. */
export const saveMailbox = (
  pool: Pool,
  id: string,
  { place, problem }: { place?: { validity: string; last: number } | undefined; problem?: string },
) =>
  pool.query(
    `INSERT INTO mailbox (connection_id, validity, last_uid, asked_at, worked_at, problem)
     VALUES ($1, $2, coalesce($3, 0), now(), CASE WHEN $4::text IS NULL THEN now() END, $4)
     ON CONFLICT (connection_id) DO UPDATE SET
       validity = coalesce($2, mailbox.validity), last_uid = coalesce($3, mailbox.last_uid),
       asked_at = now(), worked_at = coalesce(excluded.worked_at, mailbox.worked_at), problem = $4`,
    [id, place?.validity ?? null, place?.last ?? null, problem ?? null],
  );

/** Another mailbox has other numbers, so the bookmark is of no use there. */
export const forgetPlace = (pool: Pool, id: string) =>
  pool.query("UPDATE mailbox SET validity = NULL, last_uid = 0 WHERE connection_id = $1", [id]);
