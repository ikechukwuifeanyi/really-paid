import { CallRefused, guardedClient } from "../connections/client.ts";
import type { Call, Operation } from "../connections/contract.ts";
import { versionIn } from "../core/care.ts";
import { fields, parse } from "../core/fields.ts";
import { isOn, newestCheck, saveCheck } from "../db/care.ts";
import type { Desk } from "./receive.ts";

type Pool = Desk["pool"];

/** The only thing asked of anyone about this program. Nothing about the copy goes with it. */
const NEWEST: Operation = {
  name: "newest",
  method: "GET",
  url: "https://api.github.com/repos/ikechukwuifeanyi/really-paid/releases/latest",
  effect: "read",
};
const DAY = 86_400_000;

/** Asks GitHub which release is the newest, and keeps the answer, also when there is none. */
export async function checkRelease(pool: Pool, call: Call = guardedClient([NEWEST])) {
  const found = await call("newest").then(
    ({ status, body }) => {
      if (status === 404) return { problem: "none" };
      if (status === 403 || status === 429) return { problem: "too_often" };
      const version = status === 200 ? versionIn(fields(parse(body)).tag_name) : undefined;
      return version ? { version } : { problem: "strange" };
    },
    (error) => {
      if (!(error instanceof CallRefused)) throw error;
      return { problem: "down" };
    },
  );
  await saveCheck(pool, found);
  return found;
}

/** Once a day, and only if the owner wants it. */
export async function checkReleaseDue(pool: Pool, call?: Call): Promise<boolean> {
  if (!(await isOn(pool, "updates"))) return false;
  const last = await newestCheck(pool);
  if (last && Date.now() - last.at < DAY) return false;
  await checkRelease(pool, call);
  return true;
}
