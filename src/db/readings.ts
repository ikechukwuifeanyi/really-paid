import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { Answer } from "../core/reading.ts";
import { KeyNotOpened, open, seal } from "./keys.ts";
import { holdMessage } from "./messages.ts";
import { inTransaction, record } from "./people.ts";

const NAME = "ai";
/** One start or change at a time, so that two readings can't both use the last of the money. */
const hold = (client: PoolClient) => client.query("SELECT pg_advisory_xact_lock(7265622)");

export type AiSetting = {
  id: string;
  /** Whose key is saved. Kept beside the model, because a model may be gone from our list one day. */
  company: string;
  model: string;
  limitCents: number;
  /** Questions to the co-pilot may be sent too. */
  questions: boolean;
  at: Date;
  by: string | null;
};
/** Undefined: AI is off. */
export async function aiInUse(client: Pool | PoolClient): Promise<AiSetting | undefined> {
  const { rows } = await client.query<AiSetting>(
    `SELECT id, company, model, limit_cents AS "limitCents", questions, created_at AS at,
       (SELECT name FROM person WHERE 'person:' || person.id = made_by) AS by
     FROM ai_setting WHERE ended_at IS NULL`,
  );
  return rows[0];
}

export async function openAiKey(
  client: Pool | PoolClient,
  master: () => string,
  setting: string,
): Promise<string> {
  const { rows } = await client.query<{ sealed: Buffer }>(
    "SELECT sealed FROM ai_setting WHERE id = $1 AND ended_at IS NULL",
    [setting],
  );
  if (!rows[0]) throw new KeyNotOpened();
  return open(master(), setting, NAME, rows[0].sealed);
}

const end = (client: PoolClient) =>
  client.query("UPDATE ai_setting SET sealed = NULL, ended_at = now() WHERE ended_at IS NULL");

/** Turns AI on, or changes it. Without a new key the saved one stays. False: there is none from that company. */
export const setAi = (
  pool: Pool,
  master: () => string,
  given: { company: string; model: string; limitCents: number; questions?: boolean; key?: string },
  actor: string,
) =>
  inTransaction(pool, async (client) => {
    await hold(client);
    const now = await aiInUse(client);
    // One company's key is never sent to another.
    const saved = now?.company === given.company ? now : undefined;
    const key = given.key ?? (saved && (await openAiKey(client, master, saved.id)));
    if (!key) return false;
    const id = randomUUID();
    await end(client);
    await client.query(
      `INSERT INTO ai_setting (id, company, model, limit_cents, questions, sealed, made_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        ...[id, given.company, given.model, given.limitCents, given.questions ?? false],
        ...[seal(master(), id, NAME, key), actor],
      ],
    );
    await record(client, actor, "ai.set", id);
    return true;
  });

export const turnOffAi = (pool: Pool, actor: string) =>
  inTransaction(pool, async (client) => {
    await hold(client);
    if ((await end(client)).rowCount) await record(client, actor, "ai.turned_off");
  });

const NANO_PER_CENT = 10_000_000n;
/** This month in Nigeria, in billionths of a dollar. What may have been spent counts as spent. */
export async function spentNano(client: Pool | PoolClient): Promise<bigint> {
  const { rows } = await client.query<{ spent: string }>(
    `SELECT coalesce(sum(coalesce(cost_nano, held_nano)), 0)::text AS spent FROM (
       SELECT cost_nano, held_nano, asked_at FROM ai_reading
       UNION ALL SELECT cost_nano, held_nano, asked_at FROM ai_question) one
     WHERE asked_at >= date_trunc('month', now() AT TIME ZONE 'Africa/Lagos') AT TIME ZONE 'Africa/Lagos'`,
  );
  return BigInt(rows[0]?.spent ?? 0);
}

const tooMuch = async (client: PoolClient, { limitCents }: AiSetting, held: bigint) =>
  (await spentNano(client)) + held > BigInt(limitCents) * NANO_PER_CENT;

/** The same for a question to the co-pilot. Its words are not kept. */
export const startQuestion = (
  pool: Pool,
  given: { setting: string; prompt: number; held: bigint },
  actor: string,
) =>
  inTransaction(pool, async (client): Promise<{ id: string } | "off" | "limit"> => {
    await hold(client);
    const setting = await aiInUse(client);
    if (setting?.id !== given.setting || !setting.questions) return "off";
    if (await tooMuch(client, setting, given.held)) return "limit";
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO ai_question (setting_id, prompt, held_nano, asked_by)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [given.setting, given.prompt, given.held, actor],
    );
    return { id: rows[0]?.id as string };
  });

export const finishQuestion = (
  pool: Pool,
  id: string,
  result: { cost?: bigint; problem?: string },
) =>
  pool.query(
    `UPDATE ai_question SET finished_at = now(), cost_nano = coalesce($2, held_nano), problem = $3
     WHERE id = $1`,
    [id, result.cost ?? null, result.problem ?? null],
  );

/** Keeps the most it can cost aside first, so the limit holds whatever happens after. */
export const startReading = (
  pool: Pool,
  given: { message: string; setting: string; prompt: number; held: bigint },
  actor: string,
) =>
  inTransaction(pool, async (client): Promise<{ id: string } | "off" | "limit" | "reading"> => {
    await holdMessage(client, given.message);
    await hold(client);
    const setting = await aiInUse(client);
    if (setting?.id !== given.setting) return "off";
    const { rowCount: busy } = await client.query(
      `SELECT 1 FROM ai_reading WHERE message_id = $1
         AND (answer IS NOT NULL OR (finished_at IS NULL AND asked_at > now() - interval '2 minutes'))`,
      [given.message],
    );
    if (busy) return "reading";
    if (await tooMuch(client, setting, given.held)) return "limit";
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO ai_reading (message_id, setting_id, prompt, held_nano, asked_by)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [given.message, given.setting, given.prompt, given.held, actor],
    );
    return { id: rows[0]?.id as string };
  });

export const finishReading = (
  pool: Pool,
  id: string,
  result: { cost?: bigint } & ({ answer: Answer } | { problem: string }),
) =>
  pool.query(
    `UPDATE ai_reading SET finished_at = now(), cost_nano = coalesce($2, held_nano), problem = $3, answer = $4
     WHERE id = $1 AND finished_at IS NULL`,
    [
      id,
      result.cost ?? null,
      "problem" in result ? result.problem : null,
      "answer" in result ? JSON.stringify(result.answer) : null,
    ],
  );

export type SavedReading = { id: string; model: string; at: Date; answer: Answer | null };
/** The newest reading of a message. */
export const readingOf = async (pool: Pool, message: string) =>
  (
    await pool.query<SavedReading>(
      `SELECT r.id, s.model, r.asked_at AS at, r.answer
       FROM ai_reading r JOIN ai_setting s ON s.id = r.setting_id
       WHERE r.message_id = $1 ORDER BY r.asked_at DESC, r.id DESC LIMIT 1`,
      [message],
    )
  ).rows[0];
