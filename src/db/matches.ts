import type { Pool, PoolClient } from "pg";
import type { Trust } from "../core/joining.ts";
import {
  type Clue,
  mostFor,
  orderNamed,
  type Received,
  standing,
  suggest,
} from "../core/matching.ts";
import { BACK } from "./back.ts";
import { isOn } from "./care.ts";
import { findPayments, type PaymentLine } from "./ledger.ts";
import { joining } from "./payments.ts";
import { record } from "./people.ts";

export type Match = {
  id: string;
  order: string;
  number: string;
  customer: string;
  payment: string;
  amount: bigint;
  /** What it is worth today: less than `amount` when money was sent back or a report was taken off. */
  counts: bigint;
  currency: string;
  /** Empty when the payment is no longer counted at all. */
  trust: Trust | null;
  payer: string | null;
  by: string | null;
  /** Nobody made it: the transfer named the order. */
  alone: boolean;
  at: Date;
};
export type Undone = {
  id: string;
  number: string;
  payment: string;
  amount: bigint;
  currency: string;
  by: string | null;
  at: Date;
};
export type Offer<T> = { one: T; why: Clue[]; most: bigint; free: bigint };
export type OpenOrder = {
  id: string;
  number: string;
  customer: string;
  currency: string;
  total: bigint;
  received: Received;
};

/** Who made a match that no person made. */
const ITSELF = "program:matching";
const NEWEST = `(SELECT * FROM order_version WHERE order_id = o.id ORDER BY version DESC LIMIT 1)`;
const PERSON = (column: string) =>
  `(SELECT name FROM person WHERE 'person:' || person.id = ${column})`;
/** What an order `o` has received. Shared with the list of orders. */
export const RECEIVED = `(SELECT
    coalesce(sum(counts_minor) FILTER (WHERE trust = 'claimed'), 0)::text AS claimed,
    coalesce(sum(counts_minor) FILTER (WHERE trust = 'reported'), 0)::text AS reported,
    coalesce(sum(counts_minor) FILTER (WHERE trust = 'confirmed'), 0)::text AS confirmed
  FROM order_match_now WHERE order_id = o.id)`;
export type ReceivedRow = Record<Trust, string>;
export const toReceived = (r: ReceivedRow): Received => ({
  claimed: BigInt(r.claimed),
  reported: BigInt(r.reported),
  confirmed: BigInt(r.confirmed),
});

type OrderRow = ReceivedRow & {
  id: string;
  number: string;
  customer: string;
  currency: string;
  total_minor: string;
};
const orderSql = (
  from: string,
) => `SELECT o.id, o.number, v.customer, v.currency, v.total_minor, r.*
  FROM ${from} o JOIN LATERAL ${NEWEST} v ON true CROSS JOIN LATERAL ${RECEIVED} r
  WHERE NOT v.cancelled`;
const toOrder = (r: OrderRow): OpenOrder => ({
  id: r.id,
  number: r.number,
  customer: r.customer,
  currency: r.currency,
  total: BigInt(r.total_minor),
  received: toReceived(r),
});

async function openOrders(
  client: Pool | PoolClient,
  where: string,
  values: unknown[],
  from = "customer_order",
) {
  const { rows } = await client.query<OrderRow>(`${orderSql(from)} AND ${where}`, values);
  return rows.map(toOrder);
}

