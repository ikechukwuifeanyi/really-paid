import type { EventEmitter } from "node:events";
import { type DatabaseError, Pool, type PoolClient } from "pg";
import { setting } from "../config.ts";

export type Database = Pool;

const lost = (error: Error & { code?: string }) =>
  console.error(JSON.stringify({ event: "database.lost", code: error.code ?? "unknown" }));

/**
 * PostgreSQL adds the refused row to its errors, and the framework prints any error a page lets
 * through. So the parts that can hold a name or a number are dropped as they arrive.
 */
function forgetValues(client: PoolClient) {
  const { connection } = client as unknown as { connection: EventEmitter };
  connection.on("errorMessage", (error: DatabaseError) => {
    error.detail = undefined;
    error.where = undefined;
  });
}

export function openPool(connectionString: string): Pool {
  const pool = new Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 3000,
    query_timeout: 5000, // a database that vanishes sends nothing, so waiting would never end
  });
  // A lost connection fails the work that used it, and is replaced. Without these two lines it
  // would end the program: the first is for one that is idle, the second for one in use.
  pool.on("error", lost);
  pool.on("connect", (client) => {
    client.on("error", () => {});
    forgetValues(client);
  });
  return pool;
}

let pool: Pool | undefined;

export function database(): Pool {
  pool ??= openPool(setting("DATABASE_URL"));
  return pool;
}
