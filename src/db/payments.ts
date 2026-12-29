import type { Pool, PoolClient } from "pg";
import type { Incoming } from "../core/arriving.ts";
import {
  amountsRuleOut,
  cleanReference,
  type Decision,
  decide,
  type Fact,
  judges,
  otherAmount,
  type Reference,
} from "../core/joining.ts";
import { saveArrivals } from "./arrivals.ts";
import { inTransaction, record } from "./people.ts";
import { removeCustomer } from "./removing.ts";

// Joining looks at everything nearby before it decides, so two joins at once could each miss the
// other's money. One at a time is quick enough for one business, and can't be got wrong.
const JOINING_LOCK = 7_265_618;
const RULE = "rule";
const DAY = 86_400_000;
const WINDOW = 4 * DAY; // the rules look three days either way, and a date covers one more

export type NewEvidence = {
  record: string;
  kind: "payment" | "reversal" | "settlement";
  part?: string | undefined;
  amount: bigint;
  fee?: bigint | undefined;
  currency: string;
  from: number;
  to: number;
  references: Reference[];
  account?: string | undefined;
  payer?: string | undefined;
  words?: string | undefined;
  includes?:
    | {
        kind: "payment" | "reversal";
        record: string;
        part?: string | undefined;
        amount: bigint;
        fee?: bigint | undefined;
      }[]
    | undefined;
};
export type Problem = { line?: number | undefined; why: string; back?: string | undefined };

/** A fact, where it stands now, and whether a person has already spoken about it. */
type Row = Fact & {
  record: string;
  payment: string | undefined;
  undone: boolean;
  /** Set aside, or a weaker report of the same record was. Only a person may count it now. */
  aside: "this" | "its record" | undefined;
};

/** One at a time: whatever changes what a payment is, or what it is for. */
export const joining = <T>(pool: Pool, work: (client: PoolClient) => Promise<T>) =>
  inTransaction(pool, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock($1)", [JOINING_LOCK]);
    return work(client);
  });

/** Saves what one notice said, and joins it. All of it happens, or none. Reading twice does nothing. */
export const saveReading = (
  pool: Pool,
  noticeId: string,
  formatId: string | null,
  given: NewEvidence[],
  found: Problem[],
  orders: Incoming[] = [],
): Promise<boolean> =>
  joining(pool, async (client) => {
    // Asked again under the lock: another worker, or a newer format, may have come first.
    const { rows } = await client.query<{ connection_id: string; trust: Fact["trust"] }>(
      `SELECT connection_id, trust FROM notice_unread
       WHERE id = $1 AND format_id IS NOT DISTINCT FROM $2`,
      [noticeId, formatId],
    );
    const [notice] = rows;
    if (!notice) return false;

    const away = await removedOf(client, notice.connection_id, given);
    const { fresh, problems, again } = await sift(
      client,
      notice,
      away.size ? given.map((one) => (away.has(one.record) ? nobody(one) : one)) : given,
    );
    const ids = await insertEvidence(client, noticeId, notice, fresh);
    await client.query(
      "INSERT INTO notice_read (notice_id, format_id, reports, problems) VALUES ($1, $2, $3, $4)",
      [
        noticeId,
        formatId,
        given.length + orders.length,
        JSON.stringify([...found, ...problems].slice(0, 1000)),
      ],
    );
    // After it is marked as read, or it would lose its fingerprint and be saved each time it comes.
    if (away.size)
      await removeCustomer(client, { originals: [noticeId] }, `connection:${notice.connection_id}`);
    const payments = new Set(ids.filter((_, i) => fresh[i]?.kind === "payment"));
    if (payments.size) {
      const book = await Book.around(client, [...payments], true);
      for (const row of book.rows)
        if (payments.has(row.id)) await book.arrive(row, again.has(row.record));
      await book.write();
    }
    await saveArrivals(client, { id: noticeId, connection_id: notice.connection_id }, orders);
    return true;
  });

type Notice = { connection_id: string; trust: Fact["trust"] };
const SURENESS = ["claimed", "reported", "confirmed"];

