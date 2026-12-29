import type { Pool } from "pg";
import { wipeKeys } from "./keys.ts";
import { inTransaction, record } from "./people.ts";

export type ConnectionRow = {
  id: string;
  connector: string;
  label: string;
  trusted: boolean;
  disabled_at: Date | null;
  has_address: boolean;
  has_format: boolean;
  /** The names of the keys it holds, never the keys. */
  keys: string[];
  needs_format: boolean;
  messages: number;
  last_at: Date | null;
  problems: number;
  /** Approved orders go out to it. */
  takes_orders: boolean;
  last_out: Date | null;
};

const LIST = `
  SELECT c.id, c.connector, c.label, c.trusted, c.disabled_at, c.needs_format, c.takes_orders,
    (SELECT max(done_at) FROM order_out o WHERE o.connection_id = c.id AND o.state = 'there') AS last_out,
    EXISTS (SELECT 1 FROM address a WHERE a.connection_id = c.id AND a.replaced_at IS NULL) AS has_address,
    EXISTS (SELECT 1 FROM format f WHERE f.connection_id = c.id) AS has_format,
    ARRAY(SELECT k.name FROM connection_key k WHERE k.connection_id = c.id AND k.removed_at IS NULL) AS keys,
    n.messages, n.last_at, n.problems
  FROM connection c CROSS JOIN LATERAL (
    SELECT count(*)::int AS messages, max(received_at) AS last_at,
      count(*) FILTER (WHERE jsonb_array_length(r.problems) > 0)::int AS problems
    FROM notice m LEFT JOIN LATERAL (
      SELECT problems FROM notice_read WHERE notice_id = m.id ORDER BY id DESC LIMIT 1) r ON true
    WHERE m.connection_id = c.id) n`;

export const listConnections = async (pool: Pool) =>
  (await pool.query<ConnectionRow>(`${LIST} ORDER BY c.disabled_at IS NOT NULL, c.label, c.id`))
    .rows;

export const anyConnection = async (pool: Pool): Promise<boolean> =>
  Boolean(
    (await pool.query("SELECT 1 FROM connection WHERE disabled_at IS NULL LIMIT 1")).rowCount,
  );

export const openConnection = async (pool: Pool, id: string) =>
  (await pool.query<ConnectionRow>(`${LIST} WHERE c.id = $1`, [id])).rows[0];

export const addConnection = (
  pool: Pool,
  given: {
    connector: string;
    label: string;
    needsFormat: boolean;
    needsApproval?: boolean;
    takesOrders?: boolean;
    codeHash?: Buffer;
  },
  actor: string,
) =>
  inTransaction(pool, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      "INSERT INTO connection (connector, label, needs_format, needs_approval, takes_orders) VALUES ($1, $2, $3, $4, $5) RETURNING id",
      [
        ...[given.connector, given.label, given.needsFormat],
        ...[given.needsApproval ?? false, given.takesOrders ?? false],
      ],
    );
    const id = rows[0]?.id as string;
    if (given.codeHash)
      await client.query(
        "INSERT INTO address (connection_id, code_hash, made_by) VALUES ($1, $2, $3)",
        [id, given.codeHash, actor],
      );
    await record(client, actor, "connection.added", id);
    return id;
  });

/** The old address stops the moment this is done. */
export const replaceAddress = (pool: Pool, id: string, codeHash: Buffer, actor: string) =>
  inTransaction(pool, async (client) => {
    // Holding the connection keeps two people from replacing it at once.
    const { rowCount } = await client.query(
      "SELECT 1 FROM connection WHERE id = $1 AND disabled_at IS NULL FOR UPDATE",
      [id],
    );
    if (!rowCount) return false;
    await client.query(
      "UPDATE address SET replaced_at = now() WHERE connection_id = $1 AND replaced_at IS NULL",
      [id],
    );
    await client.query(
      "INSERT INTO address (connection_id, code_hash, made_by) VALUES ($1, $2, $3)",
      [id, codeHash, actor],
    );
    await record(client, actor, "connection.address_replaced", id);
    return true;
  });

