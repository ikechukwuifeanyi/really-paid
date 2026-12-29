import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { type AlertKind, alertWords, type Waits, type Way, waitAfter } from "../core/alerts.ts";
import { backupTrouble } from "../core/care.ts";
import { troubles } from "../core/health.ts";
import { listAttention } from "./attention.ts";
import { howBackupsAre } from "./care.ts";
import { healthFacts } from "./health.ts";
import { KeyNotOpened, open, seal } from "./keys.ts";
import { inTransaction, record } from "./people.ts";

const NAME = "alerts";
/** More than this of one kind is told as this many. */
const MOST = 5000;

export type AlertWay = {
  id: string;
  kind: Way;
  mark: string;
  label: string;
  everything: boolean;
  person: string | null;
  at: Date;
  endedWhy: string | null;
  last: Date | null;
  problem: string | null;
};
/** The ways in use, and those that ended by themselves in the last month. */
export async function listWays(pool: Pool): Promise<AlertWay[]> {
  const { rows } = await pool.query<AlertWay>(
    `SELECT w.id, w.kind, w.mark, w.label, w.everything, w.person_id AS person, w.made_at AS at,
       w.ended_why AS "endedWhy", a.done_at AS last, a.problem
     FROM alert_way w LEFT JOIN LATERAL (
       SELECT done_at, problem FROM alert WHERE way_id = w.id AND tries > 0 ORDER BY made_at DESC LIMIT 1) a ON true
     WHERE w.ended_at IS NULL OR w.ended_why IS NOT NULL AND w.ended_at > now() - interval '30 days'
       AND NOT EXISTS (SELECT 1 FROM alert_way n WHERE n.kind = w.kind AND n.made_at > w.made_at
         AND (n.mark = w.mark OR n.label = w.label AND n.person_id IS NOT DISTINCT FROM w.person_id))
     ORDER BY w.ended_at IS NOT NULL, w.made_at`,
  );
  return rows;
}