/** Which of these are of a customer who was removed. Told of again, they stay without a name. */
async function removedOf(client: PoolClient, connection: string, given: NewEvidence[]) {
  const { rows } = await client.query<{ record_id: string }>(
    "SELECT record_id FROM record_nameless WHERE connection_id = $1 AND record_id = ANY($2)",
    [connection, given.map(({ record }) => record)],
  );
  return new Set(rows.map((r) => r.record_id));
}
const nobody = (one: NewEvidence): NewEvidence => ({ ...one, payer: undefined, words: undefined });

/** Leaves out what this connection has already told us, as surely or more surely. */
async function sift(client: PoolClient, notice: Notice, given: NewEvidence[]) {
  const { rows } = await client.query<{
    record_id: string;
    kind: string;
    part: string | null;
    trust: string;
    amount_minor: string;
    currency: string;
  }>(
    `SELECT record_id, kind, part, trust, amount_minor, currency FROM evidence
     WHERE connection_id = $1 AND record_id = ANY($2)`,
    [notice.connection_id, given.map(({ record }) => record)],
  );
  const known = new Map<string, { sure: number; amount: bigint; currency: string }[]>();
  const key = (...of: [kind: string, id: string, part: string | null]) => JSON.stringify(of);
  const add = (at: string, sure: number, amount: bigint, currency: string) =>
    known.set(at, [...(known.get(at) ?? []), { sure, amount, currency }]);
  for (const r of rows)
    add(
      key(r.kind, r.record_id, r.part),
      SURENESS.indexOf(r.trust),
      BigInt(r.amount_minor),
      r.currency,
    );

  const sure = SURENESS.indexOf(notice.trust);
  const problems: Problem[] = [];
  const fresh = given.filter((report) => {
    const at = key(report.kind, report.record, report.part ?? null);
    const before = (known.get(at) ?? []).filter((k) => k.sure >= sure);
    if (!before.length) {
      add(at, sure, report.amount, report.currency);
      return true;
    }
    // Only a source as sure as the first one is worth a warning; anyone can send a weaker one.
    if (before.some((k) => k.sure === sure && !same(k, report)))
      problems.push({ why: "a record came back with a different amount; the first one was kept" });
    return false;
  });
  return { fresh, problems, again: new Set(rows.map((r) => r.record_id)) };
}
const same = (a: { amount: bigint; currency: string }, b: { amount: bigint; currency: string }) =>
  a.amount === b.amount && a.currency === b.currency;

async function insertEvidence(
  client: PoolClient,
  noticeId: string,
  notice: Notice,
  given: NewEvidence[],
): Promise<string[]> {
  const ids = await newIds(client, given.length);
  const at = (ms: number) => new Date(ms).toISOString();
  await bulk(
    client,
    given.map((e, i) => ({
      id: ids[i],
      record_id: e.record,
      kind: e.kind,
      part: e.part ?? null,
      amount_minor: String(e.amount),
      fee_minor: e.fee === undefined ? null : String(e.fee),
      currency: e.currency,
      occurred_at: at(e.from),
      occurred_until: e.to > e.from ? at(e.to) : null,
      account: e.account || null,
      payer: e.payer || null,
      words: e.words || null,
    })),
    `INSERT INTO evidence (id, connection_id, notice_id, trust, record_id, kind, part, amount_minor,
       fee_minor, currency, occurred_at, occurred_until, account, payer, words)
     SELECT id, $2, $3, $4, record_id, kind, part, amount_minor, fee_minor, currency, occurred_at,
       occurred_until, account, payer, words
     FROM jsonb_to_recordset($1) AS r(id uuid, record_id text, kind evidence_kind, part text,
       amount_minor bigint, fee_minor bigint, currency text, occurred_at timestamptz,
       occurred_until timestamptz, account text, payer text, words text)`,
    [notice.connection_id, noticeId, notice.trust],
  );
  await bulk(
    client,
    given.flatMap((e, i) =>
      e.references.flatMap((r) => cleanReference(r) ?? []).map((r) => ({ id: ids[i], ...r })),
    ),
    `INSERT INTO evidence_reference (evidence_id, scheme, value)
     SELECT id, scheme, value FROM jsonb_to_recordset($1) AS r(id uuid, scheme text, value text)
     ON CONFLICT DO NOTHING`,
  );
  await bulk(
    client,
    given.flatMap((e, i) =>
      (e.includes ?? []).map((one) => ({
        settlement_id: ids[i],
        currency: e.currency,
        kind: one.kind,
        record_id: one.record,
        part: one.part ?? null,
        amount_minor: String(one.amount),
        fee_minor: one.fee === undefined ? null : String(one.fee),
      })),
    ),
    `INSERT INTO settlement_part (settlement_id, currency, kind, record_id, part, amount_minor, fee_minor)
     SELECT * FROM jsonb_to_recordset($1) AS r(settlement_id uuid, currency text, kind evidence_kind,
       record_id text, part text, amount_minor bigint, fee_minor bigint)
     ON CONFLICT DO NOTHING`,
  );
  return ids;
}

