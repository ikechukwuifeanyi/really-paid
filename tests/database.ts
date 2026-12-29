import { randomBytes } from "node:crypto";
import { Client } from "pg";
import { migrate } from "../src/db/migrate.ts";
import { openPool } from "../src/db/pool.ts";

const PORT = process.env.REALLY_PAID_TEST_PG_PORT ?? "5441";
export const url = (login: string, name = "really_paid") =>
  `postgresql://${login}:local-only@127.0.0.1:${PORT}/${name}`;

/** A fresh, empty database. Fails loudly when PostgreSQL is not running; tests are never skipped. */
export async function emptyDatabase() {
  const name = `rp_test_${randomBytes(6).toString("hex")}`;
  const admin = new Client({ connectionString: url("rp_owner") });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const owner = url("rp_owner", name);
  const app = url("rp_app", name);
  return {
    owner,
    app,
    drop: async () => {
      const client = new Client({ connectionString: url("rp_owner") });
      await client.connect();
      await client.query(`DROP DATABASE ${name} WITH (FORCE)`);
      await client.end();
    },
  };
}

/** A migrated database, used through the limited login: an owner would hide a missing permission. */
export async function migratedDatabase() {
  const made = await emptyDatabase();
  await migrate(made.owner, made.app).catch(async (error) => {
    await made.drop();
    throw error;
  });
  const pool = openPool(made.app);
  return {
    ...made,
    pool,
    drop: async () => {
      await pool.end();
      await made.drop();
    },
  };
}
