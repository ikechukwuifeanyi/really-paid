import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { Connector, Secrets } from "../src/connections/contract.ts";
import {
  type Account,
  type GoingSamples,
  type madeUp,
  madeUpClient,
} from "../src/connections/going.ts";
import { checkOrder } from "../src/core/checks.ts";
import { readOrder } from "../src/core/order.ts";
import { approveOrder, markOf } from "../src/db/approvals.ts";
import { addConnection } from "../src/db/connections.ts";
import { openKeys, saveKeys } from "../src/db/keys.ts";
import { addOrder, openOrder } from "../src/db/orders.ts";
import { type SendDesk, sendDue } from "../src/sending/send.ts";
import { ME } from "./shop.ts";

const MASTER = "a made-up master key for tests, long enough";

/** A made-up account that approved orders go to, joined the way an owner joins it. */
export async function place(
  pool: Pool,
  connector: Connector,
  samples: GoingSamples,
  account: Account = samples.account(),
) {
  const given = { connector: connector.name, label: connector.title, needsFormat: false };
  const id = await addConnection(pool, { ...given, takesOrders: true }, "test");
  const client = madeUpClient(account);
  const joined = await connector.joins?.(client(connector.operations), samples.given, {});
  if (!joined || "problem" in joined) throw new Error(joined?.problem ?? "it can't be joined");
  await saveKeys(pool, MASTER, id, joined.keep, "test");
  const secrets = (which: string): Promise<Secrets> => openKeys(pool, () => MASTER, which);
  const connectors = new Map([[connector.name, connector]]);
  const passes: SendDesk["passes"] = new Map();
  return {
    ...{ id, account },
    /** One round, as each minute has. `trouble` spoils what comes back. */
    send: (trouble?: Parameters<typeof madeUp>[1], more: Partial<SendDesk> = {}) =>
      sendDue({
        ...{ pool, connectors, secrets, passes },
        client: madeUpClient(account, trouble),
        ...more,
      }),
  };
}

export function typed(customer = "Ada Obi", price = "85,000", note = "") {
  const lines = [{ what: "Rice, 50 kg", quantity: "2", price }];
  const read = readOrder({ customer, note, lines });
  if ("problem" in read) throw new Error(read.problem);
  return read.order;
}
export async function approve(pool: Pool, id: string) {
  const now = (await openOrder(pool, id))?.now;
  if (!now) throw new Error("no such order");
  const doubts = markOf(checkOrder(now, {}).doubts);
  const answer = await approveOrder(pool, id, { version: now.version, doubts, sure: true }, ME);
  if (answer !== "approved") throw new Error(answer);
}
export async function approved(pool: Pool, customer?: string, price?: string) {
  const id = randomUUID();
  await addOrder(pool, id, typed(customer, price), ME);
  await approve(pool, id);
  return id;
}
