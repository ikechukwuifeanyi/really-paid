import type { Pool, PoolClient } from "pg";
import type { Lists } from "../core/checks.ts";
import { LIST_KINDS, type ListKind, type ListLine } from "../core/lists.ts";
import { inTransaction, record } from "./people.ts";

const MOST_FILES = 100; // in one day, so a mistake in a script can't fill the disk

/** Keeps a file as it is. The same file again gives back the copy we have. Nothing: too many today. */
export const keepFile = (pool: Pool, kind: ListKind, body: Buffer, actor: string) =>
  changing(pool, kind, async (client) => {
    const known = await client.query<{ id: string }>(
      "SELECT id FROM import_file WHERE kind = $1 AND fingerprint = sha256($2)",
      [kind, body],
    );
    if (known.rows[0]) return known.rows[0].id;
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO import_file (kind, body, saved_by) SELECT $1, $2, $3
       WHERE (SELECT count(*) FROM import_file WHERE saved_at > now() - interval '1 day') < $4
       RETURNING id`,
      [kind, body, actor, MOST_FILES],
    );
    return rows[0]?.id;
  });

export const openImportFile = async (pool: Pool, kind: ListKind, id: string) =>
  (
    await pool.query<{ body: Buffer }>("SELECT body FROM import_file WHERE id = $1 AND kind = $2", [
      id,
      kind,
    ])
  ).rows[0]?.body;

export type ListNow = { id: string; file: string; at: Date; lines: ListLine[] };

/** The list in use, in the order of its file. */
export async function listNow(
  client: Pool | PoolClient,
  kind: ListKind,
): Promise<ListNow | undefined> {
  const { rows } = await client.query<{
    id: string;
    file_id: string;
    made_at: Date;
    lines: { name: string; phone?: string; code?: string; unit?: string; amount?: string }[];
  }>(
    `SELECT i.id, i.file_id, i.made_at, (SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
         'name', name, 'phone', phone, 'code', code, 'unit', unit, 'amount', amount_minor::text))
         ORDER BY place) FROM list_line WHERE import_id = i.id) AS lines
     FROM list_import i WHERE i.kind = $1 AND i.undone_at IS NULL ORDER BY i.number DESC LIMIT 1`,
    [kind],
  );
  const [now] = rows;
  if (!now) return undefined;
  const lines = now.lines.map(({ amount, ...rest }) =>
    amount === undefined ? rest : { ...rest, amount: BigInt(amount) },
  );
  return { id: now.id, file: now.file_id, at: now.made_at, lines };
}

/** Every list in use, to check an order against. */
export async function allLists(client: Pool | PoolClient): Promise<Lists> {
  const lists: Lists = {};
  // One after another, because a transaction has only one connection.
  for (const kind of LIST_KINDS) {
    const now = await listNow(client, kind);
    if (now) lists[kind] = now.lines;
  }
  return lists;
}

export type Offered = { name: string; phone?: string; unit?: string; amount?: string };
/** What to offer while someone types. A long list is left out, so that the page stays small. */
export async function linesToOffer(pool: Pool, kind: ListKind, most = 500): Promise<Offered[]> {
  const { rows } = await pool.query<{ line: Offered }>(
    `SELECT DISTINCT name, jsonb_strip_nulls(jsonb_build_object('name', name, 'phone', phone,
       'unit', unit, 'amount', amount_minor::text)) AS line FROM list_line WHERE import_id = (SELECT id FROM list_import
       WHERE kind = $1 AND undone_at IS NULL ORDER BY number DESC LIMIT 1) ORDER BY name, line LIMIT $2`,
    [kind, most + 1],
  );
  return rows.length > most ? [] : rows.map(({ line }) => line);
}

export type ImportSummary = {
  id: string;
  file: string;
  lines: number;
  at: Date;
  by: string | null;
  undoneAt: Date | null;
  undoneBy: string | null;
};
export const listImports = async (pool: Pool, kind: ListKind): Promise<ImportSummary[]> =>
  (
    await pool.query<ImportSummary>(
      `SELECT id, file_id AS file, lines, made_at AS at, undone_at AS "undoneAt",
         (SELECT name FROM person WHERE 'person:' || person.id = made_by) AS by,
         (SELECT name FROM person WHERE 'person:' || person.id = undone_by) AS "undoneBy"
       FROM list_import WHERE kind = $1 ORDER BY number DESC LIMIT 20`,
      [kind],
    )
  ).rows;

/** Each list that is in use: how long it is, and since when. */
export const listsInUse = async (pool: Pool) =>
  (
    await pool.query<{ kind: ListKind; lines: number; at: Date }>(
      `SELECT DISTINCT ON (kind) kind, lines, made_at AS at FROM list_import
       WHERE undone_at IS NULL ORDER BY kind, number DESC`,
    )
  ).rows;

/** One change to a list at a time, so an import or an undo is always about the list that was shown. */
const changing = <T>(pool: Pool, kind: ListKind, work: (client: PoolClient) => Promise<T>) =>
  inTransaction(pool, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(7265619, hashtext($1))", [kind]);
    return work(client);
  });

const inUse = async (client: PoolClient, kind: ListKind) =>
  (
    await client.query<{ id: string }>(
      "SELECT id FROM list_import WHERE kind = $1 AND undone_at IS NULL ORDER BY number DESC LIMIT 1",
      [kind],
    )
  ).rows[0]?.id;

export type NewImport = {
  kind: ListKind;
  file: string;
  columns: string[];
  lines: ListLine[];
  /** The list that was in use when the owner looked. Undefined: there was none. */
  seen: string | undefined;
};

/** Puts a new list in use, all of it or nothing. False when the list in use is not the one seen. */
export const addImport = (pool: Pool, given: NewImport, actor: string) =>
  changing(pool, given.kind, async (client) => {
    if ((await inUse(client, given.kind)) !== given.seen) return false;
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO list_import (kind, file_id, columns, lines, made_by)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [given.kind, given.file, given.columns, given.lines.length, actor],
    );
    const id = rows[0]?.id as string;
    await client.query(
      `INSERT INTO list_line (import_id, kind, place, name, phone, code, unit, amount_minor)
       SELECT $1, $2, place, name, phone, code, unit, amount FROM jsonb_to_recordset($3)
         AS r(place int, name text, phone text, code text, unit text, amount bigint)`,
      [
        id,
        given.kind,
        JSON.stringify(
          given.lines.map((line, i) => ({
            ...line,
            place: i + 1,
            amount: line.amount?.toString(),
          })),
        ),
      ],
    );
    await record(client, actor, "list.imported", id);
    return true;
  });

/** Takes the list in use away, so the one before it is back. False when it is not in use any more. */
export const undoImport = (pool: Pool, kind: ListKind, id: string, actor: string) =>
  changing(pool, kind, async (client) => {
    if ((await inUse(client, kind)) !== id) return false;
    await client.query("UPDATE list_import SET undone_by = $2, undone_at = now() WHERE id = $1", [
      id,
      actor,
    ]);
    await record(client, actor, "list.undone", id);
    return true;
  });