const newIds = async (client: PoolClient, count: number) =>
  (
    await client.query<{ id: string }>("SELECT uuidv7() AS id FROM generate_series(1, $1)", [count])
  ).rows.map(({ id }) => id);

async function bulk(client: PoolClient, rows: object[], sql: string, rest: unknown[] = []) {
  for (let i = 0; i < rows.length; i += 1000)
    await client.query(sql, [JSON.stringify(rows.slice(i, i + 1000)), ...rest]);
}

/** Everything near some evidence, held in memory while the rules decide, then written at once. */
class Book {
  readonly rows: Row[];
  readonly #client: PoolClient;
  /** Lines of the same message that the rules have not reached yet. */
  readonly #ahead: Set<Row>;
  readonly #waiting = new Set<Row>();
  readonly #byPayment = new Map<string, Row[]>();
  #ids: string[] = [];
  #payments: { id: string; amount: string; currency: string }[] = [];
  #joins: { payment: string; evidence: string; currency: string; by: string; reason: string }[] =
    [];

  private constructor(client: PoolClient, rows: Row[], arriving: Set<string>) {
    this.#client = client;
    this.rows = rows;
    this.#ahead = new Set(rows.filter(({ id }) => arriving.has(id)));
    for (const row of rows) {
      this.#place(row, row.payment);
      if (!row.payment && !this.#ahead.has(row)) this.#waiting.add(row);
    }
  }

  static async around(client: PoolClient, ids: string[], arriving = false): Promise<Book> {
    const { rows } = await client.query<Stored>(NEARBY, [ids, `${WINDOW} milliseconds`, RULE]);
    return new Book(client, rows.map(fromRow), new Set(arriving ? ids : []));
  }

  #place(row: Row, payment: string | undefined) {
    row.payment = payment;
    if (!payment) return;
    this.#waiting.delete(row);
    const facts = this.#byPayment.get(payment);
    if (facts) facts.push(row);
    else this.#byPayment.set(payment, [row]);
  }

