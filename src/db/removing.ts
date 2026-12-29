import type { PoolClient } from "pg";

/** What the database is asked to take the words out of, each by its id. */
export type Removed = {
  orders: string[];
  messages: string[];
  arrivals: string[];
  reports: string[];
  originals: string[];
  lines: { list: string; place: number }[];
};

/** The one way to change what is kept. It can only take a customer's words away: migration 0033. */
export const removeCustomer = (
  client: PoolClient,
  { orders, messages, arrivals, reports, originals, lines = [] }: Partial<Removed>,
  actor: string,
) =>
  client.query({
    text: "SELECT remove_customer($1, $2, $3, $4, $5, $6, $7, $8)",
    values: [
      ...[orders, messages, arrivals, reports, originals].map((ids) => ids ?? []),
      lines.map(({ list }) => list),
      lines.map(({ place }) => place),
      actor,
    ],
    query_timeout: 60_000, // files can be large
  } as { text: string; values: unknown[] });
