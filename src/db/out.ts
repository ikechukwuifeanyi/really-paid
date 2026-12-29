import type { Pool, PoolClient } from "pg";
import { waitAfter } from "../core/alerts.ts";
import type { OrderOut, Placed } from "../core/going.ts";
import { inTransaction, record } from "./people.ts";

/** Longer than one try can take, so that a program that was killed has surely stopped writing. */
const LEASE = "5 minutes";
/** Turned on, and set up. */
const READY = `c.takes_orders AND c.disabled_at IS NULL AND EXISTS
  (SELECT 1 FROM connection_key k WHERE k.connection_id = c.id AND k.removed_at IS NULL)`;
/** Is this version still what the order says? */
const STANDS = `(SELECT v.version = o.version AND NOT v.cancelled FROM order_version v
  WHERE v.order_id = o.order_id ORDER BY v.version DESC LIMIT 1)`;

/** Our mark on an order there. It holds our number for people, and a part of its id for certainty. */
export const referenceOf = (number: string, version: number, id: string) =>
  `RP-${number}-${version}-${id.slice(-8)}`;

/** The places that approved orders go to by themselves. */
export const listPlaces = async (pool: Pool) =>
  (
    await pool.query<{ id: string; connector: string; label: string }>(
      `SELECT c.id, c.connector, c.label FROM connection c WHERE ${READY} ORDER BY c.label, c.id`,
    )
  ).rows;

/** Part of approving: the approval and the instruction to write are saved together. */
export const goesOut = (client: PoolClient, order: string, version: number) =>
  client.query(
    `INSERT INTO order_out (order_id, version, connection_id)
     SELECT $1, $2, c.id FROM connection c WHERE ${READY} ON CONFLICT DO NOTHING`,
    [order, version],
  );

export type Taken = {
  connection: string;
  id: string;
  version: number;
  /** This one counted. */
  tries: number;
  /** An earlier try may have written it. */
  unsure: boolean;
  /** It was changed or cancelled since, so it must not be written any more. */
  stands: boolean;
  order: OrderOut;
};
/** Takes the next order for this place, if one is due. Two programs never hold the same one. */
export async function takeNext(pool: Pool, connection: string): Promise<Taken | undefined> {
  const { rows } = await pool.query<Omit<Taken, "connection" | "order">>(
    `UPDATE order_out o SET tries = o.tries + 1, next_at = now() + interval '${LEASE}'
     FROM connection c WHERE c.id = $1 AND ${READY}
       AND (o.order_id, o.version, o.connection_id) = (
         SELECT w.order_id, w.version, w.connection_id FROM order_out w
         WHERE w.connection_id = $1 AND w.state = 'waiting' AND w.next_at <= now()
           -- A change waits until it is known what became of the version before it.
           AND NOT EXISTS (SELECT 1 FROM order_out e WHERE e.order_id = w.order_id
             AND e.connection_id = w.connection_id AND e.version < w.version AND e.state = 'waiting')
         ORDER BY w.next_at, w.made_at, w.order_id LIMIT 1 FOR UPDATE SKIP LOCKED)
     RETURNING o.order_id AS id, o.version, o.tries, o.unsure, ${STANDS} AS stands`,
    [connection],
  );
  const [taken] = rows;
  if (!taken) return undefined;
  return { connection, ...taken, order: await orderOut(pool, connection, taken.id, taken.version) };
}

async function orderOut(pool: Pool, place: string, id: string, version: number) {
  const { rows } = await pool.query<{
    number: string;
    customer: string;
    note: string | null;
    currency: string;
    total: string;
    at: Date;
    by: string | null;
    before: number | null;
    lines: Record<"what" | "milli" | "price" | "amount", string>[];
  }>(
    `SELECT o.number, v.customer, v.note, v.currency, v.total_minor AS total, a.approved_at AS at,
       (SELECT name FROM person WHERE 'person:' || person.id = a.approved_by) AS by,
       (SELECT max(e.version) FROM order_out e WHERE e.order_id = o.id AND e.connection_id = $3
         AND e.version < $2 AND e.state = 'there') AS before,
       (SELECT json_agg(json_build_object('what', what, 'milli', quantity_milli::text,
           'price', price_minor::text, 'amount', amount_minor::text) ORDER BY place)
         FROM order_line WHERE version_id = v.id) AS lines
     FROM customer_order o JOIN order_version v ON v.order_id = o.id AND v.version = $2
     JOIN order_approval a ON a.order_id = o.id AND a.version = $2 WHERE o.id = $1`,
    [id, version, place],
  );
  const [row] = rows;
  if (!row) throw new Error("an approved order is missing");
  return {
    reference: referenceOf(row.number, version, id),
    number: String(row.number),
    ...(row.before && { replaces: referenceOf(row.number, row.before, id) }),
    approvedAt: row.at,
    ...(row.by && { approvedBy: row.by }),
    customer: row.customer,
    ...(row.note && { note: row.note }),
    currency: row.currency,
    total: BigInt(row.total),
    lines: row.lines.map(({ what, milli, price, amount }) => ({
      ...{ what, milli: BigInt(milli), price: BigInt(price), amount: BigInt(amount) },
    })),
  } satisfies OrderOut;
}

const one = ({ id, version, connection }: Pick<Taken, "id" | "version" | "connection">) => [
  id,
  version,
  connection,
];
const THIS = "WHERE order_id = $1 AND version = $2 AND connection_id = $3 AND state = 'waiting'";

/** Said before the write starts. If the program is killed from here on, the next try looks first. */
export const maybeThere = async (pool: Pool, taken: Taken) =>
  Boolean(
    (
      await pool.query(
        `UPDATE order_out o SET unsure = true ${THIS} AND ${STANDS} AND EXISTS
           (SELECT 1 FROM connection c WHERE c.id = $3 AND ${READY})`,
        one(taken),
      )
    ).rowCount,
  );

