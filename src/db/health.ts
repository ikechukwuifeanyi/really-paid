import type { Pool } from "pg";
import type { Facts } from "../core/health.ts";

export type Refused = "message.bad_signature" | "message.key_not_opened";

/** Remembers that a message was refused, once an hour: a stranger must not be able to fill the history. */
export const noteRefusal = (pool: Pool, connection: string, action: Refused) =>
  pool.query(
    `INSERT INTO event (actor, action, subject_id) SELECT 'receiver', $2::text, $1::uuid
     WHERE NOT EXISTS (SELECT 1 FROM event WHERE subject_id = $1::uuid AND action = $2::text
       AND at > now() - interval '1 hour')`,
    [connection, action],
  );

/** The facts about every connection that has an address or a mailbox, or takes orders, and is turned on. */
export async function healthFacts(
  pool: Pool,
  now = new Date(),
): Promise<{ id: string; label: string; connector: string; facts: Facts }[]> {
  const { rows } = await pool.query<{
    id: string;
    label: string;
    connector: string;
    last: Date | null;
    before: number[];
    unreadable: number;
    bad_signature: Date | null;
    key_not_opened: Date | null;
    untold: number;
    lookup: string | null;
    mail: boolean;
    stuck: { count: number; code: string } | null;
  }>(
    `SELECT c.id, c.label, c.connector, m.last, w.before, u.unreadable, e.bad_signature,
       e.key_not_opened, p.untold + s.untold AS untold,
       coalesce(b.problem, (SELECT problem FROM lookup WHERE connection_id = c.id
         ORDER BY asked_at DESC LIMIT 1)) AS lookup, b.connection_id IS NOT NULL AS mail,
       -- Refused, or tried three times. A single failure is nothing to tell of.
       (SELECT json_build_object('count', count(*), 'code', (array_agg(o.problem ORDER BY o.made_at DESC))[1])
        FROM order_out o WHERE o.connection_id = c.id AND o.problem IS NOT NULL
          AND (o.state = 'refused' OR o.state = 'waiting' AND o.tries > 2)
          AND (SELECT v.version = o.version AND NOT v.cancelled FROM order_version v
            WHERE v.order_id = o.order_id ORDER BY v.version DESC LIMIT 1)
        HAVING count(*) > 0) AS stuck
     FROM connection c
     LEFT JOIN address a ON a.connection_id = c.id AND a.replaced_at IS NULL
     LEFT JOIN mailbox b ON b.connection_id = c.id
     -- What we looked up ourselves is confirmed, and says nothing about whether messages arrive.
     CROSS JOIN LATERAL (SELECT max(received_at) AS last, min(received_at) AS first FROM notice
       WHERE connection_id = c.id AND trust <> 'confirmed') m
     CROSS JOIN LATERAL (
       SELECT coalesce(array_agg(n.count), '{}') AS before FROM generate_series(1, 4) week
       CROSS JOIN LATERAL (SELECT count(*)::int AS count FROM notice
         WHERE connection_id = c.id AND trust <> 'confirmed'
           AND received_at > m.last - week * interval '7 days'
           AND received_at <= $1::timestamptz - week * interval '7 days') n
       WHERE m.first <= m.last - week * interval '7 days' AND $1::timestamptz - m.last < interval '7 days') w
     CROSS JOIN LATERAL (
       SELECT count(*) FILTER (WHERE bad AND NOT good_since)::int AS unreadable FROM (
         SELECT r.reports = 0 AND NOT r.only_a_test AND jsonb_array_length(r.problems) > 0
             -- Read well: it says that a payment is going back, and is told there.
             AND NOT r.problems @? '$[*].back' AS bad,
           bool_or(r.reports > 0 OR r.only_a_test OR jsonb_array_length(r.problems) = 0)
             OVER (ORDER BY n.received_at DESC, n.id DESC) AS good_since
         FROM (SELECT id, received_at FROM notice WHERE connection_id = c.id AND trust <> 'confirmed'
           ORDER BY received_at DESC, id DESC LIMIT 100) n
         JOIN LATERAL (SELECT * FROM notice_read WHERE notice_id = n.id ORDER BY id DESC LIMIT 1) r
           ON true) newest) u
     CROSS JOIN LATERAL (SELECT max(at) FILTER (WHERE action = 'message.bad_signature') AS bad_signature,
         max(at) FILTER (WHERE action = 'message.key_not_opened') AS key_not_opened
       FROM event WHERE subject_id = c.id AND action IN ('message.bad_signature', 'message.key_not_opened')) e
     CROSS JOIN LATERAL (
       SELECT count(*)::int AS untold FROM evidence x
       WHERE x.connection_id = c.id AND x.kind = 'payment' AND x.trust = 'confirmed'
         AND x.occurred_at > greatest(a.created_at, (SELECT max(occurred_at) FROM evidence
           WHERE connection_id = c.id AND kind = 'payment' AND trust <> 'confirmed'))
         -- A message may still be on its way.
         AND x.recorded_at < $1::timestamptz - interval '10 minutes') p
     CROSS JOIN LATERAL (
       -- Orders placed since this address was made that no message told us of.
       SELECT count(*)::int AS untold FROM order_from f WHERE f.connection_id = c.id
         AND NOT EXISTS (SELECT 1 FROM order_arrival y JOIN notice n ON n.id = y.notice_id
           WHERE y.connection_id = c.id AND y.record_id = f.record_id AND n.trust <> 'confirmed')
         AND (SELECT created_at FROM customer_order WHERE id = f.order_id)
           > greatest(a.created_at, (SELECT max(received_at) FROM notice
             WHERE connection_id = c.id AND trust <> 'confirmed'))
         AND (SELECT created_at FROM customer_order WHERE id = f.order_id)
           < $1::timestamptz - interval '10 minutes') s
     WHERE c.disabled_at IS NULL AND (a.id IS NOT NULL OR b.connection_id IS NOT NULL OR c.takes_orders)
     ORDER BY c.label, c.id`,
    [now],
  );
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    connector: r.connector,
    facts: {
      last: r.last?.getTime(),
      before: r.before,
      unreadable: r.unreadable,
      badSignature: r.bad_signature?.getTime(),
      keyNotOpened: r.key_not_opened?.getTime(),
      untold: r.untold,
      lookup: r.lookup ?? undefined,
      ...(r.mail && { mail: true }),
      ...(r.stuck && { stuck: r.stuck }),
    },
  }));
}
