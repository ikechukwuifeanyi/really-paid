import { guardedClient } from "../connections/client.ts";
import type { Asked, Subject } from "../core/asking.ts";
import { hideNumbers } from "../core/reading.ts";
import { aiInUse, finishQuestion, openAiKey, startQuestion } from "../db/readings.ts";
import { modelOf, mostForQuestion, readQuestion } from "./ask.ts";
import type { Problem } from "./company.ts";
import { QUESTION_PROMPT } from "./prompts.ts";
import type { ReadingDesk } from "./read.ts";

/**
 * Asks the model what a question is about, when our own rules can't tell. It gets the question and the
 * list of answers we have, and nothing from this copy. It gives back a choice from that list.
 */
export async function askModel(
  desk: ReadingDesk,
  question: string,
  subjects: Subject[],
  actor: string,
): Promise<Asked | Problem | "off" | "limit"> {
  const setting = await aiInUse(desk.pool);
  const model = modelOf(setting?.model);
  if (!setting?.questions || !model) return "off";
  let key: string;
  try {
    key = await openAiKey(desk.pool, desk.master, setting.id);
  } catch {
    return "key";
  }
  const words = hideNumbers(question);
  const started = await startQuestion(
    desk.pool,
    {
      ...{ setting: setting.id, prompt: QUESTION_PROMPT },
      held: mostForQuestion(model, words, subjects),
    },
    actor,
  );
  if (typeof started === "string") return started;
  const call = (desk.client ?? guardedClient)(model.company.operations);
  const result = await readQuestion(call, key, model, words, subjects);
  await finishQuestion(desk.pool, started.id, {
    ...(result.cost !== undefined && { cost: result.cost }),
    ...("problem" in result && { problem: result.problem }),
  });
  return "problem" in result ? result.problem : result.answer;
}
