import { readFileSync, writeFileSync } from "node:fs";
import { guardedClient } from "../../src/connections/client.ts";
import { RULES } from "../../src/core/rules.ts";
import { MODELS, modelOf } from "../../src/reader/ask.ts";
import { PROMPT } from "../../src/reader/prompts.ts";
import { measure } from "./score.ts";
import {
  dollars,
  fingerprint,
  live,
  type Result,
  report,
  resultOf,
  row,
  rules,
  SETS,
  type SetName,
  sit,
} from "./sit.ts";

const RESULTS = new URL("./results.json", import.meta.url);
const HELP = `Usage: scripts/ai-test <open | locked> <rules | model> [dollars]
       scripts/ai-test pidgin

open     forty orders, three times each, with every fault, for improving the instructions
locked   sixty orders, three times each, for the published result. It shows no fault of any order
pidgin   prints the orders and answers that a person who speaks Pidgin should check
model    ${MODELS.map((m) => m.id).join("\n         ")}
dollars  the most it may spend, and needed for a model. Set a limit with the provider too`;

const fail = (why: string): never => {
  console.error(why);
  process.exit(1);
};
const [command = "", name = "", most = ""] = process.argv.slice(2);
if (command === "pidgin") {
  for (const { name, message, kind, wants } of SETS.locked.filter((q) => q.pidgin))
    console.info(
      `${name}\n  "${message}"\n  ${kind}: ${wants.map((w) => `${w.quantity} × ${w.what}`).join(", ") || "no lines"}\n`,
    );
  process.exit(0);
}
const model = modelOf(name);
if (!(command in SETS) || (!model && name !== "rules")) fail(HELP);
const set = command as SetName;
const questions = SETS[set];
// Rules give the same answer each time.
const times = model ? 3 : 1;
const earlier: Result[] = JSON.parse(readFileSync(RESULTS, "utf8"));
const same = (r: Result) =>
  r.reader === name && r.set === fingerprint(questions) && r.prompt === (model ? PROMPT : RULES);
if (set === "locked" && earlier.some(same))
  fail(
    "This was already measured with the same instructions. Repeating it until it looks good would not be a result.",
  );

let nano = 0n;
let reader = rules;
let spent: { nano: bigint } | undefined;
if (model) {
  // A stranger's change must never reach a key, and a machine that nobody watches must not spend.
  if (process.env.CI) fail("A live model is never asked by an automatic check.");
  const key = process.env.AI_TEST_KEY ?? "";
  if (!/^\d+(\.\d{1,2})?$/.test(most) || Number(most) <= 0) fail(HELP);
  if (!key) fail("No key was given.");
  const asked = live(
    guardedClient(model.company.operations),
    key,
    model,
    BigInt(Math.round(Number(most) * 100)) * 10_000_000n,
  );
  reader = asked.reader;
  spent = asked.spent;
}
const done = await sit(reader, questions, times);
if (spent) {
  nano = spent.nano;
  console.info(`Spent at most $${dollars(nano).toFixed(4)}.`);
}
if ("stopped" in done) {
  const why =
    done.stopped === "limit" ? "the next order could pass the spending limit" : done.stopped;
  fail(`Not finished: ${why}. A part is not a result, so nothing is shown or kept.`);
} else {
  if (set === "open")
    for (const { question, said, mark } of done.sat)
      if (mark.wrong || mark.missing || mark.silent || !mark.read)
        console.info(`${question.name}: ${JSON.stringify(said)}\n  "${question.message}"\n`);
  const result = resultOf(done.sat, {
    ...{ date: new Date().toISOString().slice(0, 10), reader: name, times, questions, nano },
  });
  console.info(
    report(
      measure(
        done.sat.map((s) => s.mark),
        times,
      ),
    ).join("\n"),
  );
  console.info(result.passed ? "It passes." : "It does not pass.");
  if (set === "locked") {
    writeFileSync(RESULTS, `${JSON.stringify([...earlier, result], null, 2)}\n`);
    console.info(`Kept, as it came out. Add this line to docs/ai.md:\n${row(result)}`);
  }
}