/** `order` or `payment`: the matches that stand, and those that were undone, newest first. */
export async function listMatches(pool: Pool, by: { order: string } | { payment: string }) {
  const [column, id] = "order" in by ? ["order_id", by.order] : ["payment_id", by.payment];
  const { rows } = await pool.query<{
    id: string;
    order_id: string;
    number: string;
    customer: string;
    payment_id: string;
    amount_minor: string;
    counts_minor: string;
    currency: string;
    trust: Trust | null;
    payer: string | null;
    by: string | null;
    matched_by: string;
    matched_at: Date;
  }>(
    `SELECT m.*, o.number, v.customer, ${PERSON("m.matched_by")} AS by,
       (SELECT e.payer FROM payment_evidence pe JOIN evidence e ON e.id = pe.evidence_id
        WHERE pe.payment_id = m.payment_id AND pe.undone_at IS NULL AND e.payer IS NOT NULL
        ORDER BY e.trust DESC, e.id LIMIT 1) AS payer
     FROM order_match_now m JOIN customer_order o ON o.id = m.order_id
     JOIN LATERAL ${NEWEST} v ON true
     WHERE m.${column} = $1 ORDER BY m.matched_at, m.id`,
    [id],
  );
  const { rows: undone } = await pool.query<{
    id: string;
    number: string;
    payment_id: string;
    amount_minor: string;
    currency: string;
    by: string | null;
    undone_at: Date;
  }>(
    `SELECT m.id, o.number, m.payment_id, m.amount_minor, m.currency, m.undone_at,
       ${PERSON("m.undone_by")} AS by
     FROM order_match m JOIN customer_order o ON o.id = m.order_id
     WHERE m.${column} = $1 AND m.undone_at IS NOT NULL ORDER BY m.undone_at DESC, m.id LIMIT 50`,
    [id],
  );
  return {
    live: rows.map(
      (r): Match => ({
        id: r.id,
        order: r.order_id,
        number: r.number,
        customer: r.customer,
        payment: r.payment_id,
        amount: BigInt(r.amount_minor),
        counts: BigInt(r.counts_minor),
        currency: r.currency,
        trust: r.trust,
        payer: r.payer,
        by: r.by,
        alone: r.matched_by === ITSELF,
        at: r.matched_at,
      }),
    ),
    undone: undone.map(
      (r): Undone => ({
        id: r.id,
        number: r.number,
        payment: r.payment_id,
        amount: BigInt(r.amount_minor),
        currency: r.currency,
        by: r.by,
        at: r.undone_at,
      }),
    ),
  };
}

export async function freeOf(client: Pool | PoolClient, payment: string): Promise<bigint> {
  const { rows } = await client.query<{ free_minor: string }>(
    "SELECT free_minor FROM payment_free WHERE id = $1",
    [payment],
  );
  return BigInt(rows[0]?.free_minor ?? 0);
}

/** How far back a suggestion looks. Anything older is matched by typing the order's number. */
const LOOK = 2000;

/**
 * Which payments the shops themselves name for their orders, as each shop said last. It only points
 * from one to the other: a person still matches them.
 */
async function named(pool: Pool, by: { order: string } | { payment: string }) {
  const [where, id] =
    "order" in by ? ["f.order_id = $1", by.order] : ["pe.payment_id = $1", by.payment];
  const { rows } = await pool.query<{ order_id: string; payment_id: string }>(
    `SELECT DISTINCT f.order_id, pe.payment_id FROM order_arrival a
     JOIN order_from f USING (connection_id, record_id)
     JOIN evidence e ON e.record_id = a.content->>'reference' AND e.kind = 'payment'
     JOIN payment_evidence pe ON pe.evidence_id = e.id AND pe.undone_at IS NULL
     WHERE ${where} AND NOT EXISTS (SELECT 1 FROM order_arrival later
       WHERE later.connection_id = a.connection_id AND later.record_id = a.record_id
         AND (later.changed_at, later.id) > (a.changed_at, a.id))`,
    [id],
  );
  return rows;
}

/** Payments that may be for this order: recorded since a month before it, with money left. */
export async function paymentsFor(pool: Pool, orderId: string): Promise<Offer<PaymentLine>[]> {
  const [order] = await openOrders(pool, "o.id = $1", [orderId]);
  if (!order || !standing(order.total, order.received).owed) return [];
  const { rows } = await pool.query<{ id: string; free_minor: string }>(
    `SELECT p.id, f.free_minor FROM (SELECT id FROM payment WHERE currency = $2
         AND created_at > (SELECT created_at FROM customer_order WHERE id = $1) - interval '30 days'
       ORDER BY id DESC LIMIT ${LOOK}) p
     JOIN LATERAL (SELECT free_minor FROM payment_free WHERE id = p.id LIMIT 1) f ON f.free_minor > 0
     ORDER BY p.id DESC`,
    [order.id, order.currency],
  );
  const free = new Map(rows.map((r) => [r.id, BigInt(r.free_minor)]));
  const pointed = new Set((await named(pool, { order: orderId })).map((n) => n.payment_id));
  const lines = await findPayments(pool, [...free.keys()]);
  const { owed } = standing(order.total, order.received);
  const freeOfLine = (line: PaymentLine) => free.get(line.id) ?? 0n;
  const offers = suggest(lines, (line) => ({
    customer: order.customer,
    payer: line.payer,
    owed,
    free: freeOfLine(line),
    named: pointed.has(line.id),
  }));
  return offers
    .map(({ one, why }) => ({
      one,
      why,
      free: freeOfLine(one),
      most: mostFor(order.total, order.received, freeOfLine(one), one.trust),
    }))
    .filter(({ most }) => most > 0n);
}

