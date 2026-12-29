import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { type Kept, mayBeOrder, type Said, together } from "../core/chats.ts";
import { allLists } from "./lists.ts";
import { inTransaction, record } from "./people.ts";

const fingerprint = (text: string) => createHash("sha256").update(text).digest();
/** One change to a connection's chats at a time, so that one message can't make two orders. */
const hold = (client: PoolClient, connection: string) =>
  client.query("SELECT pg_advisory_xact_lock(7265625, hashtext($1))", [connection]);

/** Keeps each message once, however often it is sent. "full": too many for now. */
export const saveChats = (pool: Pool, connection: string, chats: Said[], perMinute: number) =>
  inTransaction(pool, async (client): Promise<"saved" | "full"> => {
    if (!chats.length) return "saved";
    await hold(client, connection);
    const { rows } = await client.query<{ full: boolean }>(
      `SELECT count(*) >= $2 AS full FROM chat_line
       WHERE connection_id = $1 AND received_at > now() - interval '1 minute'`,
      [connection, perMinute],
    );
    if (rows[0]?.full) return "full";
    await client.query(
      `INSERT INTO chat_line (connection_id, record_hash, customer, sender, words, sure, sent_at)
       SELECT $1, * FROM unnest($2::bytea[], $3::text[], $4::text[], $5::text[], $6::boolean[], $7::timestamptz[])
       ON CONFLICT DO NOTHING`,
      [
        connection,
        chats.map((one) => fingerprint(one.record)),
        chats.map((one) => one.customer),
        chats.map(({ name, phone }) => [name, phone].filter(Boolean).join(", ") || null),
        chats.map((one) => one.words),
        chats.map((one) => one.sure === true),
        chats.map((one) => new Date(one.at)),
      ],
    );
    return "saved";
  });

type Line = Kept & { id: string; sender: string | null; at: Date };
const LINE = `id, customer, sender, words, sure, sent_at AS at,
  (extract(epoch FROM received_at) * 1000)::float8 AS received`;

const erase = (client: Pool | PoolClient, ids: string[]) =>
  client.query(
    "UPDATE chat_line SET customer = NULL, sender = NULL, words = NULL WHERE id = ANY($1)",
    [ids],
  );

/** Moves what one customer wrote to the messages that wait, and erases it here. */
async function toMessage(client: PoolClient, connection: string, said: Line[], actor: string) {
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO order_message (id, body, sender, saved_by) VALUES (uuidv7(), $1, $2, $3) RETURNING id`,
    [
      said.map(({ words }) => words).join("\n"),
      said.findLast(({ sender }) => sender)?.sender ?? null,
      `connection:${connection}`,
    ],
  );
  const id = rows[0]?.id as string;
  await record(client, actor, "message.saved", id);
  await erase(
    client,
    said.map((line) => line.id),
  );
  return id;
}

/**
 * Sorts what customers have finished writing: what may be an order waits for a person, and the rest is
 * erased after a day. Returns how many became a message.
 */
export async function sortChats(pool: Pool, now = Date.now()): Promise<number> {
  const { rows: waiting } = await pool.query<{ connection_id: string }>(
    "SELECT DISTINCT connection_id FROM chat_line WHERE words IS NOT NULL AND judged_at IS NULL",
  );
  let made = 0;
  const products = waiting.length ? ((await allLists(pool)).products ?? []) : [];
  for (const { connection_id: connection } of waiting)
    made += await inTransaction(pool, async (client) => {
      await hold(client, connection);
      const { rows } = await client.query<Line>(
        `SELECT ${LINE} FROM chat_line WHERE connection_id = $1 AND words IS NOT NULL
           AND judged_at IS NULL ORDER BY sent_at, id LIMIT 5000`,
        [connection],
      );
      let count = 0;
      for (const said of together(rows, now)) {
        const words = said.map((line) => line.words).join("\n");
        if (said.some(({ sure }) => sure) || mayBeOrder(words, products)) {
          await toMessage(client, connection, said, `connection:${connection}`);
          count++;
        } else
          await client.query(
            "UPDATE chat_line SET judged_at = to_timestamp($2::float8 / 1000) WHERE id = ANY($1)",
            [said.map(({ id }) => id), now],
          );
      }
      return count;
    });
  // Erased even when its connection was turned off since.
  await pool.query(
    `UPDATE chat_line SET customer = NULL, sender = NULL, words = NULL
     WHERE words IS NOT NULL AND judged_at < to_timestamp($1::float8 / 1000) - interval '1 day'`,
    [now],
  );
  // A provider repeats a message for up to seven days.
  await pool.query(
    `DELETE FROM chat_line WHERE words IS NULL
       AND received_at < to_timestamp($1::float8 / 1000) - interval '9 days'`,
    [now],
  );
  return made;
}

export type Talk = { id: string; words: string; sender: string | null; at: Date };

/** What was taken for talk and is not erased yet, the newest first: one entry for each go. */
export async function listTalk(pool: Pool, connection: string, most = 20): Promise<Talk[]> {
  const { rows } = await pool.query<Talk>(
    `SELECT min(id::text) AS id, string_agg(words, E'\\n' ORDER BY sent_at, id) AS words,
       max(sender) AS sender, max(sent_at) AS at
     FROM chat_line WHERE connection_id = $1 AND words IS NOT NULL AND judged_at IS NOT NULL
     GROUP BY customer, judged_at ORDER BY max(sent_at) DESC LIMIT $2`,
    [connection, most],
  );
  return rows;
}

/** A person says that it is an order after all. Nothing when it was erased or moved already. */
export const talkIsOrder = (pool: Pool, connection: string, id: string, actor: string) =>
  inTransaction(pool, async (client): Promise<string | undefined> => {
    await hold(client, connection);
    const { rows } = await client.query<Line>(
      `SELECT ${LINE} FROM chat_line WHERE connection_id = $1 AND words IS NOT NULL
         AND (customer, judged_at) = (SELECT customer, judged_at FROM chat_line WHERE id = $2)
       ORDER BY sent_at, id`,
      [connection, id],
    );
    return rows.length ? toMessage(client, connection, rows, actor) : undefined;
  });
