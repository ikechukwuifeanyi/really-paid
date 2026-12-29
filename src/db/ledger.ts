import type { Pool } from "pg";
import type { Trust } from "../core/joining.ts";
import { readMoney } from "../core/money.ts";
import { COUNTED, PAGE } from "../core/pages.ts";
import type { When } from "../core/when.ts";

export type PaymentLine = {
  id: string;
  amount: bigint;
  sentBack: bigint;
  currency: string;
  trust: Trust;
  reports: number;
  when: When;
  payer: string | null;
  /** What the surest source wrote about it. */
  words: string | null;
};
type Span = { occurred_at: Date; occurred_until: Date | null };
const whenOf = ({ occurred_at, occurred_until }: Span): When => ({
  from: occurred_at.getTime(),
  to: (occurred_until ?? occurred_at).getTime(),
});

// An exact time says more than a date, so it is shown when any report gives one.
const LINE = `
  SELECT n.id, n.amount_minor, n.reversed_minor, n.currency, n.trust, n.evidence_count,
         n.occurred_at AS first_at, d.occurred_at, d.occurred_until,
         (SELECT e.payer FROM payment_evidence pe JOIN evidence e ON e.id = pe.evidence_id
          WHERE pe.payment_id = n.id AND pe.undone_at IS NULL AND e.payer IS NOT NULL
          ORDER BY e.trust DESC, e.id LIMIT 1) AS payer,
         (SELECT e.words FROM payment_evidence pe JOIN evidence e ON e.id = pe.evidence_id
          WHERE pe.payment_id = n.id AND pe.undone_at IS NULL AND e.words IS NOT NULL
          ORDER BY e.trust DESC, e.id LIMIT 1) AS words
  FROM chosen n CROSS JOIN LATERAL (
    SELECT e.occurred_at, e.occurred_until FROM payment_evidence pe JOIN evidence e ON e.id = pe.evidence_id
    WHERE pe.payment_id = n.id AND pe.undone_at IS NULL
    ORDER BY e.occurred_until IS NULL DESC, e.trust DESC, e.id LIMIT 1) d
  ORDER BY n.occurred_at DESC, n.id DESC`;
type LineRow = Span & {
  id: string;
  amount_minor: string;
  reversed_minor: string;
  currency: string;
  trust: Trust;
  evidence_count: number;
  first_at: Date;
  payer: string | null;
  words: string | null;
};
const toLine = (r: LineRow): PaymentLine => ({
  id: r.id,
  amount: BigInt(r.amount_minor),
  sentBack: BigInt(r.reversed_minor),
  currency: r.currency,
  trust: r.trust,
  reports: r.evidence_count,
  when: whenOf(r),
  payer: r.payer,
  words: r.words,
});

/** Which payments to list. Anything left out lists all of them. */
export type PaymentFilter = { sure?: Trust; find?: string };

/** `%` and `_` in what someone looks for are only signs. */
export const anywhere = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;

/**
 * Newest first, in pages. A payment stands where its first report does, so walking the reports by time
 * finds one page without adding up every payment.
 */
export async function listPayments(
  pool: Pool,
  page = 1,
  most = PAGE,
  { sure, find = "" }: PaymentFilter = {},
): Promise<{ payments: PaymentLine[]; total: number }> {
  const wanted = find.trim();
  const amount = wanted ? readMoney(wanted, "NGN") : undefined;
  const which = `FROM evidence e
     JOIN payment_evidence pe ON pe.evidence_id = e.id AND pe.undone_at IS NULL
     WHERE e.kind = 'payment'
       AND NOT EXISTS (SELECT 1 FROM payment_evidence o JOIN evidence f ON f.id = o.evidence_id
         WHERE o.payment_id = pe.payment_id AND o.undone_at IS NULL
           AND (f.occurred_at, f.id) < (e.occurred_at, e.id))
       AND ($1::text IS NULL OR $1 = (SELECT max(f.trust)::text FROM payment_evidence o
         JOIN evidence f ON f.id = o.evidence_id
         WHERE o.payment_id = pe.payment_id AND o.undone_at IS NULL))
       AND ($2::text IS NULL OR EXISTS (SELECT 1 FROM payment_evidence o
         JOIN evidence f ON f.id = o.evidence_id
         WHERE o.payment_id = pe.payment_id AND o.undone_at IS NULL
           AND (f.payer ILIKE $2 OR f.words ILIKE $2 OR f.amount_minor = $3
             OR EXISTS (SELECT 1 FROM evidence_reference r
               WHERE r.evidence_id = f.id AND r.value ILIKE $2))))`;
  const filter = [
    sure ?? null,
    wanted ? anywhere(wanted) : null,
    amount?.ok ? String(amount.money.minor) : null,
  ];
  const [{ rows }, total] = await Promise.all([
    pool.query<{ payment_id: string }>(
      `SELECT pe.payment_id ${which}
       ORDER BY e.occurred_at DESC, pe.payment_id DESC LIMIT $4 OFFSET $5`,
      [...filter, most, (page - 1) * most],
    ),
    // Without a filter every payment that still has a report counts, which is quicker to say.
    sure || wanted
      ? counted(pool, `SELECT 1 ${which}`, filter)
      : counted(
          pool,
          `SELECT 1 FROM payment p WHERE EXISTS (SELECT 1 FROM payment_evidence o
             JOIN evidence e ON e.id = o.evidence_id AND e.kind = 'payment'
             WHERE o.payment_id = p.id AND o.undone_at IS NULL)`,
          [],
        ),
  ]);
  return {
    payments: await findPayments(
      pool,
      rows.map((r) => r.payment_id),
    ),
    total,
  };
}

