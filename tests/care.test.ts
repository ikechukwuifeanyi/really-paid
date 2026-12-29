import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { CallRefused } from "../src/connections/client.ts";
import type { Call } from "../src/connections/contract.ts";
import {
  type Backups,
  backupTrouble,
  FIRST_PLAN,
  isNewer,
  lasted,
  size,
  versionIn,
  waits,
} from "../src/core/care.ts";
import {
  aboutDatabase,
  askBackup,
  howBackupsAre,
  isOn,
  listBackups,
  newestCheck,
  planBackups,
  turn,
} from "../src/db/care.ts";
import { checkRelease, checkReleaseDue } from "../src/receiving/release.ts";
import { migratedDatabase } from "./database.ts";
import { ME } from "./shop.ts";

const [HOUR, NOW] = [3_600_000, Date.UTC(2026, 11, 24, 12)];
const backup = (ago: number, given = {}) => ({
  asked: NOW - ago - 1000,
  by: null,
  finished: NOW - ago,
  file: "a.dump",
  bytes: 5n,
  problem: null,
  ...given,
});
const well: Backups = {
  plan: FIRST_PLAN,
  keeper: { seen: NOW - 10_000, free: 50n * 1024n ** 3n },
  good: backup(10 * HOUR),
  newest: backup(10 * HOUR),
  since: NOW - 900 * HOUR,
};
test.each<[string, Partial<Backups>, string | undefined]>([
  ["all is well", {}, undefined],
  ["nothing makes them here", { keeper: null, good: null, newest: null }, undefined],
  ["not heard from", { keeper: { seen: NOW - HOUR, free: null } }, "stopped"],
  ["the newest failed", { newest: backup(HOUR, { file: null, problem: "not_saved" }) }, "failed"],
  ["one night missed", { good: backup(40 * HOUR) }, undefined],
  ["two nights missed", { good: backup(51 * HOUR) }, "old"],
  ["turned off", { good: null, plan: { everyNight: false, keep: 7 } }, undefined],
  ["never one", { good: null, newest: null }, "old"],
  ["a new copy", { good: null, newest: null, since: NOW - HOUR }, undefined],
  ["no room", { keeper: { seen: NOW, free: 5n } }, "full"],
  ["asked and not done", { newest: backup(HOUR, { finished: null, file: null }) }, "stuck"],
])("backups: %s", (_, given, trouble) => {
  expect(backupTrouble({ ...well, ...given }, NOW)).toBe(trouble);
});
test("nobody waits for a backup that was cut off long ago", () => {
  const cut = { finished: null, file: null };
  expect(waits(backup(HOUR, cut), NOW)).toBe(true);
  expect(waits(backup(30 * HOUR, cut), NOW)).toBe(false);
  expect(waits(null, NOW)).toBe(false);
});

test("versions, sizes and times, as a person reads them", () => {
  expect(["v1.2.3", "1.2.3", "1.2", "v2.0.0-beta.1", "latest", 5].map(versionIn)).toEqual([
    "1.2.3",
    "1.2.3",
    ...[undefined, undefined, undefined, undefined],
  ]);
  expect(isNewer("1.10.0", "1.9.9")).toBe(true);
  expect(isNewer("1.9.9", "1.10.0")).toBe(false);
  expect(isNewer("1.0.0", "1.0.0")).toBe(false);
  expect([size(0), size(999), size(1500n), size(25_000_000)]).toEqual([
    "0 bytes",
    "999 bytes",
    "1.5 KB",
    "25 MB",
  ]);
  expect([60_000, 90 * 60_000, 5 * HOUR, 72 * HOUR].map(lasted)).toEqual([
    "1 minute",
    "90 minutes",
    "5 hours",
    "3 days",
  ]);
});

let db: Awaited<ReturnType<typeof migratedDatabase>>;
let owner: Client;
beforeAll(async () => {
  db = await migratedDatabase();
  owner = new Client({ connectionString: db.owner });
  await owner.connect();
});
afterAll(async () => {
  await owner?.end();
  await db?.drop();
});
beforeEach(() => owner.query("TRUNCATE backup, backup_plan, backup_keeper, release_check, event"));