/** Orders this payment may be for: the newest that still owe something. */
export async function ordersFor(pool: Pool, payment: PaymentLine): Promise<Offer<OpenOrder>[]> {
  const free = await freeOf(pool, payment.id);
  if (!free) return [];
  const orders = await openOrders(
    pool,
    `v.currency = $1 AND v.total_minor > r.reported::bigint + r.confirmed::bigint
     ORDER BY o.number DESC`,
    [payment.currency],
    `(SELECT * FROM customer_order ORDER BY number DESC LIMIT ${LOOK})`,
  );
  const pointed = new Set((await named(pool, { payment: payment.id })).map((n) => n.order_id));
  return suggest(orders, (order) => ({
    customer: order.customer,
    payer: payment.payer,
    owed: standing(order.total, order.received).owed,
    free,
    named: pointed.has(order.id),
  }))
    .map(({ one, why }) => ({
      one,
      why,
      free,
      most: mostFor(one.total, one.received, free, payment.trust),
    }))
    .filter(({ most }) => most > 0n);
}

export type Wanted = {
  order: { id: string } | { number: string };
  payment: string;
  /** Empty means as much as fits. */
  amount: bigint | undefined;
  /** What was free of the payment on the page they saw. A form sent twice then matches once. */
  seenFree: bigint;
};
export type Matched =
  { order: string } | "changed" | "no order" | "nothing owed" | { most: bigint };

/** A person says how much of a payment is for an order. */
export const matchPayment = (pool: Pool, wanted: Wanted, actor: string): Promise<Matched> =>
  joining(pool, async (client) => {
    const [payment] = (
      await client.query<{ free_minor: string; trust: Trust; currency: string }>(
        `SELECT f.free_minor, n.trust, n.currency FROM payment_free f
         JOIN payment_now n ON n.id = f.id WHERE f.id = $1`,
        [wanted.payment],
      )
    ).rows;
    const free = BigInt(payment?.free_minor ?? 0);
    if (!payment || !free || free !== wanted.seenFree) return "changed";
    const [order] = await ("id" in wanted.order
      ? openOrders(client, "o.id = $1", [wanted.order.id])
      : openOrders(client, "o.number = $1", [wanted.order.number]));
    if (!order || order.currency !== payment.currency) return "no order";
    const most = mostFor(order.total, order.received, free, payment.trust);
    if (!most) return "nothing owed";
    const amount = wanted.amount ?? most;
    if (amount > most) return { most };
    await client.query(
      `INSERT INTO order_match (order_id, payment_id, currency, amount_minor, matched_by)
       VALUES ($1, $2, $3, $4, $5)`,
      [order.id, wanted.payment, order.currency, String(amount), actor],
    );
    await record(client, actor, "order.matched", order.id);
    return { order: order.id };
  });

/** Takes a payment off an order. The money is free again, and the history keeps both. */
export const undoMatch = (pool: Pool, id: string, actor: string): Promise<boolean> =>
  joining(pool, async (client) => {
    const { rows } = await client.query<{ order_id: string }>(
      `UPDATE order_match SET undone_by = $2, undone_at = now()
       WHERE id = $1 AND undone_at IS NULL RETURNING order_id`,
      [id, actor],
    );
    if (rows[0]) await record(client, actor, "order.unmatched", rows[0].order_id);
    return Boolean(rows[0]);
  });

/** How it has done so far, so that the owner can judge it. */
export async function howItMatched(pool: Pool): Promise<{ made: number; undone: number }> {
  const { rows } = await pool.query<{ made: number; undone: number }>(
    `SELECT count(*)::int AS made, count(undone_at)::int AS undone FROM order_match
     WHERE matched_by = $1`,
    [ITSELF],
  );
  return rows[0] ?? { made: 0, undone: 0 };
}

const approved = async (client: Pool | PoolClient, order: string) =>
  (
    await client.query(
      `SELECT 1 FROM order_approval WHERE order_id = $1
         AND version = (SELECT max(version) FROM order_version WHERE order_id = $1)`,
      [order],
    )
  ).rows.length > 0;

