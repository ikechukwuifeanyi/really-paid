/** What the owner chose about backups. A new copy starts with this. */
export type Plan = { everyNight: boolean; keep: number };
export const FIRST_PLAN: Plan = { everyNight: true, keep: 14 };
export const KEEPS = [7, 14, 30, 90];

export type Backup = {
  asked: number;
  by: string | null;
  finished: number | null;
  file: string | null;
  bytes: bigint | null;
  problem: string | null;
};
export type Backups = {
  plan: Plan;
  /** The program that makes them. Without it nothing here makes a backup. */
  keeper: { seen: number; free: bigint | null } | null;
  good: Backup | null;
  newest: Backup | null;
  /** When this copy was first set up. */
  since: number;
};

const [MINUTE, HOUR] = [60_000, 3_600_000];
/** One night may be missed when a computer was off. Two may not. */
const OLD = 50 * HOUR;
const FULL = 1024n ** 3n;

export type BackupTrouble = "stopped" | "failed" | "old" | "full" | "stuck";

/** What a person should do something about. Off by choice, or made elsewhere, is no trouble. */
export function backupTrouble(all: Backups, now: number): BackupTrouble | undefined {
  const { plan, keeper, good, newest, since } = all;
  if (!keeper) return undefined;
  if (now - keeper.seen > 15 * MINUTE) return "stopped";
  if (newest?.problem) return "failed";
  if (waits(newest, now) && now - (newest?.asked ?? now) > 30 * MINUTE) return "stuck";
  if (plan.everyNight && now - Math.max(good?.finished ?? 0, since) > OLD) return "old";
  if (keeper.free !== null && keeper.free < FULL) return "full";
  return undefined;
}

/** Asked for, and not done yet. One from long ago was cut off: nobody waits for it. */
export const waits = (one: Backup | null, now: number) =>
  !!one && one.finished === null && now - one.asked < 24 * HOUR;

/** "v1.2.3" or "1.2.3". A version for trying out, such as "1.2.3-beta", is never offered. */
export const versionIn = (tag: unknown): string | undefined =>
  typeof tag === "string" ? /^v?(\d{1,5}\.\d{1,5}\.\d{1,5})$/.exec(tag.trim())?.[1] : undefined;

export function isNewer(one: string, other: string): boolean {
  const [a, b] = [one, other].map((version) => version.split(".").map(Number)) as [
    number[],
    number[],
  ];
  const at = a.findIndex((part, i) => part !== b[i]);
  return at >= 0 && (a[at] ?? 0) > (b[at] ?? 0);
}

/** "3.4 MB", the way a phone shows it. */
export function size(bytes: bigint | number): string {
  const units = ["bytes", "KB", "MB", "GB", "TB"];
  let [left, unit] = [Number(bytes), 0];
  while (left >= 1000 && unit < units.length - 1) {
    left /= 1000;
    unit++;
  }
  return `${unit && left < 10 ? left.toFixed(1) : Math.round(left)} ${units[unit]}`;
}

/** "2 days", "3 hours", "5 minutes". Only the largest part, because nobody plans by the rest. */
export function lasted(milliseconds: number): string {
  const minutes = Math.max(0, Math.floor(milliseconds / MINUTE));
  const [many, unit] =
    minutes >= 2880
      ? [Math.floor(minutes / 1440), "day"]
      : minutes >= 120
        ? [Math.floor(minutes / 60), "hour"]
        : [minutes, "minute"];
  return `${many} ${unit}${many === 1 ? "" : "s"}`;
}
