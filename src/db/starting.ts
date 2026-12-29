import type { Pool } from "pg";
import type { Happened } from "../core/starting.ts";

/**
 * Asked of what is there, so nobody has to tick anything. What was undone or turned off later still
 * counts as having happened: the guide is for a new copy, and must not come back to an old one.
 */
export async function whatHappened(
  pool: Pool,
  /** Connections that only bring orders. No money can arrive through them. */
  shops: string[],
): Promise<Happened> {
  const { rows } = await pool.query<Happened>(
    `SELECT EXISTS (SELECT 1 FROM connection WHERE connector <> ALL($1)) AS connected,
            EXISTS (SELECT 1 FROM payment) AS paid,
            EXISTS (SELECT 1 FROM customer_order) AS ordered,
            EXISTS (SELECT 1 FROM order_match) AS matched,
            EXISTS (SELECT 1 FROM list_import WHERE kind = 'products') AS priced,
            (SELECT count(*) > 1 FROM person) AS invited`,
    [shops],
  );
  return rows[0] as Happened;
}
