import type { Pool } from "pg";
import { type OrderTrouble, orderTrouble } from "../core/attention.ts";
import type { Trust } from "../core/joining.ts";
import type { Received } from "../core/matching.ts";
import { type Arrived, apart, toApprove } from "./arrivals.ts";
import { BACK } from "./back.ts";
import { findPayments, listWaiting, type PaymentLine, type Report } from "./ledger.ts";
import { type Lump, listLumps } from "./lumps.ts";
import { type ReceivedRow, toReceived } from "./matches.ts";
import { listMessages, type Message } from "./messages.ts";
import { joining } from "./payments.ts";
import { record } from "./people.ts";

/** Some of them to show, and how many there are. */
export type Some<T> = { shown: T[]; total: number };
export type TroubledOrder = {
  id: string;
  number: string;
  customer: string;
  currency: string;
  total: bigint;
  received: Received;
  trouble: OrderTrouble;
  payments: {
    id: string;
    payer: string | null;
    amount: bigint;
    counts: bigint;
    trust: Trust | null;
  }[];
};
export type Loose = { payment: PaymentLine; free: bigint };
export type Attention = Record<OrderTrouble, Some<TroubledOrder>> & {
  waiting: Some<Report>;
  /** What customers wrote that is not an order yet. */
  messages: Some<Message>;
  /** Orders that came in by themselves, and wait for a yes. */
  arrived: Some<Arrived>;
  /** Changed here by a person, and then at the shop. */
  apart: Some<Arrived>;
  /** Someone says it was paid, and an hour later nothing else does. */
  claimed: Some<PaymentLine>;
  /** Counted here, while its provider says that it is going back. */
  back: Some<PaymentLine>;
  /** Real money that is for no order. */
  loose: Some<Loose>;
  /** Lump sums that may also be counted as a customer's payment. */
  twice: Some<{ connection: string; lump: Lump }>;
};

/** A person said this payment is for no order, and has not undone a match of it since. */
const NO_ORDER = (payment: string) => `EXISTS (
  SELECT 1 FROM (SELECT action, at FROM event WHERE subject_id = ${payment}
      AND action IN ('payment.no_order', 'payment.for_order') ORDER BY at DESC, id DESC LIMIT 1) said
  WHERE said.action = 'payment.no_order' AND NOT EXISTS (
    SELECT 1 FROM order_match WHERE payment_id = ${payment} AND undone_at > said.at))`;

/** Everything a person should look at, however old. `most` limits only how many of each are shown. */
export async function listAttention(pool: Pool, most = 20): Promise<Attention> {
  const [orders, waiting, claimed, back, loose, twice, messages, arrived, differs] =
    await Promise.all([
      troubledOrders(pool, most),
      listWaiting(pool, most),
      pick(
        pool,
        `SELECT f.id, f.free_minor, f.occurred_at FROM payment_free f JOIN payment p ON p.id = f.id
       WHERE f.trust = 'claimed' AND f.left_minor > 0 AND p.created_at < now() - interval '1 hour'`,
        most,
      ),
      pick(pool, BACK, most),
      // Payments from before the first order was typed were never going to have one.
      pick(
        pool,
        `SELECT f.id, f.free_minor, f.occurred_at FROM payment_free f
       WHERE f.trust > 'claimed' AND f.free_minor > 0 AND NOT ${NO_ORDER("f.id")}
         AND f.occurred_at >= (SELECT min(created_at) FROM customer_order) - interval '1 day'`,
        most,
      ),
      countedTwice(pool, most),
      listMessages(pool, most),
      toApprove(pool, most),
      apart(pool, most),
    ]);
  return {
    ...orders,
    waiting: { shown: waiting.reports, total: waiting.total },
    claimed: { ...claimed, shown: claimed.shown.map(({ payment }) => payment) },
    back: { ...back, shown: back.shown.map(({ payment }) => payment) },
    loose,
    twice,
    messages,
    arrived,
    apart: differs,
  };
}

async function pick(pool: Pool, from: string, most: number): Promise<Some<Loose>> {
  const { rows } = await pool.query<{ id: string; free_minor: string; total: number }>(
    `SELECT id, free_minor, count(*) OVER ()::int AS total FROM (${from}) f
     ORDER BY occurred_at DESC, id DESC LIMIT $1`,
    [most],
  );
  const free = new Map(rows.map((r) => [r.id, BigInt(r.free_minor)]));
  const payments = await findPayments(pool, [...free.keys()]);
  return {
    shown: payments.map((payment) => ({ payment, free: free.get(payment.id) ?? 0n })),
    total: rows[0]?.total ?? 0,
  };
}

