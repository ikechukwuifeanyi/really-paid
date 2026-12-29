import { masterKey } from "../../config.ts";
import { LONGEST_QUESTION, understand } from "../../core/asking.ts";
import { tidy } from "../../core/words.ts";
import { database } from "../../db/pool.ts";
import { askModel } from "../../reader/understand.ts";
import { readBody } from "../../receiving/receive.ts";
import { type Answer, answer } from "../copilot/answers.ts";
import { mayChange } from "../guard.ts";
import { TOPICS } from "../help/topics.ts";

export type Reply = Answer & { ai?: true };
const WHY: Record<string, string> = {
  limit: "You have reached this month's AI limit. I can still answer common questions.",
  key: "Your AI key no longer works. I can still answer common questions.",
  money: "Your AI account has no money left. I can still answer common questions.",
};

/**
 * One question to the co-pilot. Our own rules try first. Only what they can't place goes to the owner's
 * AI provider, if the owner allowed it, and even then the answer is looked up and worded here.
 */
export async function POST(request: Request) {
  // Reading only, but it may cost money, so it must come from our own pages.
  const me = await mayChange("payment.view");
  const raw = await readBody(request, 10_000, 16_000);
  let given: { question?: unknown; at?: unknown } = {};
  try {
    given = Buffer.isBuffer(raw) ? (JSON.parse(raw.toString("utf8")) ?? {}) : {};
  } catch {}
  const question = typeof given.question === "string" ? tidy(given.question) : "";
  const at = typeof given.at === "string" ? given.at : "";
  if (!question || question.length > LONGEST_QUESTION)
    return Response.json({ say: ["Ask in one or two short sentences."] } satisfies Reply);

  let asked = understand(question, TOPICS);
  let extra: Partial<Reply> = {};
  let why: string | undefined;
  if (asked.look === "none") {
    const desk = { pool: database(), master: masterKey };
    const made = await askModel(desk, question, TOPICS, `person:${me.id}`);
    if (typeof made === "string") why = WHY[made];
    else [asked, extra] = [made, { ai: true }];
  }
  const found = await answer(database(), me, asked, at);
  const say = why ? [...found.say, why] : found.say;
  return Response.json({ ...found, say, ...extra } satisfies Reply, {
    headers: { "cache-control": "no-store" },
  });
}
