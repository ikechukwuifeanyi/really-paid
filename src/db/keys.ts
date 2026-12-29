import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { inTransaction, record } from "./people.ts";

const [VERSION, NONCE, TAG] = [1, 12, 16];
export const LONGEST_KEY = 2000;

/** Says that a key did not open, and never why or which one. */
export class KeyNotOpened extends Error {
  readonly code = "key_not_opened";
}

const lockFor = (master: string) =>
  Buffer.from(hkdfSync("sha256", master, "", "really-paid connection keys 1", 32));
// Part of the seal, so a key copied to another connection or name does not open there.
const place = (connection: string, name: string) => Buffer.from(`${connection}/${name}`);

/** AES-256-GCM: it hides the key, and shows if a single bit of it was changed. */
export function seal(master: string, connection: string, name: string, key: string): Buffer {
  const nonce = randomBytes(NONCE);
  const cipher = createCipheriv("aes-256-gcm", lockFor(master), nonce, { authTagLength: TAG });
  cipher.setAAD(place(connection, name));
  const hidden = Buffer.concat([cipher.update(key, "utf8"), cipher.final()]);
  return Buffer.concat([Buffer.of(VERSION), nonce, cipher.getAuthTag(), hidden]);
}

export function open(master: string, connection: string, name: string, sealed: Buffer): string {
  try {
    if (sealed[0] !== VERSION) throw new KeyNotOpened();
    const [nonce, rest] = [sealed.subarray(1, 1 + NONCE), sealed.subarray(1 + NONCE)];
    const cipher = createDecipheriv("aes-256-gcm", lockFor(master), nonce, { authTagLength: TAG });
    cipher.setAAD(place(connection, name));
    cipher.setAuthTag(rest.subarray(0, TAG));
    return Buffer.concat([cipher.update(rest.subarray(TAG)), cipher.final()]).toString("utf8");
  } catch {
    throw new KeyNotOpened();
  }
}

const wipe = (client: PoolClient, connection: string, name: string | null) =>
  client.query(
    `UPDATE connection_key SET sealed = NULL, removed_at = now()
     WHERE connection_id = $1 AND removed_at IS NULL AND ($2::text IS NULL OR name = $2)`,
    [connection, name],
  );

/** Saves keys, wiping any they replace. Other keys of the connection stay. */
export const saveKeys = (
  pool: Pool,
  master: string,
  connection: string,
  keys: Readonly<Record<string, string>>,
  actor: string,
) =>
  inTransaction(pool, async (client) => {
    // Holding the connection keeps two people from replacing a key at once.
    const { rowCount } = await client.query(
      "SELECT 1 FROM connection WHERE id = $1 AND disabled_at IS NULL FOR UPDATE",
      [connection],
    );
    if (!rowCount) return false;
    for (const [name, key] of Object.entries(keys)) {
      if (!key || Buffer.byteLength(key) > LONGEST_KEY) throw new Error("a key has no usable size");
      await wipe(client, connection, name);
      await client.query(
        "INSERT INTO connection_key (connection_id, name, sealed, made_by) VALUES ($1, $2, $3, $4)",
        [connection, name, seal(master, connection, name, key), actor],
      );
    }
    await record(client, actor, "connection.keys_saved", connection);
    return true;
  });

/** Wipes one key, and leaves the others working. */
export const removeKey = (pool: Pool, connection: string, name: string, actor: string) =>
  inTransaction(pool, async (client) => {
    const { rowCount } = await wipe(client, connection, name);
    if (rowCount) await record(client, actor, "connection.key_removed", connection);
    return Boolean(rowCount);
  });

/** Wipes every key a connection has. Used when it is turned off. */
export const wipeKeys = (client: PoolClient, connection: string) => wipe(client, connection, null);

/** The keys of one connection. The master key is asked for only when there is something to open. */
export async function openKeys(pool: Pool, master: () => string, connection: string) {
  const { rows } = await pool.query<{ name: string; sealed: Buffer }>(
    "SELECT name, sealed FROM connection_key WHERE connection_id = $1 AND removed_at IS NULL",
    [connection],
  );
  return Object.fromEntries(
    rows.map(({ name, sealed }) => [name, open(master(), connection, name, sealed)]),
  );
}