  /**
   * The rules see only what could matter: a shared number, or near in time, from another source, and
   * with an amount that fits. Leaving out the rest changes no decision, and keeps large files quick.
   */
  decide(row: Row): Decision {
    const refs = new Set(row.references.map((r) => `${r.scheme} ${r.value}`));
    const shares = (other: Row) => other.references.some((r) => refs.has(`${r.scheme} ${r.value}`));
    const far = (other: Row) => other.from - row.to > WINDOW || row.from - other.to > WINDOW;
    const same = (other: Row) => other.connection === row.connection;
    const unlike = (other: Row) => same(other) || far(other) || amountsRuleOut(row, other);
    // One report settles it quickly. Several may disagree, and then not all of them have a say.
    const ruledOut = (facts: Row[]) =>
      facts.some(unlike) &&
      (facts.length === 1 ||
        facts.some(same) ||
        judges(row, facts).some(far) ||
        otherAmount(row, facts));
    const matters = (facts: Row[]) => !ruledOut(facts) || (refs.size > 0 && facts.some(shares));
    const payments: { payment: string; facts: Row[] }[] = [];
    for (const [payment, facts] of this.#byPayment)
      if (matters(facts)) payments.push({ payment, facts });
    const waiting: Row[] = [];
    for (const other of this.#waiting) if (other !== row && matters([other])) waiting.push(other);
    return decide(row, payments, waiting);
  }

  /** New evidence. A surer report of a record we already had takes the weaker one's place. */
  async arrive(row: Row, again: boolean): Promise<void> {
    this.#ahead.delete(row);
    if (!row.payment) this.#waiting.add(row);
    if (!again) {
      await this.settle(row);
      return;
    }
    const { rows } = await this.#client.query<{ id: string; amount: string; currency: string }>(
      `SELECT id, amount_minor AS amount, currency FROM evidence
       WHERE connection_id = $1 AND record_id = $2 AND kind = 'payment' AND id <> $3`,
      [row.connection, row.record, row.id],
    );
    for (const old of rows) {
      const { rows: live } = await this.#client.query<{ payment_id: string }>(
        "SELECT payment_id FROM payment_evidence WHERE evidence_id = $1 AND undone_at IS NULL",
        [old.id],
      );
      const payment = live[0]?.payment_id;
      if (!payment) continue;
      if (same({ amount: BigInt(old.amount), currency: old.currency }, row)) {
        this.join(row, payment, RULE, "the same record, from a surer report");
        return;
      }
      await this.#client.query(
        "UPDATE payment_evidence SET undone_by = $2, undone_at = now() WHERE evidence_id = $1 AND undone_at IS NULL",
        [old.id, RULE],
      );
      const left = (this.#byPayment.get(payment) ?? []).filter(({ id }) => id !== old.id);
      if (left.length) this.#byPayment.set(payment, left);
      else this.#byPayment.delete(payment);
    }
    await this.settle(row);
  }

  /** Follows the rules, unless a person has already said no to them about this record. */
  async settle(row: Row): Promise<boolean> {
    if (row.undone || row.aside) return false;
    const decision = this.decide(row);
    if (decision.do === "ask") return false;
    if (decision.do === "join") this.join(row, decision.payment, RULE, decision.reason);
    else await this.create(row, RULE, decision.reason);
    return true;
  }

  /** The reports here that still wait. */
  waiting = () => this.rows.filter(({ payment }) => !payment).map(({ id }) => id);

  join(row: Row, payment: string, by: string, reason: string) {
    this.#place(row, payment);
    this.#joins.push({ payment, evidence: row.id, currency: row.currency, by, reason });
  }

