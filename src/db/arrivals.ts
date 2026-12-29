import type { Pool, PoolClient } from "pg";
import {
  asOrder,
  type Content,
  decideArrival,
  type Incoming,
  inPlainWords,
} from "../core/arriving.ts";
import { nameless } from "../core/customer.ts";
import type { Order } from "../core/order.ts";
import type { Some } from "./attention.ts";
import { addVersion, holdOrder, newest } from "./orders.ts";
import { inTransaction, record } from "./people.ts";
import { removeCustomer } from "./removing.ts";

const contentOf = ({ typed, currency, total, number, reference, words }: Incoming): Content => ({
  ...{ typed, currency, total, number },
  ...(reference && { reference }),
  ...(words && { words }),
});

/**
 * Saves what a shop said about its orders, and makes or changes one order for each. The caller holds
 * the lock for joining, so the same order arriving twice at once is one after the other.
 */
export async function saveArrivals(
  client: PoolClient,
  notice: { id: string; connection_id: string },
  given: Incoming[],
): Promise<void> {
  // The earliest first, so that the newest has the last word.
  for (const one of [...given].sort((a, b) => a.changed - b.changed))
    await saveArrival(client, notice, one);
}

type Place = {
  created_at: Date;
  changed_at: Date | null;
  state: Incoming["state"] | null;
  same: boolean | null;
  message_id: string | null;
  order_id: string | null;
};