test("the app asks for a backup, once, and only the keeper can say that it is done", async () => {
  expect(await howBackupsAre(db.pool)).toMatchObject({
    plan: FIRST_PLAN,
    keeper: null,
    good: null,
  });
  const asked = await Promise.all([1, 2, 3].map(() => askBackup(db.pool, ME)));
  expect(asked.sort()).toEqual([false, false, true]);
  for (const forbidden of [
    "UPDATE backup SET finished_at = now(), file = 'x', bytes = 1",
    "INSERT INTO backup (asked_by, finished_at, file, bytes) VALUES ('x', now(), 'x', 1)",
    "DELETE FROM backup",
    "INSERT INTO backup_keeper (seen_at) VALUES (now())",
  ])
    await expect(db.pool.query(forbidden)).rejects.toThrow("permission denied");
  await owner.query("UPDATE backup SET finished_at = now(), file = 'x.dump', bytes = 7");
  expect(await listBackups(db.pool)).toMatchObject([{ file: "x.dump", bytes: 7n }]);
  expect((await howBackupsAre(db.pool)).good).toMatchObject({ bytes: 7n });
  expect(await askBackup(db.pool, ME)).toBe(true);
  await planBackups(db.pool, { everyNight: false, keep: 30 }, ME);
  expect((await howBackupsAre(db.pool)).plan).toEqual({ everyNight: false, keep: 30 });
});

test("a switch is off until someone turns it on, and the newest word counts", async () => {
  expect(await isOn(db.pool, "updates")).toBe(false);
  await turn(db.pool, "updates", true, ME);
  await turn(db.pool, "matching", false, ME);
  expect(await isOn(db.pool, "updates")).toBe(true);
  await turn(db.pool, "updates", false, ME);
  expect(await isOn(db.pool, "updates")).toBe(false);
});

const answer = (status: number, body: object | string): Call =>
  vi.fn(async () => ({
    status,
    body: Buffer.from(typeof body === "string" ? body : JSON.stringify(body)),
  }));
test("what GitHub says of the newest release, and nothing goes with the question", async () => {
  const good = answer(200, { tag_name: "v1.4.0" });
  expect(await checkRelease(db.pool, good)).toEqual({ version: "1.4.0" });
  expect(good).toHaveBeenCalledWith("newest");
  expect(await newestCheck(db.pool)).toMatchObject({ version: "1.4.0", problem: null });
  for (const [status, body, problem] of [
    [404, {}, "none"],
    [403, {}, "too_often"],
    [200, "<html>", "strange"],
    [200, { tag_name: "<script>" }, "strange"],
    [500, {}, "strange"],
  ] as const)
    expect(await checkRelease(db.pool, answer(status, body))).toEqual({ problem });
  const down: Call = async () => {
    throw new CallRefused("not_found");
  };
  expect(await checkRelease(db.pool, down)).toEqual({ problem: "down" });
});

test("it looks by itself only when it may, and once a day", async () => {
  const call = answer(200, { tag_name: "v1.4.0" });
  expect(await checkReleaseDue(db.pool, call)).toBe(false);
  await turn(db.pool, "updates", true, ME);
  expect(await checkReleaseDue(db.pool, call)).toBe(true);
  expect(await checkReleaseDue(db.pool, call)).toBe(false);
  await owner.query("UPDATE release_check SET asked_at = now() - interval '25 hours'");
  expect(await checkReleaseDue(db.pool, call)).toBe(true);
  expect(call).toHaveBeenCalledTimes(2);
});

test("the database says how it is", async () => {
  const { version, bytes, waiting, changes } = await aboutDatabase(db.pool);
  expect(version).toMatch(/^18\./);
  expect(bytes > 1_000_000n).toBe(true);
  expect([waiting, changes >= 26]).toEqual([0, true]);
});
