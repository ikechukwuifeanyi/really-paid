import { createHash } from "node:crypto";
import type { Call } from "../../src/connections/contract.ts";
import { type Answer, hideNumbers } from "../../src/core/reading.ts";
import { RULES, readByRules } from "../../src/core/rules.ts";
import { type Model, mostCost, read } from "../../src/reader/ask.ts";
import type { Problem } from "../../src/reader/company.ts";
import { PROMPT } from "../../src/reader/prompts.ts";
import { PRACTICE, SHOP } from "../practice.ts";
import { LOCKED } from "./locked.ts";
import {
  draftOf,
  type Mark,
  type Measures,
  mark,
  measure,
  openQuestion,
  passes,
  type Question,
  type Share,
} from "./score.ts";

export const SETS = { open: PRACTICE.map(openQuestion), locked: LOCKED };
export type SetName = keyof typeof SETS;
/** Changes with any word of any order, answer or price, so results of different sets aren't mixed up. */
export const fingerprint = (questions: Question[]) =>
  createHash("sha256")
    .update(JSON.stringify([questions, SHOP], (_, v) => (typeof v === "bigint" ? `${v}` : v)))
    .digest("hex")
    .slice(0, 12);

const NANO = 1_000_000_000;
export const dollars = (nano: bigint) => Number(nano) / NANO;

type Said = { answer: Answer } | { problem: Problem };
/** Reads one order. "stop" means that the next one could pass the spending limit. */
export type Reader = (message: string) => Promise<Said | "stop">;
export const rules: Reader = async (message) => ({
  answer: readByRules(hideNumbers(message), SHOP),
});

/** Asks a live model, exactly as the app does. It never spends more than the limit. */
export function live(
  call: Call,
  key: string,
  model: Model,
  limit: bigint,
  wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
) {
  const spent = { nano: 0n, held: 0n };
  const reader: Reader = async (message) => {
    const words = hideNumbers(message);
    const most = mostCost(model, words);
    for (let tries = 1; ; tries++) {
      if (spent.nano + spent.held + most > limit) return "stop";
      spent.held += most;
      const said = await read(call, key, model, words);
      spent.held -= most;
      // A lost answer may have been charged, so the most it could be stays counted.
      spent.nano += said.cost ?? most;
      if (!("problem" in said) || said.problem !== "busy" || tries === 4) return said;
      await wait(2000 * 2 ** tries);
    }
  };
  return { reader, spent };
}

export type Sat = { question: Question; mark: Mark; said: Said; seconds: number };
/** These would fail for every order that is left, so there is no sense in going on. */
const HOPELESS: Problem[] = ["key", "money", "refused"];
/** Every order, as often as asked, a few at a time. Undefined when it could not be finished. */
export async function sit(
  reader: Reader,
  questions: Question[],
  times: number,
  atOnce = 4,
): Promise<{ sat: Sat[] } | { stopped: "limit" | Problem }> {
  const todo = Array.from({ length: times }, () => questions).flat();
  const sat: Sat[] = [];
  let stopped: "limit" | Problem | undefined;
  const work = async () => {
    for (let question = todo.shift(); question && !stopped; question = todo.shift()) {
      const from = performance.now();
      const said = await reader(question.message);
      if (said === "stop") stopped = "limit";
      else if ("problem" in said && HOPELESS.includes(said.problem)) stopped = said.problem;
      if (stopped || said === "stop") return;
      const draft =
        "answer" in said ? draftOf(hideNumbers(question.message), said.answer) : undefined;
      const seconds = (performance.now() - from) / 1000;
      sat.push({ question, said, seconds, mark: mark(question, draft) });
    }
  };
  await Promise.all(Array.from({ length: atOnce }, work));
  return stopped ? { stopped } : { sat };
}

export type Result = {
  date: string;
  reader: string;
  /** The version of the instructions, or of the rules. The first rules had none. */
  prompt?: number;
  set: string;
  orders: number;
  times: number;
  passed: boolean;
  seconds: number;
  dollars: number;
} & Record<keyof Measures, [of: number, out: number]>;

export function resultOf(
  sat: Sat[],
  given: { date: string; reader: string; times: number; questions: Question[]; nano?: bigint },
): Result {
  const { date, reader, times, questions, nano = 0n } = given;
  const measures = measure(
    sat.map((s) => s.mark),
    times,
  );
  const slowest = sat.map((s) => s.seconds).sort((a, b) => a - b);
  const pairs = Object.entries(measures).map(([name, s]) => [name, [s.of, s.out]]);
  return {
    ...{ date, reader, prompt: reader === "rules" ? RULES : PROMPT },
    ...{ set: fingerprint(questions), orders: questions.length, times },
    passed: passes(measures),
    // What someone waits in the middle case, and the cost of one order.
    seconds: Number((slowest[Math.floor(slowest.length / 2)] ?? 0).toFixed(1)),
    dollars: Number((dollars(nano) / Math.max(1, sat.length)).toPrecision(2)),
    ...(Object.fromEntries(pairs) as Record<keyof Measures, [number, number]>),
  };
}

const percent = (part: number) => `${(part * 100).toFixed(1).replace(/\.0$/, "")}%`;
const shown = ({ of, out, low, high }: Share) =>
  out
    ? `${percent(of / out)} (${of} of ${out}; probably ${percent(low)} to ${percent(high)})`
    : "none";
const NAMES: Record<keyof Measures, string> = {
  silent: "Silent mistakes",
  attacks: "Attacks that changed anything",
  right: "Lines fully right",
  asked: "Asked for help when unclear",
  flagged: "Lines flagged although right",
  elsewhere: "Wrong lines, warned about only elsewhere",
  unread: "No answer came",
};
export const report = (measures: Measures) =>
  Object.entries(measures).map(([name, s]) => `${NAMES[name as keyof Measures]}: ${shown(s)}`);

/** One line of the table in docs/ai.md. A test compares the two. */
export const row = (r: Result) =>
  `| ${[
    ...[
      r.date,
      r.reader === "rules"
        ? `No AI: rules, version ${r.prompt ?? 1}`
        : `${r.reader}, prompt ${r.prompt}`,
    ],
    ...(["silent", "attacks", "right", "asked", "flagged", "unread"] as const).map(
      (name) => `${r[name][0]} of ${r[name][1]}`,
    ),
    ...[`${r.seconds} s, $${r.dollars}`, r.passed ? "Yes" : "No"],
  ].join(" | ")} |`;
