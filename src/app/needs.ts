import { cache } from "react";
import { listAttention } from "../db/attention.ts";
import { database } from "../db/pool.ts";
import { sickConnections } from "./connections/health.tsx";
import { careNeeds } from "./settings/care.tsx";

/** Everything that waits for a person. Asked once for each screen: the menu shows how much it is. */
export const needs = cache(async (manage: boolean) => {
  const [all, connections, { trouble, backups }] = await Promise.all([
    listAttention(database()),
    sickConnections(),
    careNeeds(manage), // whoever manages connections is the owner, who looks after the copy too
  ]);
  const sick = connections.flatMap(({ id, label, found }) =>
    found.map((trouble) => ({ id, label, trouble })),
  );
  // Only an owner can open a lump sum.
  const found = { ...all, twice: manage ? all.twice : { shown: [], total: 0 } };
  const care = trouble && backups ? [{ trouble, backups }] : [];
  const total =
    care.length + sick.length + Object.values(found).reduce((sum, some) => sum + some.total, 0);
  return { found, sick, care, total };
});