async function saveArrival(
  client: PoolClient,
  { id: notice, connection_id: connection }: { id: string; connection_id: string },
  told: Incoming,
) {
  const actor = `connection:${connection}`;
  // The shop still knows a customer who was removed here. Their name doesn't come back.
  const { rowCount: removed } = await client.query(
    "SELECT 1 FROM record_nameless WHERE connection_id = $1 AND record_id = $2",
    [connection, told.record],
  );
  const given = removed ? nameless(told) : told;
  if (removed) await removeCustomer(client, { originals: [notice] }, actor);
  const content = contentOf(given);
  const { rows } = await client.query<Place>(
    `SELECT c.created_at, l.changed_at, l.state, l.content = $3::jsonb AS same, m.message_id,
       coalesce((SELECT order_id FROM order_from WHERE connection_id = $1 AND record_id = $2),
         (SELECT order_id FROM order_source WHERE message_id = m.message_id)) AS order_id
     FROM connection c
     LEFT JOIN LATERAL (SELECT * FROM order_arrival WHERE connection_id = $1 AND record_id = $2
       ORDER BY changed_at DESC, id DESC LIMIT 1) l ON true
     LEFT JOIN LATERAL (SELECT message_id FROM order_arrival WHERE connection_id = $1 AND record_id = $2
       AND message_id IS NOT NULL ORDER BY id DESC LIMIT 1) m ON true
     WHERE c.id = $1`,
    [connection, given.record, JSON.stringify(content)],
  );
  const place = rows[0] as Place;
  const orderId = place.order_id;
  if (orderId) await holdOrder(client, orderId);
  const now = orderId ? await newest(client, orderId) : undefined;
  const read = given.state === "open" ? asOrder(given) : undefined;
  const order = read && "order" in read ? read.order : undefined;
  const step = decideArrival(given, order, {
    connected: place.created_at.getTime(),
    last:
      place.changed_at && place.state
        ? { changed: place.changed_at.getTime(), state: place.state, same: place.same === true }
        : undefined,
    order: now && { now, cancelled: now.cancelled, ours: now.madeBy === actor },
  });
  if (step === "late") return;

  // An earlier try that still waits as a message is over: this one says what is true now.
  if (place.message_id && !orderId && step !== "same")
    await record(client, actor, "message.not_order", place.message_id);
  let message: string | undefined;
  if (step === "words" && read && "problem" in read) {
    const saved = await client.query<{ id: string }>(
      "INSERT INTO order_message (id, body, saved_by) VALUES (uuidv7(), $1, $2) RETURNING id",
      [inPlainWords(content, read.problem), actor],
    );
    message = saved.rows[0]?.id;
  }
  if (step === "add" && order) await makeOrder(client, given, connection, order, actor);
  if (orderId && now && ["change", "cancel", "reopen"].includes(step)) {
    const cancelled = step === "cancel";
    await addVersion(client, orderId, now.version + 1, order ?? now, cancelled, actor);
    const said = { change: "order.changed", cancel: "order.cancelled", reopen: "order.reopened" };
    await record(client, actor, said[step as keyof typeof said], orderId);
  }
  await client.query(
    `INSERT INTO order_arrival (connection_id, notice_id, record_id, changed_at, state, content, outcome, message_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      ...[connection, notice, given.record, new Date(given.changed), given.state],
      ...[JSON.stringify(content), step, message ?? null],
    ],
  );
}

async function makeOrder(
  client: PoolClient,
  { record: shopRecord, number }: Incoming,
  connection: string,
  order: Order,
  actor: string,
) {
  const { rows } = await client.query<{ id: string }>(
    "INSERT INTO customer_order (id) VALUES (uuidv7()) RETURNING id",
  );
  const id = rows[0]?.id as string;
  await addVersion(client, id, 1, order, false, actor);
  await client.query(
    "INSERT INTO order_from (order_id, connection_id, record_id, shop_number) VALUES ($1, $2, $3, $4)",
    [id, connection, shopRecord, number],
  );
  await record(client, actor, "order.added", id);
}

export type Arrived = { id: string; number: string; customer: string; shop: string } & {
  currency: string;
  total: bigint;
  at: Date;
};
const NEWEST =
  "(SELECT * FROM order_version WHERE order_id = f.order_id ORDER BY version DESC LIMIT 1)";
/** A person changed the order, then the shop did, and nobody has settled which is right. */
const APART = `EXISTS (SELECT 1 FROM order_arrival a WHERE a.connection_id = f.connection_id
  AND a.record_id = f.record_id AND a.outcome = 'apart'
  AND NOT EXISTS (SELECT 1 FROM event WHERE subject_id = f.order_id
    AND action = 'order.shop_seen' AND at >= a.read_at))`;

async function pick(pool: Pool, which: string, most: number): Promise<Some<Arrived>> {
  const { rows } = await pool.query<{
    id: string;
    number: string;
    customer: string;
    shop: string;
    currency: string;
    total_minor: string;
    at: Date;
    count: number;
  }>(
    `SELECT o.id, o.number, v.customer, c.label || ', order ' || f.shop_number AS shop, v.currency,
       v.total_minor, v.made_at AS at, count(*) OVER ()::int AS count
     FROM order_from f JOIN customer_order o ON o.id = f.order_id
     JOIN connection c ON c.id = f.connection_id JOIN LATERAL ${NEWEST} v ON true
     WHERE ${which} ORDER BY o.number LIMIT $1`,
    [most],
  );
  return {
    shown: rows.map(({ total_minor, count: _, ...r }) => ({ ...r, total: BigInt(total_minor) })),
    total: rows[0]?.count ?? 0,
  };
}

/** Orders that came in by themselves and wait for a yes, the oldest first. */
export const toApprove = (pool: Pool, most: number) =>
  pick(
    pool,
    `NOT v.cancelled AND NOT ${APART} AND NOT EXISTS (
       SELECT 1 FROM order_approval WHERE order_id = o.id AND version = v.version)`,
    most,
  );
/** The newest order a shop sent, for the owner to compare. */
export async function newestFrom(pool: Pool, connection: string) {
  const { rows } = await pool.query<{ number: string; total_minor: string; currency: string }>(
    `SELECT f.shop_number AS number, v.total_minor, v.currency FROM order_from f
     JOIN customer_order o ON o.id = f.order_id JOIN LATERAL ${NEWEST} v ON true
     WHERE f.connection_id = $1 ORDER BY o.number DESC LIMIT 1`,
    [connection],
  );
  const [r] = rows;
  return r && { number: r.number, currency: r.currency, total: BigInt(r.total_minor) };
}
export const apart = (pool: Pool, most: number) => pick(pool, APART, most);

export type Shop = {
  connection: string;
  label: string;
  number: string;
  /** What the shop says now, when a person has yet to settle which is right. */
  differs:
    | {
        cancelled: boolean;
        order: Order | undefined;
        problem: string | undefined;
        /** What the customer wrote, when it came in their own words. */
        words: string | undefined;
      }
    | undefined;
};

/** The shop an order came from, and where it now says something else. */
export async function shopOf(pool: Pool | PoolClient, order: string): Promise<Shop | undefined> {
  const { rows } = await pool.query<{
    connection_id: string;
    label: string;
    shop_number: string;
    apart: boolean;
    state: Incoming["state"];
    content: Content;
  }>(
    `SELECT f.connection_id, f.shop_number, c.label, ${APART} AS apart, l.state, l.content
     FROM order_from f JOIN connection c ON c.id = f.connection_id JOIN LATERAL ${NEWEST} v ON true
     JOIN LATERAL (SELECT state, content FROM order_arrival WHERE connection_id = f.connection_id
       AND record_id = f.record_id AND state <> 'unfinished' ORDER BY changed_at DESC, id DESC LIMIT 1) l ON true
     WHERE f.order_id = $1`,
    [order],
  );
  const [r] = rows;
  if (!r) return undefined;
  const read = r.state === "open" ? asOrder(r.content) : undefined;
  return {
    connection: r.connection_id,
    label: r.label,
    number: r.shop_number,
    differs: r.apart
      ? {
          cancelled: r.state === "closed",
          order: read && "order" in read ? read.order : undefined,
          problem: read && "problem" in read ? read.problem : undefined,
          words: r.state === "open" ? r.content.words : undefined,
        }
      : undefined,
  };
}

/** A person settles it: the shop is right, or what stands here is. False when either changed since. */
export const settleShop = (
  pool: Pool,
  id: string,
  seen: number,
  take: boolean,
  actor: string,
): Promise<boolean> =>
  inTransaction(pool, async (client) => {
    await holdOrder(client, id);
    const now = await newest(client, id);
    const differs = now?.version === seen ? (await shopOf(client, id))?.differs : undefined;
    if (!now || !differs) return false;
    if (take) {
      if (!differs.cancelled && !differs.order) return false;
      const order = differs.order ?? now;
      if (!(await addVersion(client, id, seen + 1, order, differs.cancelled, actor))) return false;
      await record(client, actor, differs.cancelled ? "order.cancelled" : "order.changed", id);
    }
    await record(client, actor, "order.shop_seen", id);
    return true;
  });
