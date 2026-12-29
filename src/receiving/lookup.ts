import { guardedClient, operationsOf } from "../connections/client.ts";
import { type Call, type Connector, canLookUp, type Operation } from "../connections/contract.ts";
import { dueForLookup, lookupSource, saveLookup } from "../db/lookups.ts";
import { type Limits, saveNotice } from "../db/notices.ts";
import { type Desk, readNotice } from "./receive.ts";

export type LookupDesk = Pick<Desk, "pool" | "connectors" | "secrets"> & {
  /** Replaced in tests only. */
  client?: (operations: Operation[]) => Call;
};

const DAY = 86_400_000;
const FIRST = 30 * DAY;
/** Asked again each time, because a payment can be finished some time after it was started. */
const OVERLAP = 3 * DAY;
// What we fetched ourselves is no flood. It still can't fill the database.
const LIMITS: Limits = { perMinute: 1_000_000, bytesPerDay: 1024 * 1024 * 1024 };

/** Codes only: a provider's own words could hold a key or a customer. */
const codeOf = (error: unknown) => {
  const { code, name } = error as { code?: string; name?: string };
  return (code ?? name ?? "unknown").replaceAll(/\W/g, "_").slice(0, 40) || "unknown";
};

/**
 * Asks a provider for its own records, and saves each as a confirmed original. Records we have
 * already add nothing. Undefined: this connection can't be asked.
 */
export async function lookUp(desk: LookupDesk, id: string): Promise<string | "ok" | undefined> {
  const source = await lookupSource(desk.pool, id);
  const connector = source && desk.connectors.get(source.connector);
  if (!source || !connector?.fetch) return undefined;
  const asked = new Date();
  const since = new Date(
    source.worked_at
      ? source.worked_at.getTime() - OVERLAP
      : // Orders from before the shop was connected are not brought in, so they are not asked for.
        connector.brings === "orders"
        ? Math.min(source.created_at.getTime(), asked.getTime() - 1000)
        : asked.getTime() - FIRST,
  );
  let records = 0;
  let problem: string | undefined;
  try {
    const secrets = await desk.secrets(id);
    if (!canLookUp(connector, Object.keys(secrets))) return undefined;
    const call = (desk.client ?? guardedClient)(operationsOf(connector, secrets));
    for (const body of await connector.fetch(call, secrets, since)) {
      const saved = await saveNotice(desk.pool, id, Buffer.from(body), "confirmed", LIMITS);
      if (saved === "full") throw Object.assign(new Error(), { code: "full" });
      if (saved === "known") continue;
      records++;
      // If this fails, the sweep reads it later.
      await readNotice(desk, saved.id).catch((error) => log("message.read_failed", error));
    }
  } catch (error) {
    problem = codeOf(error);
    log("lookup.failed", error);
  }
  await saveLookup(desk.pool, id, { asked, since, records, ...(problem && { problem }) });
  return problem ?? "ok";
}
const log = (event: string, error: unknown) =>
  console.error(JSON.stringify({ event, code: codeOf(error) }));

/** Every connection whose turn it is. One that fails does not hold up the rest. */
export async function lookUpDue(desk: LookupDesk): Promise<void> {
  const able = [...desk.connectors.values()].filter((c: Connector) => c.fetch);
  for (const id of await dueForLookup(
    desk.pool,
    able.map(({ name }) => name),
  ))
    await lookUp(desk, id).catch((error) => log("lookup.failed", error));
}
