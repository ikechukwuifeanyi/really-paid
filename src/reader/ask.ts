import { CallRefused } from "../connections/client.ts";
import type { Call } from "../connections/contract.ts";
import { type Asked, readAsked, type Subject } from "../core/asking.ts";
import type { FileKind } from "../core/files.ts";
import { type Answer, readAnswer, readPicture } from "../core/reading.ts";
import { anthropic } from "./anthropic.ts";
import type { Ask, Company, Json, Picture, Price, Problem } from "./company.ts";
import { deepseek } from "./deepseek.ts";
import { google } from "./google.ts";
import { openai } from "./openai.ts";
import { askForLines, askForLook, askForPicture } from "./prompts.ts";

/** The owner picks one. None is picked for them, and the app treats all of them alike. */
export const COMPANIES: Company[] = [openai, google, deepseek, anthropic];
export type Model = Price & { company: Company };
export const MODELS: Model[] = COMPANIES.flatMap((company) =>
  company.models.map((one) => ({ ...one, company })),
);
export const companyOf = (id: string | undefined) => COMPANIES.find((one) => one.id === id);
export const modelOf = (id: string | undefined) => MODELS.find((one) => one.id === id);

/** The most it can cost: a token is never less than a byte, and the format adds a few. */
const most = ({ id, company, input, output }: Model, { picture, ...ask }: Ask) =>
  BigInt(
    Buffer.byteLength(JSON.stringify(company.body(id, ask))) +
      2000 +
      (picture?.pages ?? 0) * company.picture.tokens,
  ) *
    input +
  BigInt(ask.most) * output;
/** What there is to read: words, or a picture of them. */
export type Given = string | Picture;
const askFor = (given: Given) =>
  typeof given === "string" ? askForLines(given) : askForPicture(given);
export const mostCost = (model: Model, given: Given) => most(model, askFor(given));

/** Why this model can't be asked about a file, if it can't. */
export const cantSee = ({ wordsOnly, company }: Model, kind: FileKind) =>
  wordsOnly
    ? "no_pictures"
    : kind === "application/pdf" && !company.picture.pdf
      ? "no_scans"
      : undefined;
export const mostForQuestion = (model: Model, question: string, subjects: Subject[]) =>
  most(model, askForLook(question, subjects));

/** Without a cost, we can't know it, so the most it could be stays counted. */
type Said<T> = { cost?: bigint } & ({ answer: T } | { problem: Problem });
export type Read = Said<Answer>;

const parse = (body: Uint8Array): Json => {
  try {
    return JSON.parse(Buffer.from(body).toString("utf8"));
  } catch {
    return undefined;
  }
};
const problemOf = ({ refusal }: Company, status: number, body: Uint8Array): Problem => {
  const theirs = refusal?.(status, parse(body));
  if (theirs) return theirs;
  if (status === 401 || status === 403) return "key";
  if (status === 402) return "money";
  return status === 429 || status >= 500 ? "busy" : "refused";
};
const lost = (error: unknown): Problem => {
  if (!(error instanceof CallRefused)) throw error;
  return error.code === "too_slow" ? "too_slow" : "unreachable";
};

export const read = (call: Call, key: string, model: Model, given: Given): Promise<Read> =>
  send(call, key, model, askFor(given), typeof given === "string" ? readAnswer : readPicture);

export const readQuestion = (
  call: Call,
  key: string,
  model: Model,
  question: string,
  subjects: Subject[],
): Promise<Said<Asked>> =>
  send(call, key, model, askForLook(question, subjects), (said) =>
    readAsked(said, question, subjects),
  );

const count = (n: unknown) =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? BigInt(n) : undefined;

async function send<T>(
  call: Call,
  key: string,
  { id, company, ...price }: Model,
  ask: Ask,
  check: (said: unknown) => T | undefined,
): Promise<Said<T>> {
  let given: Awaited<ReturnType<Call>>;
  try {
    given = await call("ask", { headers: company.headers(key), body: company.body(id, ask) });
  } catch (error) {
    return { problem: lost(error) };
  }
  if (given.status !== 200) {
    const problem = problemOf(company, given.status, given.body);
    // A request that was turned away is not charged. A server that broke, or a filter that stopped
    // the answer, may have come after the work was done.
    return { problem, ...(given.status < 500 && problem !== "declined" && { cost: 0n }) };
  }
  const json = parse(given.body);
  if (typeof json !== "object" || json === null) return { problem: "strange" };
  const reply = company.reply(json);
  const [input, output] = [count(reply.input), count(reply.output)];
  const cost =
    input !== undefined && output !== undefined
      ? { cost: input * price.input + output * price.output }
      : {};
  if (reply.problem) return { problem: reply.problem, ...cost };
  let answer: T | undefined;
  try {
    answer = typeof reply.said === "string" ? check(JSON.parse(reply.said)) : undefined;
  } catch {}
  return answer ? { answer, ...cost } : { problem: "strange", ...cost };
}

/** Free: it asks for the list of models. Undefined: nothing says that the key is wrong. */
export async function checkKey(
  call: Call,
  company: Company,
  key: string,
): Promise<Problem | undefined> {
  try {
    const { status, body } = await call("check-key", { headers: company.headers(key) });
    if (status === 200 || (status === 403 && company.narrowKeys)) return undefined;
    return problemOf(company, status, body);
  } catch (error) {
    return lost(error);
  }
}