/** Turning one off stops new messages and wipes its keys. What it already told us stays. */
export const turnOffConnection = (pool: Pool, id: string, actor: string) =>
  inTransaction(pool, async (client) => {
    const { rowCount } = await client.query(
      "UPDATE connection SET disabled_at = now() WHERE id = $1 AND disabled_at IS NULL",
      [id],
    );
    if (rowCount) {
      await wipeKeys(client, id);
      await record(client, actor, "connection.turned_off", id);
    }
    return Boolean(rowCount);
  });

/** Counts for messages from now on. What arrived before keeps the trust it had. */
export const setTrusted = (pool: Pool, id: string, trusted: boolean, actor: string) =>
  inTransaction(pool, async (client) => {
    const { rowCount } = await client.query(
      "UPDATE connection SET trusted = $2 WHERE id = $1 AND trusted <> $2",
      [id, trusted],
    );
    if (rowCount)
      await record(client, actor, trusted ? "connection.trusted" : "connection.not_trusted", id);
    return Boolean(rowCount);
  });

/** The newest message to choose fields from. With `fits`, the newest that does, if one does. */
export const sampleOf = async (pool: Pool, id: string, fits?: (body: Buffer) => boolean) => {
  const { rows } = await pool.query<{ id: string; body: Buffer; waiting: number }>(
    `SELECT id, body, (SELECT count(*)::int FROM notice n WHERE n.connection_id = $1 AND NOT EXISTS
         (SELECT 1 FROM notice_read r WHERE r.notice_id = n.id)) AS waiting
       FROM notice WHERE connection_id = $1 AND erased_at IS NULL ORDER BY received_at DESC, id DESC LIMIT $2`,
    [id, fits ? 50 : 1],
  );
  return (fits && rows.find(({ body }) => fits(body))) ?? rows[0];
};

export const noticeOf = async (pool: Pool, connection: string, notice: string) =>
  (
    await pool.query<{ body: Buffer }>(
      "SELECT body FROM notice WHERE id = $2 AND connection_id = $1 AND erased_at IS NULL",
      [connection, notice],
    )
  ).rows[0]?.body;

/**
 * Saves what the fields mean. With `testsUpTo`, what waited up to that message is set aside, so one
 * sent to try the connection never becomes money. Anything newer was not on the page, so it stays.
 */
export const saveFormat = (
  pool: Pool,
  id: string,
  format: object,
  testsUpTo: string | undefined,
  actor: string,
) =>
  inTransaction(pool, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      "INSERT INTO format (connection_id, body, made_by) VALUES ($1, $2, $3) RETURNING id",
      [id, JSON.stringify(format), actor],
    );
    if (testsUpTo)
      await client.query(
        `INSERT INTO notice_read (notice_id, format_id, reports, only_a_test)
         SELECT n.id, $2, 0, true FROM notice n
         JOIN notice shown ON shown.id = $3 AND shown.connection_id = $1
         WHERE n.connection_id = $1 AND (n.received_at, n.id) <= (shown.received_at, shown.id)
           AND NOT EXISTS (SELECT 1 FROM notice_read r WHERE r.notice_id = n.id)`,
        [id, rows[0]?.id, testsUpTo],
      );
    await record(client, actor, "connection.format_saved", id);
  });

export const recentProblems = async (pool: Pool, id: string) =>
  (
    await pool.query<{ received_at: Date; problems: { line?: number; why: string }[] }>(
      `SELECT n.received_at, r.problems FROM notice n JOIN LATERAL (
         SELECT problems FROM notice_read WHERE notice_id = n.id ORDER BY id DESC LIMIT 1) r ON true
       WHERE n.connection_id = $1 AND jsonb_array_length(r.problems) > 0
       ORDER BY n.received_at DESC LIMIT 10`,
      [id],
    )
  ).rows;

/** The last payment it told us about, for the owner to compare with what the customer paid. */
export const newestReport = async (pool: Pool, id: string) =>
  (
    await pool.query<{ amount_minor: string; currency: string; at: Date; until: Date | null }>(
      `SELECT amount_minor, currency, occurred_at AS at, occurred_until AS until FROM evidence
       WHERE connection_id = $1 AND kind = 'payment' ORDER BY id DESC LIMIT 1`,
      [id],
    )
  ).rows[0];