/** Adds a way and its first alert, so that the owner sees at once whether it works. */
export const addWay = (
  pool: Pool,
  master: () => string,
  given: {
    kind: Way;
    label: string;
    everything: boolean;
    address: string;
    /** What makes it this place and no other: an endpoint, a webhook or an email address. */
    place: string;
    person?: string;
    /** The first alert went out already. */
    greeted?: boolean;
  },
  actor: string,
) =>
  inTransaction(pool, async (client) => {
    const id = randomUUID();
    const mark = createHash("sha256").update(given.place).digest("hex");
    await client.query("SELECT pg_advisory_xact_lock(7265627)");
    // The same phone or place again replaces what it chose before.
    await client.query(
      "UPDATE alert_way SET sealed = NULL, ended_at = now() WHERE ended_at IS NULL AND mark = $1",
      [mark],
    );
    await client.query(
      `INSERT INTO alert_way (id, kind, label, everything, sealed, person_id, made_by, mark)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        ...[id, given.kind, given.label, given.everything],
        ...[seal(master(), id, NAME, given.address), given.person ?? null, actor, mark],
      ],
    );
    if (!given.greeted)
      await client.query("INSERT INTO alert (way_id, words) VALUES ($1, $2)", [
        id,
        "Alerts work. We will tell you here when something needs you.",
      ]);
    await record(client, actor, "alerts.on", id);
    return id;
  });

/** Staff may end only their own. False: there is no such way in use. */
export const endWay = (pool: Pool, id: string, actor: string, only?: string) =>
  inTransaction(pool, async (client) => {
    const { rowCount } = await client.query(
      `UPDATE alert_way SET sealed = NULL, ended_at = now()
       WHERE id = $1 AND ended_at IS NULL AND ($2::uuid IS NULL OR person_id = $2)`,
      [id, only ?? null],
    );
    if (rowCount) await record(client, actor, "alerts.off", id);
    return Boolean(rowCount);
  });

/** Everything that waits for a person now, each under a name that stays the same while it waits. */
export async function whatWaits(pool: Pool, now = new Date()): Promise<Waits[]> {
  const [all, health, backups] = await Promise.all([
    listAttention(pool, MOST),
    healthFacts(pool, now),
    howBackupsAre(pool),
  ]);
  const of = (kind: AlertKind, ids: string[]) => ids.map((id) => ({ kind, what: `${kind}:${id}` }));
  const backup = backupTrouble(backups, now.getTime());
  return [
    ...of(
      "connection",
      // A look-up that fails once is tried again within the hour, and hides nothing.
      health.flatMap(({ id, facts }) =>
        troubles(facts, now.getTime()).flatMap(({ what }) =>
          what === "lookup" ? [] : `${id}:${what}`,
        ),
      ),
    ),
    ...of("backups", backup ? [backup] : []),
    ...(["lost", "cancelled", "over", "part", "waiting", "arrived", "messages"] as const).flatMap(
      (kind) =>
        of(
          kind,
          all[kind].shown.map(({ id }) => id),
        ),
    ),
    ...of(
      "apart",
      all.apart.shown.map(({ id }) => id),
    ),
    ...of(
      "back",
      all.back.shown.map(({ id }) => id),
    ),
    ...of(
      "claimed",
      all.claimed.shown.map(({ id }) => id),
    ),
    ...of(
      "loose",
      all.loose.shown.map(({ payment }) => payment.id),
    ),
    ...of(
      "twice",
      all.twice.shown.map(({ lump }) => lump.id),
    ),
  ];
}

/** Writes one alert for each way about what nobody was told of yet. */
export async function noteAlerts(pool: Pool, now = new Date()): Promise<number> {
  const ways = async (client: Pool | PoolClient) =>
    (
      await client.query<{ id: string; everything: boolean }>(
        "SELECT id, everything FROM alert_way WHERE ended_at IS NULL",
      )
    ).rows;
  if (!(await ways(pool)).length) return 0;
  const waits = await whatWaits(pool, now);
  return inTransaction(pool, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(7265627)");
    const all = waits.map(({ what }) => what);
    await client.query("DELETE FROM alert_told WHERE NOT what = ANY($1)", [all]);
    const { rows } = await client.query<{ what: string }>(
      "INSERT INTO alert_told (what) SELECT DISTINCT unnest($1::text[]) ON CONFLICT DO NOTHING RETURNING what",
      [all],
    );
    const fresh = new Set(rows.map(({ what }) => what));
    let made = 0;
    for (const { id, everything } of await ways(client)) {
      const words = alertWords(
        waits.filter(({ what }) => fresh.has(what)),
        everything,
      );
      if (!words) continue;
      await client.query("INSERT INTO alert (way_id, words) VALUES ($1, $2)", [id, words]);
      made++;
    }
    return made;
  });
}

export type Outgoing = {
  id: string;
  way: string;
  kind: Way;
  words: string;
  address: string | undefined;
};
/** Takes the alerts whose time has come. Each is marked as tried first, so that two rounds never send one twice. */
export async function takeAlerts(pool: Pool, master: () => string): Promise<Outgoing[]> {
  await pool.query(
    `UPDATE alert a SET done_at = now(), problem = coalesce(a.problem, 'too_old') FROM alert_way w
     WHERE w.id = a.way_id AND a.done_at IS NULL
       AND (a.made_at < now() - interval '1 day' OR w.ended_at IS NOT NULL)`,
  );
  const { rows: due } = await pool.query<{ id: string; tries: number; tried_at: Date | null }>(
    "SELECT id, tries, tried_at FROM alert WHERE done_at IS NULL ORDER BY made_at LIMIT 100",
  );
  const ready = due.filter(
    ({ tries, tried_at }) =>
      !tried_at || Date.now() - tried_at.getTime() >= waitAfter(tries) * 60_000,
  );
  const { rows } = await pool.query<Omit<Outgoing, "address"> & { sealed: Buffer }>(
    `UPDATE alert a SET tries = a.tries + 1, tried_at = now() FROM alert_way w
     WHERE a.id = ANY($1) AND w.id = a.way_id AND w.ended_at IS NULL AND a.done_at IS NULL
       AND a.tries = ($2::int[])[array_position($1, a.id)]
     RETURNING a.id, a.way_id AS way, w.kind, a.words, w.sealed`,
    [ready.map(({ id }) => id), ready.map(({ tries }) => tries)],
  );
  return rows.map(({ sealed, ...one }) => ({
    ...one,
    address: opened(master(), one.way, sealed),
  }));
}
/** Nothing, when the master key was changed since. */
function opened(master: string, way: string, sealed: Buffer): string | undefined {
  try {
    return open(master, way, NAME, sealed);
  } catch (error) {
    if (error instanceof KeyNotOpened) return undefined;
    throw error;
  }
}

/** "gone": the place no longer exists, so the way ends, and Settings says so. Others are tried again. */
export type Result = "sent" | { again: string } | { gone: string };
export const settleAlert = (pool: Pool, { id, way }: Outgoing, result: Result) =>
  inTransaction(pool, async (client) => {
    const problem = result === "sent" ? null : "again" in result ? result.again : result.gone;
    await client.query(
      "UPDATE alert SET problem = $2, done_at = CASE WHEN $3 THEN NULL ELSE now() END WHERE id = $1",
      [id, problem, result !== "sent" && "again" in result],
    );
    if (result === "sent" || !("gone" in result)) return;
    await client.query(
      `UPDATE alert_way SET sealed = NULL, ended_at = now(), ended_why = $2
       WHERE id = $1 AND ended_at IS NULL`,
      [way, problem],
    );
    await record(client, "program:alerts", "alerts.off", way);
  });