  async create(row: Row, by: string, reason: string) {
    if (!this.#ids.length) this.#ids = await newIds(this.#client, 500);
    const id = this.#ids.pop() as string;
    this.#payments.push({ id, amount: String(row.amount), currency: row.currency });
    this.join(row, id, by, reason);
  }

  async write() {
    await bulk(
      this.#client,
      this.#payments,
      `INSERT INTO payment (id, amount_minor, currency)
       SELECT id, amount, currency FROM jsonb_to_recordset($1) AS r(id uuid, amount bigint, currency text)`,
    );
    await bulk(
      this.#client,
      this.#joins,
      `INSERT INTO payment_evidence (payment_id, evidence_id, currency, joined_by, reason)
       SELECT payment, evidence, currency, by, reason
       FROM jsonb_to_recordset($1) AS r(payment uuid, evidence uuid, currency text, by text, reason text)`,
    );
  }
}

type Stored = {
  id: string;
  connection_id: string;
  record_id: string;
  trust: Fact["trust"];
  amount_minor: string;
  fee_minor: string | null;
  currency: string;
  occurred_at: Date;
  occurred_until: Date | null;
  account: string | null;
  payer: string | null;
  payment_id: string | null;
  refs: Reference[] | null;
  undone: boolean;
  aside: Row["aside"] | null;
};

const fromRow = (r: Stored): Row => ({
  id: r.id,
  connection: r.connection_id,
  record: r.record_id,
  trust: r.trust,
  amount: BigInt(r.amount_minor),
  fee: r.fee_minor === null ? undefined : BigInt(r.fee_minor),
  currency: r.currency,
  from: r.occurred_at.getTime(),
  to: (r.occurred_until ?? r.occurred_at).getTime(),
  references: r.refs ?? [],
  account: r.account ?? undefined,
  payer: r.payer ?? undefined,
  payment: r.payment_id ?? undefined,
  undone: r.undone,
  aside: r.aside ?? undefined,
});

const COLUMNS = `e.id, e.connection_id, e.record_id, e.trust, e.amount_minor, e.fee_minor, e.currency,
  e.occurred_at, e.occurred_until, e.account, e.payer, pe.payment_id,
  (SELECT jsonb_agg(jsonb_build_object('scheme', scheme, 'value', value))
     FROM evidence_reference WHERE evidence_id = e.id) AS refs,
  EXISTS (SELECT 1 FROM evidence s JOIN payment_evidence u ON u.evidence_id = s.id
     WHERE s.connection_id = e.connection_id AND s.record_id = e.record_id AND s.kind = 'payment'
       AND u.undone_by <> $3) AS undone,
  (SELECT CASE WHEN bool_or(s.id = e.id) THEN 'this' ELSE 'its record' END
     FROM evidence_aside a JOIN evidence s ON s.id = a.evidence_id
     WHERE s.connection_id = e.connection_id AND s.record_id = e.record_id AND s.kind = 'payment'
     HAVING count(*) > 0) AS aside`;
const STANDS = `(pe.payment_id IS NOT NULL
  OR EXISTS (SELECT 1 FROM evidence_waiting w WHERE w.id = e.id))`;

/** $1 evidence, $2 how far either side to look, $3 the name used when a rule acts. */
const NEARBY = `
  WITH given AS (SELECT * FROM evidence WHERE id = ANY($1)),
  span AS (SELECT min(occurred_at) - $2::interval AS a,
                  max(coalesce(occurred_until, occurred_at)) + $2::interval AS b FROM given),
  close AS (
    SELECT e.id FROM evidence e, span WHERE e.kind = 'payment' AND e.occurred_at BETWEEN span.a AND span.b
      AND e.currency IN (SELECT currency FROM given)
    UNION
    SELECT r.evidence_id FROM evidence_reference r
      JOIN evidence_reference g ON g.scheme = r.scheme AND g.value = r.value
      WHERE g.evidence_id = ANY($1)),
  -- With one report of a payment, the rules need all of them.
  wanted AS (
    SELECT id FROM close
    UNION
    SELECT o.evidence_id FROM close c
      JOIN payment_evidence m ON m.evidence_id = c.id AND m.undone_at IS NULL
      JOIN payment_evidence o ON o.payment_id = m.payment_id AND o.undone_at IS NULL)
  SELECT ${COLUMNS} FROM wanted w JOIN evidence e ON e.id = w.id
  LEFT JOIN payment_evidence pe ON pe.evidence_id = e.id AND pe.undone_at IS NULL
  WHERE e.kind = 'payment' AND ${STANDS}
  ORDER BY e.id`;

export type Answer = { same: string } | "other money";

/**
 * A person says which money a waiting report is about. Refused when it no longer waits, or when the
 * payment is not one the rules would offer: the page they saw may be old.
 */
export const answer = (pool: Pool, evidenceId: string, given: Answer, actor: string) =>
  joining(pool, async (client) => {
    const book = await Book.around(client, [evidenceId]);
    const row = book.rows.find(({ id }) => id === evidenceId);
    if (!row || row.payment) return false;
    if (given === "other money") await book.create(row, actor, "they said it is a new payment");
    else {
      if (!offered(book.decide(row)).includes(given.same)) return false;
      book.join(row, given.same, actor, "they said it is the same money");
    }
    await book.write();
    await settleAgain(client, book.waiting());
    await record(client, actor, "evidence.answered", evidenceId);
    return true;
  });

/**
 * One answer may settle what else was waiting. Each round loads everything near the reports it may
 * settle: one at the edge of an earlier look could be the same money as something not loaded there.
 */
async function settleAgain(client: PoolClient, ids: string[]) {
  for (let ask = ids; ask.length; ) {
    const book = await Book.around(client, ask);
    const mine = new Set(ask);
    let settled = false;
    for (const row of book.rows)
      if (mine.has(row.id) && !row.payment && (await book.settle(row))) settled = true;
    await book.write();
    ask = settled ? book.waiting() : [];
  }
}

const offered = (decision: Decision) =>
  decision.do === "ask" ? decision.payments : decision.do === "join" ? [decision.payment] : [];

export type Question = { payments: string[]; waiting: string[]; reason: string };

/** Why a report waits, and what it could be about. Undefined when it doesn't wait. */
export const question = (pool: Pool, evidenceId: string): Promise<Question | undefined> =>
  inTransaction(pool, async (client) => {
    const book = await Book.around(client, [evidenceId]);
    const row = book.rows.find(({ id }) => id === evidenceId);
    if (!row || row.payment) return undefined;
    const decision = book.decide(row);
    return {
      payments: offered(decision),
      waiting: decision.do === "ask" ? decision.waiting : [],
      reason: row.undone
        ? "someone separated it from another payment"
        : row.aside === "this"
          ? "someone brought it back"
          : row.aside
            ? "someone set this aside before"
            : decision.reason,
    };
  });

/** Stops a waiting report from ever counting, until someone brings it back. It is never deleted. */
export const setAside = (pool: Pool, evidenceId: string, actor: string) =>
  joining(pool, async (client) => {
    // Found while it still waits: afterwards, nothing near it would be loaded.
    const near = await Book.around(client, [evidenceId]);
    const row = near.rows.find(({ id }) => id === evidenceId);
    if (!row || row.payment) return false;
    await sayAside(client, evidenceId, true, actor);
    // It no longer holds back the others.
    await settleAgain(
      client,
      near.waiting().filter((id) => id !== evidenceId),
    );
    return true;
  });

/** It waits for a person again. No rule decides for them. */
export const bringBack = (pool: Pool, evidenceId: string, actor: string) =>
  joining(pool, async (client) => {
    const { rows } = await client.query<{ aside: boolean }>(
      "SELECT aside FROM evidence_aside WHERE evidence_id = $1 ORDER BY id DESC LIMIT 1",
      [evidenceId],
    );
    if (!rows[0]?.aside) return false;
    await sayAside(client, evidenceId, false, actor);
    return true;
  });

async function sayAside(client: PoolClient, evidenceId: string, aside: boolean, actor: string) {
  await client.query(
    "INSERT INTO evidence_aside (evidence_id, aside, said_by) VALUES ($1, $2, $3)",
    [evidenceId, aside, actor],
  );
  await record(client, actor, aside ? "evidence.set_aside" : "evidence.brought_back", evidenceId);
}

/**
 * Takes a report off its payment. It then waits for a person, and no rule puts it back. A weaker
 * report of the same record goes with it, or one record could count on two payments.
 */
export const undoJoin = (pool: Pool, evidenceId: string, actor: string) =>
  joining(pool, async (client) => {
    const { rowCount } = await client.query(
      `UPDATE payment_evidence pe SET undone_by = $2, undone_at = now()
       FROM evidence e, evidence given, payment_evidence live
       WHERE given.id = $1 AND live.evidence_id = given.id AND live.undone_at IS NULL
         AND e.connection_id = given.connection_id AND e.record_id = given.record_id
         AND e.kind = given.kind AND e.trust <= given.trust
         AND pe.evidence_id = e.id AND pe.payment_id = live.payment_id AND pe.undone_at IS NULL`,
      [evidenceId, actor],
    );
    if (rowCount) await record(client, actor, "evidence.undone", evidenceId);
    return Boolean(rowCount);
  });
