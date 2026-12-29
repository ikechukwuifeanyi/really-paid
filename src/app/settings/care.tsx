import { cache } from "react";
import { VERSION } from "../../config.ts";
import {
  type Backups,
  type BackupTrouble,
  backupTrouble,
  isNewer,
  lasted,
  size,
} from "../../core/care.ts";
import { howBackupsAre, newestCheck } from "../../db/care.ts";
import { database } from "../../db/pool.ts";

/** How the copy itself is doing. Asked once a screen, and only for who can do something about it. */
export const careNeeds = cache(async (mayCare: boolean) => {
  if (!mayCare) return {};
  const [backups, check] = await Promise.all([howBackupsAre(database()), newestCheck(database())]);
  const trouble = backupTrouble(backups, Date.now());
  const newer = check?.version && isNewer(check.version, VERSION) ? check.version : undefined;
  return { backups, check, trouble, newer };
});

/** What is wrong with the backups, and the one thing to do about it. */
export function backupWords(trouble: BackupTrouble, { good, keeper, since }: Backups): string {
  const now = Date.now();
  const last = good?.finished
    ? `The last good backup is ${lasted(now - good.finished)} old.`
    : "There is no good backup yet.";
  switch (trouble) {
    case "stopped":
      return `The backup program stopped ${lasted(now - (keeper?.seen ?? now))} ago. Start it again with deploy/start. ${last}`;
    case "failed":
      return `The newest backup failed. Check the free space on the disk, then make one again. ${last}`;
    case "stuck":
      return `A backup is taking too long. Start Really Paid again with deploy/start. ${last}`;
    case "old":
      return good
        ? `${last} There should be one every night.`
        : `Really Paid has run for ${lasted(now - since)} with no backup.`;
    case "full":
      return `Only ${size(keeper?.free ?? 0n)} is left on the disk. Make room, or the next backup fails.`;
  }
}
