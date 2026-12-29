import { guardedClient } from "../connections/client.ts";
import type { Call, Operation } from "../connections/contract.ts";
import { hideNumbers } from "../core/reading.ts";
import { openMessage, orderFile } from "../db/messages.ts";
import type { openPool } from "../db/pool.ts";
import { aiInUse, finishReading, openAiKey, startReading } from "../db/readings.ts";
import { cantSee, modelOf, mostCost, read } from "./ask.ts";
import type { Problem } from "./company.ts";
import { PICTURE_PROMPT, PROMPT } from "./prompts.ts";

export type ReadingDesk = {
  pool: ReturnType<typeof openPool>;
  master: () => string;
  /** Replaced in tests only. */
  client?: (operations: Operation[]) => Call;
};
export type NotRead = Problem | ("off" | "gone" | "limit" | "reading" | "no_pictures" | "no_scans");

/** Asks the model once about one message, and keeps what it said. Nothing else is changed. */
export async function readMessage(
  desk: ReadingDesk,
  message: string,
  actor: string,
): Promise<"read" | NotRead> {
  const [setting, found] = await Promise.all([aiInUse(desk.pool), openMessage(desk.pool, message)]);
  const model = modelOf(setting?.model);
  if (!setting || !model) return "off";
  if (!found || found.order || found.aside) return "gone";
  let key: string;
  try {
    key = await openAiKey(desk.pool, desk.master, setting.id);
  } catch {
    return "key";
  }
  // Words are better: their numbers can be hidden, and what comes back can be checked. But a page that is
  // a picture has none, and an order is not to be read in part.
  const { file } = found;
  const blind = file?.bare ? cantSee(model, file.kind) : undefined;
  if (blind && !found.body) return blind;
  const seen = file?.bare && !blind ? file : undefined;
  const body = seen && (await orderFile(desk.pool, message))?.body;
  const given =
    seen && body ? { kind: seen.kind, pages: seen.pages, body } : hideNumbers(found.body);
  const started = await startReading(
    desk.pool,
    {
      message,
      setting: setting.id,
      prompt: seen ? PICTURE_PROMPT : PROMPT,
      held: mostCost(model, given),
    },
    actor,
  );
  if (typeof started === "string") return started;
  const result = await read(
    (desk.client ?? guardedClient)(model.company.operations),
    key,
    model,
    given,
  );
  await finishReading(desk.pool, started.id, result);
  return "problem" in result ? result.problem : "read";
}