export const isThere = (pool: Pool, taken: Taken, { name, total }: Placed) =>
  pool.query(
    `UPDATE order_out SET state = 'there', name = $4, total_minor = $5, problem = NULL, unsure = false,
       done_at = now() ${THIS}`,
    [...one(taken), name.slice(0, 100), total === undefined ? null : String(total)],
  );
/** Surely not there. "refused" waits for a person, and "left" for nobody. */
export const isNotThere = (pool: Pool, taken: Taken, state: "refused" | "left", problem?: string) =>
  pool.query(
    `UPDATE order_out SET state = $4, problem = $5, unsure = false, done_at = now() ${THIS}`,
    [...one(taken), state, problem ?? null],
  );
/** Tried again later, and later each time. After a write that may have worked, not within the lease. */
export const triedInVain = (pool: Pool, taken: Taken, problem: string, wrote: boolean) =>
  pool.query(
    `UPDATE order_out SET problem = $4, next_at = now() + $5::int * interval '1 minute' ${THIS}`,
    [...one(taken), problem, Math.max(wrote ? 5 : 1, waitAfter(taken.tries))],
  );

/** New keys, or a person who says so: what waits is tried now. What was just taken keeps its lease. */
export const tryNow = (pool: Pool, connection: string) =>
  pool.query(
    `UPDATE order_out SET next_at = CASE WHEN unsure THEN least(next_at, now() + interval '${LEASE}')
       ELSE now() END WHERE connection_id = $1 AND state = 'waiting' AND problem IS NOT NULL`,
    [connection],
  );

/** A person sends an approved order to a place it is not in, or tries again. */
export const sendTo = (pool: Pool, order: string, connection: string, actor: string) =>
  inTransaction(pool, async (client) => {
    const { rowCount } = await client.query(
      `INSERT INTO order_out AS o (order_id, version, connection_id)
       SELECT a.order_id, a.version, c.id FROM order_approval a JOIN connection c ON c.id = $2 AND ${READY}
       WHERE a.order_id = $1 AND (SELECT v.version = a.version AND NOT v.cancelled FROM order_version v
         WHERE v.order_id = $1 ORDER BY v.version DESC LIMIT 1)
       ON CONFLICT (order_id, version, connection_id) DO UPDATE
         SET state = 'waiting', next_at = now(), problem = NULL, done_at = NULL, tries = 0
         WHERE o.state IN ('refused', 'left')`,
      [order, connection],
    );
    if (rowCount) await record(client, actor, "order.send_out", order);
    return Boolean(rowCount);
  });

/** A person says that it need not go there. Not while it may be there already. */
export const leaveOut = (pool: Pool, order: string, connection: string, actor: string) =>
  inTransaction(pool, async (client) => {
    const { rowCount } = await client.query(
      `UPDATE order_out SET state = 'left', problem = NULL, done_at = now()
       WHERE order_id = $1 AND connection_id = $2 AND NOT unsure
         AND (state = 'refused' OR state = 'waiting' AND (tries = 0 OR problem IS NOT NULL))`,
      [order, connection],
    );
    if (rowCount) await record(client, actor, "order.left_out", order);
    return Boolean(rowCount);
  });

export type Out = {
  order: string;
  number: string;
  customer: string;
  connection: string;
  connector: string;
  label: string;
  version: number;
  state: "waiting" | "there" | "refused" | "left";
  problem: string | null;
  unsure: boolean;
  name: string | null;
  at: Date;
  /** What it comes to there, when that is not what was approved. */
  otherTotal: bigint | null;
  currency: string;
  /** The order was changed or cancelled after this version. */
  old: boolean;
  cancelled: boolean;
  off: boolean;
};
const OUT = `SELECT o.order_id AS order, n.number, v.customer, o.connection_id AS connection, c.connector,
    c.label, o.version, o.state, o.problem, o.unsure, o.name, coalesce(o.done_at, o.made_at) AS at,
    CASE WHEN o.total_minor <> v.total_minor THEN o.total_minor END AS "otherTotal", v.currency,
    NOT ${STANDS} AS old, c.disabled_at IS NOT NULL AS off,
    (SELECT cancelled FROM order_version WHERE order_id = o.order_id ORDER BY version DESC LIMIT 1) AS cancelled
  FROM order_out o JOIN connection c ON c.id = o.connection_id JOIN customer_order n ON n.id = o.order_id
  JOIN order_version v ON v.order_id = o.order_id AND v.version = o.version`;
type Row = Omit<Out, "otherTotal"> & { otherTotal: string | null };
const toOut = (row: Row): Out => ({
  ...row,
  otherTotal: row.otherTotal === null ? null : BigInt(row.otherTotal),
});

/** Where an order went, newest first. */
export const outOf = async (pool: Pool, order: string) =>
  (
    await pool.query<Row>(
      `${OUT} WHERE o.order_id = $1 AND NOT (c.disabled_at IS NOT NULL AND o.state <> 'there')
       ORDER BY c.label, c.id, o.version DESC`,
      [order],
    )
  ).rows.map(toOut);

/** What a place got. First what a person must do something about, then the newest. */
export async function outTo(pool: Pool, connection: string, most = 20) {
  const { rows } = await pool.query<Row & { total: number }>(
    `SELECT x.*, count(*) OVER ()::int AS total FROM (${OUT}
       WHERE o.connection_id = $1 AND o.state <> 'left') x
     ORDER BY x.state = 'refused' DESC, x.state = 'waiting' DESC,
       x.at DESC, x.number DESC LIMIT $2`,
    [connection, most],
  );
  return { shown: rows.map(toOut), total: rows[0]?.total ?? 0 };
}
