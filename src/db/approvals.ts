import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { checkOrder, type Doubt } from "../core/checks.ts";
import { allLists } from "./lists.ts";
import { holdOrder, newest } from "./orders.ts";
import { goesOut } from "./out.ts";
import { inTransaction, record } from "./people.ts";

/** Stands for the doubts a page showed, so that approving can tell if they are still the same. */
export const markOf = (doubts: Doubt[]) =>
  createHash("sha256")
    .update(JSON.stringify(doubts.map(({ line, text }) => [line ?? 0, text])))
    .digest("hex");

export type Seen = {
  version: number;
  /** `markOf` the doubts on the page. */
  doubts: string;
  /** The person ticked that they read them. */
  sure: boolean;
};

/** Approves exactly what was on the page. Anything that is different by now is refused, and said. */
export const approveOrder = (
  pool: Pool,
  id: string,
  seen: Seen,
  actor: string,
): Promise<"approved" | "changed" | "other doubts" | "not sure"> =>
  inTransaction(pool, async (client) => {
    await holdOrder(client, id);
    const now = await newest(client, id);
    if (now?.version !== seen.version || now.cancelled) return "changed";
    if (now.approved) return "approved";
    const { doubts } = checkOrder(now, await allLists(client));
    if (markOf(doubts) !== seen.doubts) return "other doubts";
    if (doubts.length && !seen.sure) return "not sure";
    const said = doubts.map(({ line, text }) => (line ? `Line ${line}: ${text}` : text));
    await client.query(
      "INSERT INTO order_approval (order_id, version, doubts, approved_by) VALUES ($1, $2, $3, $4)",
      [id, seen.version, said, actor],
    );
    await goesOut(client, id, seen.version);
    await record(client, actor, "order.approved", id);
    return "approved";
  });
