import type { Pool } from "pg";
import type { Trust } from "../core/joining.ts";
import { type Week, week } from "../core/week.ts";
import { RECEIVED } from "./matches.ts";

export type Money = Week & { owed: bigint; orders: number };

/**
 * Naira that arrived today and on the six days before it, less what was sent back, and what open
 * orders still wait for. Other currencies are never added to it.
 */
export async function lastWeek(pool: Pool): Promise<Money> {
  const [arrived, open] = await Promise.all([
    pool.query<{ ago: number; trust: Trust; minor: string }>(
      `WITH today AS (SELECT (now() AT TIME ZONE 'Africa/Lagos')::date AS day)
       SELECT day - (n.occurred_at AT TIME ZONE 'Africa/Lagos')::date AS ago, n.trust,
         sum(greatest(n.amount_minor - n.reversed_minor, 0))::text AS minor
       FROM payment_now n, today
       WHERE n.currency = 'NGN' AND n.id IN (
         SELECT pe.payment_id FROM evidence e
         JOIN payment_evidence pe ON pe.evidence_id = e.id AND pe.undone_at IS NULL
         WHERE e.occurred_at >= (day - 6)::timestamp AT TIME ZONE 'Africa/Lagos')
       GROUP BY 1, 2`,
    ),
    pool.query<{ orders: number; owed: string }>(
      `SELECT count(*)::int AS orders, coalesce(sum(owed), 0)::text AS owed FROM (
         SELECT v.total_minor - r.reported::bigint - r.confirmed::bigint AS owed
         FROM customer_order o
         JOIN LATERAL (SELECT * FROM order_version WHERE order_id = o.id ORDER BY version DESC LIMIT 1) v
           ON true CROSS JOIN LATERAL ${RECEIVED} r
         WHERE NOT v.cancelled AND v.currency = 'NGN') one
       WHERE owed > 0`,
    ),
  ]);
  return {
    ...week(arrived.rows.map((r) => ({ ...r, minor: BigInt(r.minor) }))),
    orders: open.rows[0]?.orders ?? 0,
    owed: BigInt(open.rows[0]?.owed ?? 0),
  };
}
