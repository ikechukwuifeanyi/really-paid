import type { Pool } from "pg";
import { PAGE } from "../core/pages.ts";
import { inTransaction, record } from "./people.ts";

export const MOST_IN_FILE = 1000;
/** Approved as it stands now, and not in a file yet. */
const WAITING = `FROM customer_order o
  JOIN LATERAL (SELECT version, cancelled FROM order_version WHERE order_id = o.id
    ORDER BY version DESC LIMIT 1) v ON NOT v.cancelled
  JOIN order_approval a ON a.order_id = o.id AND a.version = v.version
  WHERE NOT EXISTS (SELECT 1 FROM order_sent s WHERE s.order_id = o.id AND s.version = v.version)`;

/**
 * Puts what waits in one new file, and gives its number. `id` came with the page: if the answer was lost
 * and the page is sent again, the same file is found instead. Nothing: no order was waiting.
 */
export const makeFile = (pool: Pool, id: string, actor: string) =>
  inTransaction(pool, async (client): Promise<number | undefined> => {
    // One file at a time, so no order can be in two.
    await client.query("SELECT pg_advisory_xact_lock(7265623)");
    const made = await client.query<{ number: number }>(
      "SELECT number FROM order_file WHERE id = $1",
      [id],
    );
    if (made.rows[0]) return made.rows[0].number;
    const waiting = await client.query<{ id: string; version: number }>(
      `SELECT o.id, v.version ${WAITING} ORDER BY o.number LIMIT ${MOST_IN_FILE}`,
    );
    if (!waiting.rows.length) return undefined;
    const { rows } = await client.query<{ number: number }>(
      `INSERT INTO order_file (id, number, made_by)
       SELECT $1, coalesce(max(number), 0) + 1, $2 FROM order_file RETURNING number`,
      [id, actor],
    );
    await client.query(
      `INSERT INTO order_sent (order_id, version, file_id)
       SELECT order_id, version, $1 FROM unnest($2::uuid[], $3::int[]) AS w(order_id, version)`,
      [id, waiting.rows.map((w) => w.id), waiting.rows.map((w) => w.version)],
    );
    await record(client, actor, "orders.sent", id);
    return rows[0]?.number;
  });

export const countWaiting = async (pool: Pool) =>
  Number((await pool.query<{ n: string }>(`SELECT count(*) AS n ${WAITING}`)).rows[0]?.n);

export type OrderFile = { number: number; at: Date; by: string | null; orders: number };
export const listFiles = async (pool: Pool, page = 1, most = PAGE) =>
  (
    await pool.query<OrderFile & { total: number }>(
      `SELECT number, made_at AS at, (SELECT count(*)::int FROM order_sent WHERE file_id = f.id) AS orders,
         (SELECT name FROM person WHERE 'person:' || person.id = f.made_by) AS by,
         count(*) OVER ()::int AS total
       FROM order_file f ORDER BY number DESC LIMIT $1 OFFSET $2`,
      [most, (page - 1) * most],
    )
  ).rows;

/** Went out, and is not like that any more: the other place still has the old one. */
export type Stale = {
  id: string;
  number: string;
  customer: string;
  cancelled: boolean;
  file: number;
};
export const listStale = async (pool: Pool, most = 100) =>
  (
    await pool.query<Stale>(
      `SELECT o.id, o.number, v.customer, v.cancelled, s.file
       FROM (SELECT DISTINCT ON (order_id) order_id, version, number AS file
         FROM order_sent JOIN order_file f ON f.id = file_id ORDER BY order_id, version DESC) s
       JOIN customer_order o ON o.id = s.order_id
       JOIN LATERAL (SELECT version, customer, cancelled FROM order_version WHERE order_id = o.id
         ORDER BY version DESC LIMIT 1) v ON v.version > s.version
       WHERE NOT EXISTS (SELECT 1 FROM order_approval WHERE order_id = o.id AND version = v.version)
       ORDER BY o.number DESC LIMIT $1`,
      [most],
    )
  ).rows;

export type SentLine = {
  order: string;
  version: number;
  /** The file that an earlier version went out in. This one takes its place. */
  replaces: number | null;
  approvedAt: Date;
  approvedBy: string | null;
  customer: string;
  note: string | null;
  place: number;
  what: string;
  milli: bigint;
  price: bigint;
  amount: bigint;
};
/** Every line in a file. Versions never change, so it is the same whenever it is opened. */
export async function openFile(pool: Pool, number: number): Promise<SentLine[]> {
  type Row = Omit<SentLine, "milli" | "price" | "amount"> &
    Record<"milli" | "price" | "amount", string>;
  const { rows } = await pool.query<Row>(
    `SELECT o.number AS order, v.version, v.customer, v.note, a.approved_at AS "approvedAt",
       (SELECT name FROM person WHERE 'person:' || person.id = a.approved_by) AS "approvedBy",
       (SELECT max(e.number) FROM order_sent p JOIN order_file e ON e.id = p.file_id
        WHERE p.order_id = v.order_id AND p.version < v.version) AS replaces,
       l.place, l.what, l.quantity_milli AS milli, l.price_minor AS price, l.amount_minor AS amount
     FROM order_file f JOIN order_sent s ON s.file_id = f.id
     JOIN order_version v USING (order_id, version) JOIN order_approval a USING (order_id, version)
     JOIN customer_order o ON o.id = v.order_id JOIN order_line l ON l.version_id = v.id
     WHERE f.number = $1 ORDER BY o.number, l.place`,
    [number],
  );
  return rows.map((r) => ({
    ...r,
    milli: BigInt(r.milli),
    price: BigInt(r.price),
    amount: BigInt(r.amount),
  }));
}

/** The files that an order went out in, newest first. */
export const filesOf = async (pool: Pool, order: string) =>
  (
    await pool.query<{ version: number; file: number; at: Date }>(
      `SELECT s.version, f.number AS file, f.made_at AS at FROM order_sent s
       JOIN order_file f ON f.id = s.file_id WHERE s.order_id = $1 ORDER BY s.version DESC`,
      [order],
    )
  ).rows;
