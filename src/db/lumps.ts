import type { Pool } from "pg";
import type { When } from "../core/when.ts";

/** A lump sum a provider paid out, what it was made of, and whether the bank shows it. */
export type Lump = {
  id: string;
  amount: bigint;
  currency: string;
  when: When;
  payments: number;
  paid: bigint;
  fees: bigint;
  sentBack: bigint;
  /** What the parts don't explain. Zero when payments − fees − refunds is the amount. */
  unexplained: bigint;
  bank: "arrived" | "several fit" | "not seen";
  bankAt: Date | undefined;
  /** A customer's payment of this very amount, from the bank. It may be this money, counted twice. */
  alsoCounted: string | undefined;
};

// A bank shows it the same day or some days later: weekends and holidays are in between.
const NEAR = (one: string, other: string) =>
  `${one}.occurred_at >= ${other}.occurred_at - interval '1 day' AND ${one}.occurred_at < ${other}.occurred_at + interval '6 days'`;

/** The newest, or one of them, or all that may be counted twice, however old. */
export const listLumps = async (
  pool: Pool,
  connection: string,
  only?: string,
  twice = false,
): Promise<Lump[]> =>
  (
    await pool.query<{
      id: string;
      amount_minor: string;
      currency: string;
      occurred_at: Date;
      occurred_until: Date | null;
      payments: number;
      paid: string;
      fees: string;
      back: string;
      lines: number;
      rivals: number;
      bank_at: Date | null;
      counted: string | null;
    }>(
      `SELECT s.id, s.amount_minor, s.currency, s.occurred_at, s.occurred_until,
         p.payments, p.paid, p.fees, p.back, b.lines, b.bank_at, r.rivals, t.counted
       FROM evidence s
       CROSS JOIN LATERAL (
         SELECT (SELECT pe.payment_id FROM evidence e
          JOIN payment_evidence pe ON pe.evidence_id = e.id AND pe.undone_at IS NULL
          WHERE e.kind = 'payment' AND e.trust = 'confirmed' AND e.connection_id <> s.connection_id
            AND e.currency = s.currency AND e.amount_minor = s.amount_minor AND ${NEAR("e", "s")}
            AND NOT EXISTS (SELECT 1 FROM event WHERE subject_id = pe.payment_id
              AND action = 'payment.not_a_lump')
          ORDER BY e.occurred_at, e.id LIMIT 1) AS counted) t
       CROSS JOIN LATERAL (
         SELECT count(*) FILTER (WHERE kind = 'payment')::int AS payments,
           coalesce(sum(amount_minor) FILTER (WHERE kind = 'payment'), 0)::bigint AS paid,
           coalesce(sum(fee_minor), 0)::bigint AS fees,
           coalesce(sum(amount_minor) FILTER (WHERE kind = 'reversal'), 0)::bigint AS back
         FROM settlement_part WHERE settlement_id = s.id) p
       CROSS JOIN LATERAL (
         SELECT count(*)::int AS lines, min(e.occurred_at) AS bank_at FROM evidence e
         WHERE e.kind = 'settlement' AND e.connection_id <> s.connection_id
           AND e.currency = s.currency AND e.amount_minor = s.amount_minor AND ${NEAR("e", "s")}
           AND NOT EXISTS (SELECT 1 FROM settlement_part x WHERE x.settlement_id = e.id)) b
       CROSS JOIN LATERAL (
         SELECT count(*)::int AS rivals FROM evidence e
         WHERE e.kind = 'settlement' AND e.id <> s.id AND e.currency = s.currency
           AND e.amount_minor = s.amount_minor
           AND abs(extract(epoch FROM e.occurred_at - s.occurred_at)) < 7 * 86400
           AND EXISTS (SELECT 1 FROM settlement_part x WHERE x.settlement_id = e.id)) r
       WHERE s.connection_id = $1 AND s.kind = 'settlement' AND ($2::uuid IS NULL OR s.id = $2)
         AND (t.counted IS NOT NULL OR NOT $3)
       ORDER BY s.occurred_at DESC, s.id DESC LIMIT CASE WHEN $3 THEN NULL ELSE 30 END`,
      [connection, only ?? null, twice],
    )
  ).rows.map((r) => {
    const [amount, paid, fees, sentBack] = [r.amount_minor, r.paid, r.fees, r.back].map(BigInt) as [
      bigint,
      bigint,
      bigint,
      bigint,
    ];
    return {
      id: r.id,
      amount,
      currency: r.currency,
      when: {
        from: r.occurred_at.getTime(),
        to: (r.occurred_until ?? r.occurred_at).getTime(),
      },
      payments: r.payments,
      paid,
      fees,
      sentBack,
      unexplained: amount - (paid - fees - sentBack),
      // Two equal lump sums and one bank line: it could be either, so neither is said to have come.
      bank: !r.lines ? "not seen" : r.lines === 1 && !r.rivals ? "arrived" : "several fit",
      bankAt: r.lines === 1 && !r.rivals ? (r.bank_at ?? undefined) : undefined,
      alsoCounted: r.counted ?? undefined,
    };
  });

export type LumpPart = {
  kind: "payment" | "reversal";
  record: string;
  amount: bigint;
  fee: bigint | undefined;
  /** Our payment for it, when we have it. */
  payment: string | undefined;
  payer: string | undefined;
};

export const lumpParts = async (pool: Pool, lump: string, most = 500): Promise<LumpPart[]> =>
  (
    await pool.query<{
      kind: LumpPart["kind"];
      record_id: string;
      amount_minor: string;
      fee_minor: string | null;
      payment_id: string | null;
      payer: string | null;
    }>(
      `SELECT x.kind, x.record_id, x.amount_minor, x.fee_minor, m.payment_id, m.payer
       FROM settlement_part x JOIN evidence s ON s.id = x.settlement_id
       LEFT JOIN LATERAL (
         SELECT pe.payment_id, e.payer FROM evidence e
         JOIN payment_evidence pe ON pe.evidence_id = e.id AND pe.undone_at IS NULL
         WHERE e.connection_id = s.connection_id AND e.record_id = x.record_id AND e.kind = 'payment'
         ORDER BY e.trust DESC LIMIT 1) m ON true
       WHERE x.settlement_id = $1 ORDER BY x.kind, x.id LIMIT $2`,
      [lump, most],
    )
  ).rows.map((r) => ({
    kind: r.kind,
    record: r.record_id,
    amount: BigInt(r.amount_minor),
    fee: r.fee_minor === null ? undefined : BigInt(r.fee_minor),
    payment: r.payment_id ?? undefined,
    payer: r.payer ?? undefined,
  }));