/** How many there are, or one more than is ever counted. */
export const counted = async (pool: Pool, which: string, filter: unknown[]): Promise<number> =>
  (
    await pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM (${which} LIMIT ${COUNTED + 1}) found`,
      filter,
    )
  ).rows[0]?.n ?? 0;

export const findPayments = async (pool: Pool, ids: string[]): Promise<PaymentLine[]> =>
  (
    await pool.query<LineRow>(
      `WITH chosen AS (SELECT * FROM payment_now WHERE id = ANY($1)) ${LINE}`,
      [ids],
    )
  ).rows.map(toLine);

export type Report = {
  id: string;
  connection: string;
  /** What kind of connection it is. */
  connector: string;
  trust: Trust;
  amount: bigint;
  fee: bigint | undefined;
  currency: string;
  when: When;
  arrived: Date;
  account: string | null;
  payer: string | null;
  words: string | null;
  references: string[];
  /** The payment it is on now. */
  payment: string | null;
  state: "counted" | "waiting" | "set aside" | "replaced";
};

export const findReports = async (pool: Pool, ids: string[]): Promise<Report[]> =>
  (
    await pool.query<
      Span & {
        id: string;
        label: string;
        connector: string;
        trust: Trust;
        amount_minor: string;
        fee_minor: string | null;
        currency: string;
        received_at: Date;
        account: string | null;
        payer: string | null;
        words: string | null;
        refs: string[];
        payment_id: string | null;
        state: Report["state"];
      }
    >(
      `SELECT e.id, c.label, c.connector, e.trust, e.amount_minor, e.fee_minor, e.currency, e.occurred_at,
         e.occurred_until, n.received_at, e.account, e.payer, e.words, pe.payment_id,
         ARRAY(SELECT value FROM evidence_reference WHERE evidence_id = e.id ORDER BY value) AS refs,
         CASE WHEN pe.payment_id IS NOT NULL THEN 'counted'
              WHEN EXISTS (SELECT 1 FROM evidence_waiting w WHERE w.id = e.id) THEN 'waiting'
              WHEN (SELECT aside FROM evidence_aside a WHERE a.evidence_id = e.id ORDER BY a.id DESC LIMIT 1)
                THEN 'set aside'
              ELSE 'replaced' END AS state
       FROM evidence e
       JOIN connection c ON c.id = e.connection_id
       JOIN notice n ON n.id = e.notice_id
       LEFT JOIN payment_evidence pe ON pe.evidence_id = e.id AND pe.undone_at IS NULL
       WHERE e.id = ANY($1) AND e.kind = 'payment'
       ORDER BY e.trust DESC, e.occurred_at, e.id`,
      [ids],
    )
  ).rows.map((r) => ({
    id: r.id,
    connection: r.label,
    connector: r.connector,
    trust: r.trust,
    amount: BigInt(r.amount_minor),
    fee: r.fee_minor === null ? undefined : BigInt(r.fee_minor),
    currency: r.currency,
    when: whenOf(r),
    arrived: r.received_at,
    account: r.account,
    payer: r.payer,
    words: r.words,
    references: r.refs,
    payment: r.payment_id,
    state: r.state,
  }));

export type Join = {
  evidence: string;
  reason: string;
  /** Empty when a rule did it. */
  by: string | null;
  at: Date;
  undoneBy: string | null;
  undoneAt: Date | null;
};

const PERSON = (column: string) =>
  `(SELECT name FROM person WHERE 'person:' || person.id = ${column})`;

export async function openPayment(pool: Pool, id: string) {
  const [payment] = await findPayments(pool, [id]);
  if (!payment) return undefined;
  const { rows: joins } = await pool.query<Join>(
    `SELECT evidence_id AS evidence, reason, ${PERSON("joined_by")} AS by, joined_at AS at,
       ${PERSON("undone_by")} AS "undoneBy", undone_at AS "undoneAt"
     FROM payment_evidence WHERE payment_id = $1 ORDER BY joined_at, evidence_id`,
    [id],
  );
  const reports = await findReports(pool, [...new Set(joins.map((j) => j.evidence))]);
  return { payment, joins, reports };
}

/** Oldest first: it has waited longest. */
export async function listWaiting(pool: Pool, most = 50) {
  const { rows } = await pool.query<{ id: string; total: number }>(
    `SELECT id, count(*) OVER ()::int AS total FROM evidence_waiting ORDER BY occurred_at, id LIMIT $1`,
    [most],
  );
  const reports = await findReports(
    pool,
    rows.map((r) => r.id),
  );
  const at = (r: Report) => rows.findIndex(({ id }) => id === r.id);
  return { reports: reports.sort((a, b) => at(a) - at(b)), total: rows[0]?.total ?? 0 };
}

export async function listSetAside(
  pool: Pool,
  page = 1,
  most = PAGE,
): Promise<{ reports: Report[]; total: number }> {
  const { rows } = await pool.query<{ evidence_id: string; total: number }>(
    `SELECT evidence_id, count(*) OVER ()::int AS total FROM (
       SELECT DISTINCT ON (evidence_id) evidence_id, aside, id FROM evidence_aside
       ORDER BY evidence_id, id DESC) newest
     WHERE aside ORDER BY id DESC LIMIT $1 OFFSET $2`,
    [most, (page - 1) * most],
  );
  const reports = await findReports(
    pool,
    rows.map((r) => r.evidence_id),
  );
  return {
    reports: reports.filter(({ state }) => state === "set aside"),
    total: rows[0]?.total ?? 0,
  };
}
