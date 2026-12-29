import type { Pool, PoolClient } from "pg";
import type { Received } from "../core/matching.ts";
import { type Order, type OrderLine, sameOrder } from "../core/order.ts";
import { PAGE } from "../core/pages.ts";
import { anywhere, counted } from "./ledger.ts";
import { RECEIVED, type ReceivedRow, toReceived } from "./matches.ts";
import { holdMessage } from "./messages.ts";
import { inTransaction, record, WHO } from "./people.ts";

export type OrderSummary = {
  id: string;
  number: string;
  customer: string;
  currency: string;
  total: bigint;
  cancelled: boolean;
  created: Date;
  received: Received;
  approval: Approval;
};
/** "changed": an earlier version was approved, and this one is not. */
export type Approval = "approved" | "changed" | "none";
export type OrderVersion = Order & {
  version: number;
  cancelled: boolean;
  /** Who or what made this version, such as "person:…" or "connection:…". */
  madeBy: string;
  /** The person's name, or the shop's, or nothing if we can't tell. */
  by: string | null;
  at: Date;
  /** Who approved this very version, and what they were told did not agree with the lists. */
  approved: { by: string | null; at: Date; doubts: string[] } | undefined;
};

export async function addVersion(
  client: PoolClient,
  id: string,
  version: number,
  { customer, note, currency, total, lines }: Order,
  cancelled: boolean,
  actor: string,
): Promise<boolean> {
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO order_version (order_id, version, customer, note, currency, total_minor, lines, cancelled, made_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (order_id, version) DO NOTHING RETURNING id`,
    [id, version, customer, note ?? null, currency, String(total), lines.length, cancelled, actor],
  );
  if (!rows[0]) return false;
  await client.query(
    `INSERT INTO order_line (version_id, place, what, quantity_milli, price_minor, amount_minor)
     SELECT $1, place, what, quantity, price, amount FROM jsonb_to_recordset($2)
       AS r(place int, what text, quantity bigint, price bigint, amount bigint)`,
    [
      rows[0].id,
      JSON.stringify(
        lines.map(({ what, quantity, price, amount }, i) => ({
          place: i + 1,
          what,
          quantity: String(quantity),
          price: String(price),
          amount: String(amount),
        })),
      ),
    ],
  );
  return true;
}

/**
 * `id` came with the empty form. Sending the same form twice gives the one order. False when that form
 * was already used for a different order, as after going back: the second must not vanish. "taken" when
 * the message it was made from already became another order.
 */
export const addOrder = (pool: Pool, id: string, order: Order, actor: string, message?: string) =>
  inTransaction(pool, async (client): Promise<boolean | "taken"> => {
    if (message) {
      await holdMessage(client, message);
      const { rowCount } = await client.query(
        "SELECT 1 FROM order_source WHERE message_id = $1 AND order_id <> $2",
        [message, id],
      );
      if (rowCount) return "taken";
      // The shop sent it again in the meantime, and it became an order by itself.
      const { rowCount: arrived } = await client.query(
        `SELECT 1 FROM order_arrival a JOIN order_from f USING (connection_id, record_id)
         WHERE a.message_id = $1 AND f.order_id <> $2`,
        [message, id],
      );
      if (arrived) return "taken";
    }
    // Looked for first, because a refused insert would use up an order number.
    const { rowCount } = await client.query(
      `INSERT INTO customer_order (id) SELECT $1::uuid
       WHERE NOT EXISTS (SELECT 1 FROM customer_order WHERE id = $1::uuid) ON CONFLICT DO NOTHING`,
      [id],
    );
    if (!rowCount) {
      const first = (await versions(client, id, 1, 1))[0];
      return first !== undefined && sameOrder(first, order);
    }
    await addVersion(client, id, 1, order, false, actor);
    if (message)
      await client.query("INSERT INTO order_source (order_id, message_id) VALUES ($1, $2)", [
        id,
        message,
      ]);
    // It came from a shop, so what the shop says of it later is compared with this order.
    if (message)
      await client.query(
        `INSERT INTO order_from (order_id, connection_id, record_id, shop_number)
         SELECT $1, connection_id, record_id, content->>'number' FROM order_arrival
         WHERE message_id = $2`,
        [id, message],
      );
    await record(client, actor, "order.added", id);
    return true;
  });

/** False when someone else changed it after `seen` was shown, or it is cancelled. */
export const changeOrder = (pool: Pool, id: string, seen: number, order: Order, actor: string) =>
  inTransaction(pool, async (client) => {
    await holdOrder(client, id);
    const now = await newest(client, id);
    if (now?.version !== seen || now.cancelled) return false;
    if (sameOrder(now, order)) return true; // nothing to remember
    if (!(await addVersion(client, id, seen + 1, order, false, actor))) return false;
    await record(client, actor, "order.changed", id);
    return true;
  });

/** Cancels it, or opens it again. What it says stays the same. */
export const cancelOrder = (
  pool: Pool,
  id: string,
  seen: number,
  cancelled: boolean,
  actor: string,
) =>
  inTransaction(pool, async (client) => {
    await holdOrder(client, id);
    const now = await newest(client, id);
    if (now?.version !== seen || now.cancelled === cancelled) return false;
    if (!(await addVersion(client, id, seen + 1, now, cancelled, actor))) return false;
    await record(client, actor, cancelled ? "order.cancelled" : "order.reopened", id);
    return true;
  });

/** One change to an order at a time, so that an approval is always of what the order says then. */
export const holdOrder = (client: PoolClient, id: string) =>
  client.query("SELECT pg_advisory_xact_lock(7265621, hashtext($1))", [id]);

/** The version that counts. */
export const newest = async (client: PoolClient, id: string) => (await versions(client, id, 1))[0];

async function versions(
  client: Pool | PoolClient,
  id: string,
  most: number,
  version?: number,
): Promise<OrderVersion[]> {
  const { rows } = await client.query<{
    version: number;
    customer: string;
    note: string | null;
    currency: string;
    total_minor: string;
    cancelled: boolean;
    by: string | null;
    made_by: string;
    made_at: Date;
    approved_at: Date | null;
    approved_by: string | null;
    doubts: string[] | null;
    lines: { what: string; quantity: string; price: string; amount: string }[];
  }>(
    `SELECT v.version, v.customer, v.note, v.currency, v.total_minor, v.cancelled, v.made_at, v.made_by,
       ${WHO("v.made_by")} AS by,
       (SELECT jsonb_agg(jsonb_build_object('what', what, 'quantity', quantity_milli::text,
          'price', price_minor::text, 'amount', amount_minor::text) ORDER BY place)
        FROM order_line WHERE version_id = v.id) AS lines,
       a.approved_at, a.doubts,
       (SELECT name FROM person WHERE 'person:' || person.id = a.approved_by) AS approved_by
     FROM order_version v LEFT JOIN order_approval a USING (order_id, version) WHERE v.order_id = $1 AND ($3::int IS NULL OR v.version = $3)
     ORDER BY v.version DESC LIMIT $2`,
    [id, most, version ?? null],
  );
  return rows.map((r) => ({
    version: r.version,
    customer: r.customer,
    note: r.note ?? undefined,
    currency: r.currency,
    total: BigInt(r.total_minor),
    cancelled: r.cancelled,
    by: r.by,
    madeBy: r.made_by,
    at: r.made_at,
    approved: r.approved_at
      ? { by: r.approved_by, at: r.approved_at, doubts: r.doubts ?? [] }
      : undefined,
    lines: r.lines.map(
      (l): OrderLine => ({
        what: l.what,
        quantity: BigInt(l.quantity),
        price: BigInt(l.price),
        amount: BigInt(l.amount),
      }),
    ),
  }));
}

type Row = {
  id: string;
  number: string;
  customer: string;
  currency: string;
  total_minor: string;
  cancelled: boolean;
  created_at: Date;
  approval: Approval;
} & ReceivedRow;
const toSummary = (r: Row): OrderSummary => ({
  id: r.id,
  number: r.number,
  customer: r.customer,
  currency: r.currency,
  total: BigInt(r.total_minor),
  cancelled: r.cancelled,
  created: r.created_at,
  received: toReceived(r),
  approval: r.approval,
});

/** The order as it stands, and its newest hundred versions, newest first. */
export async function openOrder(pool: Pool, id: string) {
  const { rows } = await pool.query<{ number: string }>(
    "SELECT number FROM customer_order WHERE id = $1",
    [id],
  );
  const history = await versions(pool, id, 100);
  return rows[0] && history[0] ? { number: rows[0].number, now: history[0], history } : undefined;
}

/** Which orders to list. "owed" is money that no proof has covered yet. */
export type OrderFilter = { show?: "approve" | "owed" | "paid" | "cancelled"; find?: string };
const SHOW: Record<NonNullable<OrderFilter["show"]>, string> = {
  approve: `NOT v.cancelled AND NOT EXISTS (
    SELECT 1 FROM order_approval WHERE order_id = o.id AND version = v.version)`,
  owed: "NOT v.cancelled AND r.reported::bigint + r.confirmed::bigint < v.total_minor",
  paid: "NOT v.cancelled AND r.confirmed::bigint >= v.total_minor",
  cancelled: "v.cancelled",
};

/** Newest first, in pages. */
export async function listOrders(
  pool: Pool,
  page = 1,
  most = PAGE,
  { show, find = "" }: OrderFilter = {},
) {
  const wanted = find.trim();
  const which = `FROM customer_order o
     JOIN LATERAL (SELECT * FROM order_version WHERE order_id = o.id ORDER BY version DESC LIMIT 1) v
       ON true CROSS JOIN LATERAL ${RECEIVED} r
     WHERE ($1::text IS NULL OR v.customer ILIKE $1 OR o.number = $2
         OR EXISTS (SELECT 1 FROM order_line WHERE version_id = v.id AND what ILIKE $1)
         OR EXISTS (SELECT 1 FROM order_from WHERE order_id = o.id AND shop_number = $3))
       AND ${show ? SHOW[show] : "true"}`;
  const filter = [
    wanted ? anywhere(wanted) : null,
    /^\d{1,15}$/.test(wanted) ? wanted : null,
    wanted || null,
  ];
  const [{ rows }, total] = await Promise.all([
    pool.query<Row>(
      `SELECT o.id, o.number, o.created_at, v.customer, v.currency, v.total_minor, v.cancelled, r.*,
         CASE (SELECT max(version) FROM order_approval WHERE order_id = o.id)
           WHEN v.version THEN 'approved' ELSE CASE WHEN EXISTS (
             SELECT 1 FROM order_approval WHERE order_id = o.id) THEN 'changed' ELSE 'none' END
         END AS approval
       ${which} ORDER BY o.number DESC LIMIT $4 OFFSET $5`,
      [...filter, most, (page - 1) * most],
    ),
    show || wanted
      ? counted(pool, `SELECT 1 ${which}`, filter)
      : counted(pool, "SELECT 1 FROM customer_order", []),
  ]);
  return { orders: rows.map(toSummary), total };
}
