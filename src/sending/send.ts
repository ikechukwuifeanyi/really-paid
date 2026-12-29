import { guardedClient, operationsOf } from "../connections/client.ts";
import {
  type Call,
  type Connector,
  NotAnswered,
  type Operation,
  type Secrets,
} from "../connections/contract.ts";
import type { Placed } from "../core/going.ts";
import {
  isNotThere,
  isThere,
  listPlaces,
  maybeThere,
  type Taken,
  takeNext,
  triedInVain,
} from "../db/out.ts";
import type { Database } from "../db/pool.ts";

export type SendDesk = {
  pool: Database;
  connectors: ReadonlyMap<string, Connector>;
  secrets: (connection: string) => Promise<Secrets>;
  /** Passes that still hold. Companies allow only a few new ones in ten minutes. */
  passes: Map<string, { pass: string; until: number; keys: string }>;
  /** Replaced in tests only. */
  client?: (operations: Operation[]) => Call;
};

/** For one place in one round. The rest waits a minute, within what the companies allow. */
const MOST = 25;
/** A pass that ends while it is used would leave us unsure. */
const EARLY = 5 * 60_000;

/** Codes only: a company's own words could hold a customer or a key. */
function codeOf(error: unknown): string {
  if (error instanceof NotAnswered && error.reason !== undefined)
    return `${error.code}_${Math.abs(Math.trunc(error.reason))}`.slice(0, 40);
  const { code, name } = error as { code?: string; name?: string };
  const plain = (code ?? name ?? "unknown").toLowerCase().replaceAll(/[^a-z0-9]+/g, "_");
  return plain.slice(0, 40) || "unknown";
}

/** Sends what is due to every place. One that is slow or down does not hold up the others. */
export async function sendDue(desk: SendDesk): Promise<void> {
  await Promise.all(
    (await listPlaces(desk.pool)).map(({ id, connector }) =>
      sendTo(desk, id, connector).catch((error) =>
        console.error(JSON.stringify({ event: "sending.failed", code: codeOf(error) })),
      ),
    ),
  );
}

async function sendTo(desk: SendDesk, id: string, name: string) {
  const connector = desk.connectors.get(name);
  if (!connector?.takes) return;
  for (let sent = 0; sent < MOST; sent++) {
    const taken = await takeNext(desk.pool, id);
    // When it is down for one order it is down for all, and asking again only makes that worse.
    if (!taken || !(await sendOne(desk, connector, taken))) return;
  }
}

/** False: this place gives no answer now. */
async function sendOne(desk: SendDesk, connector: Connector, taken: Taken): Promise<boolean> {
  const { pool } = desk;
  // Changed or cancelled before anything was written.
  if (!taken.stands && !taken.unsure) return !!(await isNotThere(pool, taken, "left"));
  let wrote = taken.unsure;
  let writing = false;
  try {
    const placed = await withPass(desk, connector, taken.connection, async (find, put) => {
      const found = await find(taken.order.reference);
      if (found) return found;
      // It was looked for, and is surely not there.
      wrote = false;
      if (!taken.stands || !(await maybeThere(pool, taken))) return undefined;
      wrote = writing = true;
      return put(taken.order);
    });
    if (placed) await isThere(pool, taken, placed);
    else await isNotThere(pool, taken, "left");
    return true;
  } catch (error) {
    const code = codeOf(error);
    console.error(JSON.stringify({ event: "order.not_sent", code }));
    if (error instanceof NotAnswered && error.code === "refused" && (writing || !wrote)) {
      await isNotThere(pool, taken, "refused", code);
      return true;
    }
    await triedInVain(pool, taken, code, wrote);
    return false;
  }
}

/** Does the work with a pass. One that is no longer accepted is replaced, once. */
async function withPass(
  desk: SendDesk,
  { takes, ...connector }: Connector,
  id: string,
  work: (
    find: (reference: string) => Promise<Placed | undefined>,
    put: (order: Taken["order"]) => Promise<Placed>,
  ) => Promise<Placed | undefined>,
): Promise<Placed | undefined> {
  if (!takes) throw new NotAnswered("strange");
  const secrets = await desk.secrets(id);
  const call = (desk.client ?? guardedClient)(operationsOf(connector, secrets));
  // A pass belongs to the keys it was made with.
  const keys = JSON.stringify(secrets);
  const held = desk.passes.get(id);
  const good = held && held.keys === keys && held.until - EARLY > Date.now() ? held : undefined;
  const enter = async () => {
    const made = await takes.enter(call, secrets, Date.now());
    desk.passes.set(id, { ...made, keys });
    return made.pass;
  };
  const using = (pass: string) =>
    work(
      (reference) => takes.find(call, secrets, pass, reference),
      (order) => takes.put(call, secrets, pass, order),
    );
  try {
    return await using(good?.pass ?? (await enter()));
  } catch (error) {
    if (!(error instanceof NotAnswered && error.code === "key")) throw error;
    desk.passes.delete(id);
    if (!good) throw error;
    return using(await enter());
  }
}
