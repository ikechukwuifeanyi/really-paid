import type { Trust } from "./joining.ts";

/** What arrived on one Nigerian day, `ago` days before today, by how sure we are of it. */
export type DaySum = { ago: number; trust: Trust; minor: bigint };
export type Week = {
  /** Only money with proof: a statement or the provider's own record. */
  confirmed: bigint;
  reported: bigint;
  claimed: bigint;
  today: Record<Trust, bigint>;
  /** Confirmed money on each of the seven days, today last. */
  days: bigint[];
};

export function week(sums: DaySum[]): Week {
  const none = { confirmed: 0n, reported: 0n, claimed: 0n };
  const all: Week = { ...none, today: { ...none }, days: Array(7).fill(0n) };
  for (const { ago, trust, minor } of sums) {
    if (ago < 0 || ago > 6) continue;
    all[trust] += minor;
    if (ago === 0) all.today[trust] += minor;
    if (trust === "confirmed") all.days[6 - ago] = (all.days[6 - ago] ?? 0n) + minor;
  }
  return all;
}
