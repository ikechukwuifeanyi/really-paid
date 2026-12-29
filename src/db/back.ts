import type { Pool } from "pg";

/**
 * Payments that are counted, while the provider's newest word is that they are going back. One leaves
 * when a refund is finished after that word, when it is not counted any more, or when a person says the money stayed.
 */
export const BACK = `SELECT p.id, 0::bigint AS free_minor, min(e.occurred_at) AS occurred_at
  FROM (SELECT n.connection_id, x->>'back' AS record_id, max(r.read_at) AS at
      FROM notice_read r JOIN notice n ON n.id = r.notice_id
      CROSS JOIN LATERAL jsonb_array_elements(r.problems) x
      WHERE r.problems @? '$[*].back' AND x ? 'back' GROUP BY 1, 2) said
  JOIN evidence e ON e.connection_id = said.connection_id AND e.record_id = said.record_id
    AND e.kind = 'payment'
  JOIN payment_evidence pe ON pe.evidence_id = e.id AND pe.undone_at IS NULL
  JOIN payment p ON p.id = pe.payment_id
  -- Finished refunds, by who says so: messages and the provider's own list can tell of the same one.
  CROSS JOIN LATERAL (SELECT coalesce(max(total), 0) AS total, coalesce(max(before), 0) AS before
    FROM (SELECT sum(amount_minor) AS total,
        coalesce(sum(amount_minor) FILTER (WHERE recorded_at <= said.at), 0) AS before
      FROM evidence WHERE connection_id = e.connection_id AND record_id = e.record_id
        AND kind = 'reversal' GROUP BY trust) level) sent
  -- An older refund of a part of it explains nothing.
  WHERE sent.total < e.amount_minor AND sent.total = sent.before
    AND NOT EXISTS (SELECT 1 FROM event WHERE subject_id = p.id AND action = 'payment.stayed'
      AND event.at > said.at)
  GROUP BY p.id`;

/** Which of these payments their provider says are going back, with nobody having settled it. */
export async function goingBack(pool: Pool, payments: string[]): Promise<ReadonlySet<string>> {
  if (!payments.length) return new Set();
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM (${BACK}) b WHERE id = ANY ($1::uuid[])`,
    [payments],
  );
  return new Set(rows.map(({ id }) => id));
}

/** Which of these orders are paid with money that is going back. */
export async function paidGoingBack(pool: Pool, orders: string[]): Promise<ReadonlySet<string>> {
  if (!orders.length) return new Set();
  const { rows } = await pool.query<{ id: string }>(
    `SELECT DISTINCT m.order_id AS id FROM order_match m JOIN (${BACK}) b ON b.id = m.payment_id
     WHERE m.undone_at IS NULL AND m.order_id = ANY ($1::uuid[])`,
    [orders],
  );
  return new Set(rows.map(({ id }) => id));
}
