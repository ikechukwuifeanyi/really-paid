import type { Pool, PoolClient } from "pg";
import type { FileKind } from "../core/files.ts";
import type { Some } from "./attention.ts";
import { inTransaction, record, WHO } from "./people.ts";

export type Message = { id: string; body: string; at: Date; by: string | null } & {
  /** Who wrote it, when a chat says so. */
  sender: string | null;
  /** False when it came from a shop by itself. */
  pasted: boolean;
  /** It came as a PDF or a photo. `body` then holds the words found in it, and may be empty. */
  file: SavedFile | null;
};
/** Bare pages have no words that could be taken out without AI. */
export type SavedFile = { kind: FileKind; pages: number; bare: number };
export type OpenedMessage = Message & {
  order: { id: string; number: string } | undefined;
  /** A person said that it is not an order. */
  aside: boolean;
  /** An earlier message with exactly the same words, or the very same file. */
  before: { id: string; at: Date; order: { id: string; number: string } | undefined } | undefined;
};

/** `id` came with the empty form. False when that form was already used for other words. */
export const keepMessage = (pool: Pool, id: string, body: string, actor: string) =>
  inTransaction(pool, async (client) => {
    const { rowCount } = await client.query(
      "INSERT INTO order_message (id, body, saved_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
      [id, body, actor],
    );
    if (rowCount) {
      await record(client, actor, "message.saved", id);
      return true;
    }
    const { rows } = await client.query("SELECT 1 FROM order_message WHERE id = $1 AND body = $2", [
      id,
      body,
    ]);
    return rows.length > 0;
  });

/** In one day, for the whole copy. A backup holds them too. */
const MOST_A_DAY = 200 * 1024 * 1024;

/** Keeps a PDF or a photo as a message. Undefined: too much came today. */
export const keepOrderFile = (
  pool: Pool,
  given: { body: Buffer; words: string } & SavedFile,
  actor: string,
) =>
  inTransaction(pool, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(7265631)");
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO order_message (id, body, file, file_kind, pages, bare_pages, saved_by)
       SELECT uuidv7(), $1, $2, $3, $4, $5, $6 WHERE octet_length($2::bytea) +
         (SELECT coalesce(sum(octet_length(file)), 0) FROM order_message
          WHERE file IS NOT NULL AND saved_at > now() - interval '1 day') <= $7 RETURNING id`,
      [given.words, given.body, given.kind, given.pages, given.bare, actor, MOST_A_DAY],
    );
    const id = rows[0]?.id;
    if (id) await record(client, actor, "message.saved", id);
    return id;
  });

export const orderFile = async (pool: Pool, id: string) =>
  (
    await pool.query<{ body: Buffer; kind: FileKind }>(
      "SELECT file AS body, file_kind AS kind FROM order_message WHERE id = $1 AND file IS NOT NULL",
      [id],
    )
  ).rows[0];

/** The newest word on it counts. */
const ASIDE = (message: string) => `coalesce((SELECT action = 'message.not_order' FROM event
  WHERE subject_id = ${message} AND action IN ('message.not_order', 'message.is_order')
  ORDER BY at DESC, id DESC LIMIT 1), false)`;
/** Who pasted it, or the shop it came from. */
const BY = `${WHO("m.saved_by")} AS by, m.saved_by LIKE 'person:%' AS pasted, CASE WHEN m.file IS NOT NULL
  THEN json_build_object('kind', m.file_kind, 'pages', m.pages, 'bare', m.bare_pages) END AS file`;

type Row = {
  id: string;
  body: string;
  sender: string | null;
  saved_at: Date;
  by: string | null;
  pasted: boolean;
  file: SavedFile | null;
  order_id: string | null;
  number: string | null;
  aside: boolean;
};
const orderOf = (r: { order_id: string | null; number: string | null } | undefined) =>
  r?.order_id && r.number ? { id: r.order_id, number: r.number } : undefined;

export async function openMessage(pool: Pool, id: string): Promise<OpenedMessage | undefined> {
  const { rows } = await pool.query<Row>(
    `SELECT m.id, m.body, m.sender, m.saved_at, ${BY}, s.order_id, o.number, ${ASIDE("m.id")} AS aside
     FROM order_message m LEFT JOIN order_source s ON s.message_id = m.id
     LEFT JOIN customer_order o ON o.id = s.order_id WHERE m.id = $1`,
    [id],
  );
  const [m] = rows;
  if (!m) return undefined;
  const { rows: earlier } = await pool.query<Pick<Row, "id" | "saved_at" | "order_id" | "number">>(
    `SELECT m.id, m.saved_at, s.order_id, o.number
     FROM order_message m LEFT JOIN order_source s ON s.message_id = m.id
     LEFT JOIN customer_order o ON o.id = s.order_id
     WHERE ${
       m.file
         ? "sha256(m.file) = (SELECT sha256(file) FROM order_message WHERE id = $1) AND m.file IS NOT NULL"
         : "md5(m.body) = md5($3) AND m.body = $3 AND m.file IS NULL"
     } AND m.id <> $1 AND m.saved_at <= $2 AND m.erased_at IS NULL
     ORDER BY m.saved_at DESC LIMIT 1`,
    m.file ? [id, m.saved_at] : [id, m.saved_at, m.body],
  );
  const [first] = earlier;
  return {
    ...{
      id,
      body: m.body,
      sender: m.sender,
      at: m.saved_at,
      by: m.by,
      pasted: m.pasted,
      file: m.file,
      aside: m.aside,
      order: orderOf(m),
    },
    before: first && { id: first.id, at: first.saved_at, order: orderOf(first) },
  };
}

/** What the customer wrote, for an order that was made from a message. */
export const messageOf = async (pool: Pool, order: string) =>
  (
    await pool.query<Message>(
      `SELECT m.id, m.body, m.sender, m.saved_at AS at, ${BY}
       FROM order_source s JOIN order_message m ON m.id = s.message_id WHERE s.order_id = $1`,
      [order],
    )
  ).rows[0];

/** Messages that are neither an order nor put aside, oldest first: they have waited longest. */
export async function listMessages(pool: Pool, most: number): Promise<Some<Message>> {
  const { rows } = await pool.query<Message & { total: number }>(
    `SELECT m.id, m.body, m.sender, m.saved_at AS at, ${BY}, count(*) OVER ()::int AS total
     FROM order_message m WHERE NOT EXISTS (SELECT 1 FROM order_source WHERE message_id = m.id)
       AND NOT ${ASIDE("m.id")} ORDER BY m.saved_at, m.id LIMIT $1`,
    [most],
  );
  return {
    shown: rows.map(({ total: _, ...message }) => message),
    total: rows[0]?.total ?? 0,
  };
}

/** One change to a message at a time, so it can't become two orders. */
export const holdMessage = (client: PoolClient, id: string) =>
  client.query("SELECT pg_advisory_xact_lock(7265620, hashtext($1))", [id]);

/** Says that a message is not an order, or that it is after all. False when it became one. */
export const sayMessage = (pool: Pool, id: string, isOrder: boolean, actor: string) =>
  inTransaction(pool, async (client) => {
    await holdMessage(client, id);
    const { rowCount } = await client.query(
      `SELECT 1 FROM order_message m WHERE id = $1
         AND NOT EXISTS (SELECT 1 FROM order_source WHERE message_id = m.id)`,
      [id],
    );
    if (!rowCount) return false;
    await record(client, actor, isOrder ? "message.is_order" : "message.not_order", id);
    return true;
  });