async function troubledOrders(pool: Pool, most: number) {
  const { rows } = await pool.query<
    ReceivedRow & {
      id: string;
      number: string;
      customer: string;
      currency: string;
      total_minor: string;
      cancelled: boolean;
      lost: boolean;
    }
  >(
    `SELECT o.id, o.number, v.customer, v.currency, v.total_minor, v.cancelled, r.*
     FROM (SELECT order_id, bool_or(counts_minor < amount_minor) AS lost,
         coalesce(sum(counts_minor) FILTER (WHERE trust = 'claimed'), 0) AS claimed,
         coalesce(sum(counts_minor) FILTER (WHERE trust = 'reported'), 0) AS reported,
         coalesce(sum(counts_minor) FILTER (WHERE trust = 'confirmed'), 0) AS confirmed
       FROM order_match_now GROUP BY order_id) r
     JOIN customer_order o ON o.id = r.order_id
     JOIN LATERAL (SELECT * FROM order_version WHERE order_id = o.id ORDER BY version DESC LIMIT 1) v
       ON true
     WHERE v.cancelled OR r.reported + r.confirmed <> v.total_minor
     ORDER BY o.number DESC`,
  );
  const found: Record<OrderTrouble, Some<TroubledOrder>> = {
    lost: { shown: [], total: 0 },
    cancelled: { shown: [], total: 0 },
    over: { shown: [], total: 0 },
    part: { shown: [], total: 0 },
  };
  for (const r of rows) {
    const [total, received] = [BigInt(r.total_minor), toReceived(r)];
    const trouble = orderTrouble(total, received, r);
    if (!trouble) continue;
    const { id, number, customer, currency } = r;
    if (found[trouble].total++ < most)
      found[trouble].shown.push({
        ...{ id, number, customer, currency, total, received, trouble },
        payments: [],
      });
  }
  const shown = new Map(
    Object.values(found).flatMap((some) => some.shown.map((order) => [order.id, order])),
  );
  const { rows: matches } = await pool.query<{
    order_id: string;
    payment_id: string;
    amount_minor: string;
    counts_minor: string;
    trust: Trust | null;
    payer: string | null;
  }>(
    `SELECT m.order_id, m.payment_id, m.amount_minor, m.counts_minor, m.trust,
       (SELECT e.payer FROM payment_evidence pe JOIN evidence e ON e.id = pe.evidence_id
        WHERE pe.payment_id = m.payment_id AND pe.undone_at IS NULL AND e.payer IS NOT NULL
        ORDER BY e.trust DESC, e.id LIMIT 1) AS payer
     FROM order_match_now m WHERE m.order_id = ANY($1) ORDER BY m.matched_at, m.id`,
    [[...shown.keys()]],
  );
  for (const m of matches)
    shown.get(m.order_id)?.payments.push({
      id: m.payment_id,
      payer: m.payer,
      amount: BigInt(m.amount_minor),
      counts: BigInt(m.counts_minor),
      trust: m.trust,
    });
  return found;
}

async function countedTwice(pool: Pool, most: number): Promise<Attention["twice"]> {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM connection c WHERE EXISTS (SELECT 1 FROM evidence s
       JOIN settlement_part x ON x.settlement_id = s.id WHERE s.connection_id = c.id) ORDER BY id`,
  );
  const all = await Promise.all(
    rows.map(async ({ id }) =>
      (await listLumps(pool, id, undefined, true)).map((lump) => ({ connection: id, lump })),
    ),
  );
  return { shown: all.flat().slice(0, most), total: all.flat().length };
}

export type Said =
  "payment.no_order" | "payment.for_order" | "payment.not_a_lump" | "payment.stayed";

/** A person's word about a payment, kept in the history. False when there is no such payment. */
export const sayOf = (pool: Pool, payment: string, said: Said, actor: string): Promise<boolean> =>
  joining(pool, async (client) => {
    const { rowCount } = await client.query("SELECT 1 FROM payment WHERE id = $1", [payment]);
    if (rowCount) await record(client, actor, said, payment);
    return Boolean(rowCount);
  });

/** Who said that this payment is for no order, if that still stands. */
export async function noOrder(pool: Pool, payment: string) {
  const { rows } = await pool.query<{ by: string | null; at: Date }>(
    `SELECT (SELECT name FROM person WHERE 'person:' || person.id = e.actor) AS by, e.at
     FROM event e WHERE e.subject_id = $1 AND e.action = 'payment.no_order' AND ${NO_ORDER("$1")}
     ORDER BY e.at DESC, e.id DESC LIMIT 1`,
    [payment],
  );
  return rows[0];
}