/** Confirmed payments that nobody touched yet, and whose words say something like "order 12". */
const NAMING = `SELECT n.id, n.currency, n.amount_minor, w.words
  FROM (SELECT * FROM payment WHERE created_at > now() - interval '60 days') p
  JOIN LATERAL (SELECT array_agg(e.words) AS words FROM payment_evidence pe
    JOIN evidence e ON e.id = pe.evidence_id
    WHERE pe.payment_id = p.id AND pe.undone_at IS NULL AND e.trust > 'claimed'
      AND e.words ~* '(ord|inv|#)') w ON w.words IS NOT NULL
  JOIN LATERAL (SELECT * FROM payment_now WHERE id = p.id LIMIT 1) n
    ON n.trust = 'confirmed' AND n.reversed_minor = 0
  WHERE ($1::uuid[] IS NULL OR p.id = ANY ($1)) AND NOT EXISTS (SELECT 1 FROM order_match WHERE payment_id = p.id)
    AND NOT EXISTS (SELECT 1 FROM event WHERE subject_id = p.id AND action = 'payment.no_order')
    AND NOT EXISTS (SELECT 1 FROM (${BACK}) back WHERE back.id = p.id)
  ORDER BY p.id`;
type Naming = { id: string; currency: string; amount_minor: string; words: string[] };

type Certain = { order: string; payment: Naming };

/** Whether that is the whole number of the order, and not the year in "7/2026". */
const numbered = async (client: Pool | PoolClient, order: string, number: string) =>
  (
    await client.query(
      `SELECT 1 FROM customer_order o LEFT JOIN order_from f ON f.order_id = o.id
       WHERE o.id = $1 AND (o.number = $2 OR f.shop_number ~ ('^[^0-9]*0*' || $2::text || '[^0-9]*$'))`,
      [order, number],
    )
  ).rows.length > 0;

/** Where one order, and no other, is what a transfer paid for. */
async function certain(client: Pool | PoolClient, only?: string[]): Promise<Certain[]> {
  const found: Certain[] = [];
  for (const payment of (await client.query<Naming>(NAMING, [only ?? null])).rows) {
    const [number, amount] = [orderNamed(payment.words), BigInt(payment.amount_minor)];
    if (!number) continue;
    // A customer of an online shop only knows the number that the shop gave, and may leave out what
    // stands around it: "WC-12" is as good a reading of "order 12" as our own order 12.
    const orders = await openOrders(
      client,
      `o.id IN (SELECT id FROM customer_order WHERE number = $1 UNION SELECT order_id FROM order_from
          WHERE shop_number ~ ('(^|[^0-9])0*' || $1::text || '([^0-9]|$)')) AND v.currency = $2`,
      [number, payment.currency],
    );
    // One that is paid already still counts here: the customer may have paid it twice.
    const fits = orders
      .map(({ id, total, received }) => ({ id, total, ...standing(total, received) }))
      .filter(({ total, owed }) => total === amount || owed === amount);
    const [order] = fits;
    if (
      fits.length === 1 &&
      order?.owed === amount &&
      (await numbered(client, order.id, number)) &&
      (await approved(client, order.id))
    )
      found.push({ order: order.id, payment });
  }
  return found;
}

/**
 * Matches by itself, only when it can't be anything else: the transfer names the order, the money is
 * confirmed, not going back, and exactly what is owed, a person approved the order as it is now, and no other fits.
 * What a person ever matched or undid is left to people.
 */
export async function matchNamed(pool: Pool): Promise<number> {
  // Looked for first without the lock, which would hold up every payment that arrives meanwhile.
  if (!(await isOn(pool, "matching"))) return 0;
  const likely = (await certain(pool)).map(({ payment }) => payment.id);
  if (!likely.length) return 0;
  return joining(pool, async (client) => {
    if (!(await isOn(client, "matching"))) return 0; // turned off a moment ago
    const taken = new Set<string>();
    for (const { order, payment } of await certain(client, likely)) {
      if (taken.has(order)) continue; // paid twice: the second waits for a person
      taken.add(order);
      await client.query(
        `INSERT INTO order_match (order_id, payment_id, currency, amount_minor, matched_by)
         VALUES ($1, $2, $3, $4, $5)`,
        [order, payment.id, payment.currency, payment.amount_minor, ITSELF],
      );
      await record(client, ITSELF, "order.matched", order);
    }
    return taken.size;
  });
}
