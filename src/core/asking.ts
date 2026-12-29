import { readMoney } from "./money.ts";
import { nameKey, tidy } from "./words.ts";

/** Everything the co-pilot can look up. It only reads, and there is no other way to ask for more. */
export const LOOKS = [
  "today",
  "week",
  "todo",
  "connections",
  "owed",
  "approve",
  "payment",
  "order",
  "here",
  "help",
  "none",
] as const;
export type Look = (typeof LOOKS)[number];
/** `find` is a name, number or amount from the question itself. `topic` is only for help. */
export type Asked = { look: Look; find: string; topic: string };
export type Subject = { id: string; ask: string; also: string };
export const LONGEST_QUESTION = 300;

const asked = (look: Look, find = "", topic = ""): Asked => ({ look, find, topic });
/** Words for a person that name nobody. */
const NOBODY =
  /^(?:i|we|you|he|she|it|they|them|that|this|there|who|anyone|anybody|someone|somebody|everyone|everybody|nobody|(?:my|the|a|our|this|that|any|which) (?:customers?|people|person|buyers?|bank|orders?|payments?|money|pos)|customers?|people|money|payments?|orders?|bank|pos)$/i;
const named = (text: string | undefined) => {
  const name = tidy(text ?? "").replace(/^["'“‘]+|["'”’?!.,]+$/g, "");
  return name && !NOBODY.test(name) ? name : "";
};

const WHEN = String.raw`(?:\s+(?:today|yet|yesterday|now|this week|this morning|already|just now))*`;
const PAYER = [
  /\b(?:did|has|have|hav)\s+(.{1,60}?)\s+(?:pay|paid|send|sent|transfer|transferred)\b/i,
  /^(.{1,60}?)\s+(?:don|has|have)\s+(?:pay|paid|send|sent)\b/i,
  new RegExp(
    String.raw`\b(?:payments?|money|transfers?|alerts?|anything|something)\s+from\s+(.{1,60}?)(?:\s+(?:come|came|arrived?|entere?d?|in))*${WHEN}\s*[?!.]*$`,
    "i",
  ),
  new RegExp(String.raw`^(.{1,60}?)\s+(?:paid|sent)(?:\s+(?:me|us))?${WHEN}\s*[?!.]*$`, "i"),
];
const BUYER = [
  /\bwhat\s+does\s+(.{1,60}?)\s+owe\b/i,
  /\bhow\s+much\s+(?:does|do|is)\s+(.{1,60}?)\s+(?:owe|owing)\b/i,
  /\borders?\s+(?:for|from|of|by)\s+(.{1,60}?)\s*[?!.]*$/i,
  /^(?:(?:show|find|open|see)\s+)?(?:me\s+)?(.{1,60}?)(?:'s|’s)\s+orders?\b/i,
];
const first = (patterns: RegExp[], text: string) => {
  for (const pattern of patterns) {
    const name = named(pattern.exec(text)?.[1]);
    if (name) return name;
  }
  return "";
};

const SUM =
  /₦\s?[\d,.]+\s?[km]?\b|\b\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?\b|\b\d+(?:\.\d+)?k\b|\b\d{3,}(?:\.\d{1,2})?\b/i;
const EXPLAIN =
  /^(?:so |and |ok |please |pls |abeg )*(?:how (?:do|does|can|to|should|will|you)|why|what (?:do|does|is|are|if|happens|can)|where (?:do|can|is|are)|can (?:i|you|it|really|this|staff|my)|is (?:the|it safe|my data|ai)|do(?:es)? (?:it|you|this|ai|really)|explain|help)\b/i;

/**
 * Finds what is asked for by plain rules, so that common questions need no AI, no key and no money.
 * When it is not sure it says "none": a wrong answer about money is worse than no answer.
 */
export function understand(question: string, subjects: Subject[]): Asked {
  const text = tidy(question);
  const low = text.toLowerCase();
  const has = (pattern: RegExp) => pattern.test(low);
  // One of our own questions, pressed or typed.
  const own = subjects.find(({ ask }) => nameKey(ask) === nameKey(text));
  if (own) return asked("help", "", own.id);
  const explains = EXPLAIN.test(low);

  if (
    has(
      /\b(?:this|the) (?:order|payment|money|transfer) (?:really )?(?:paid|real|safe|confirmed|proven|approved|owed)\b|\bis (?:this|it) (?:really )?(?:paid|real|confirmed|safe)\b|\b(?:rely on|trust|believe|about|release).{0,12}\bthis\b|\bthis (?:order|payment)\b/,
    )
  )
    return asked("here");

  const order = /\border\s*(?:no\.?|number|#)?\s*(\d{1,15})\b/i.exec(text);
  if (order?.[1]) return asked("order", order[1]);
  // "Who has not paid?" is about nobody by name, and must come before the search for a name.
  if (
    has(
      /\b(?:who|which|anyone|anybody|customers?|orders?)\b.*\b(?:not|never|yet to|haven'?t|hasn'?t|didn'?t|no) (?:yet )?(?:been )?(?:pay|paid|settled?)\b/,
    )
  )
    return asked("owed");
  const buyer = first(BUYER, text);
  if (buyer) return asked("order", buyer);
  const payer = explains ? "" : first(PAYER, text);
  if (payer) return asked("payment", payer);

  const sum = SUM.exec(text)?.[0];
  if (sum && !explains) {
    const plain = tidy(sum).replace(/[.,]+$/, "");
    if (readMoney(plain, "NGN").ok || /^\d{6,}$/.test(plain)) return asked("payment", plain);
  }

  if (!has(/^(?:how (?:do|to|can|does)|why)\b/)) {
    if (
      has(
        /\b(?:owed?|owing|debts?|outstanding|unpaid|not paid|never pay|haven't paid|yet to pay)\b/,
      )
    )
      return asked("owed");
    if (
      has(/\b(?:approv\w+)\b/) &&
      has(/\b(?:which|what|any|how many|show|waiting|need)\b/) &&
      !has(/\bmean\b/)
    )
      return asked("approve");
    if (
      has(
        /\b(?:connections?|pos|bank|tools?|network|webhook)\b.*\b(?:work\w*|down|ok|okay|fine|up|broken|online)\b|\b(?:work\w*|down|broken)\b.*\b(?:connections?|pos|bank|tools?)\b/,
      )
    )
      return asked("connections");
    if (
      has(
        /\b(?:what|anything|something)\b.*\b(?:to do|do now|do next|do first|look at|attention|waiting|wait for me|need me|needs me|urgent)\b|\bwhat needs\b|\bneeds? attention\b/,
      )
    )
      return asked("todo");
    const money = has(
      /\b(?:how much|money|sales?|total|came|come|enter\w*|receiv\w*|arriv\w*|paid|payments?|made|make|collect\w*|summary)\b/,
    );
    if (money && has(/\b(?:today|this morning|so far)\b/)) return asked("today");
    if (money && has(/\b(?:week|7 days|seven days)\b/)) return asked("week");
    if (
      has(
        /\b(?:who|anyone|anybody)\b.*\b(?:paid|pay|sent)\b|\b(?:latest|last|recent|newest|new) (?:payments?|money|transfers?|alerts?)\b/,
      )
    )
      return asked("payment");
    if (has(/\b(?:latest|last|recent|newest) orders?\b/)) return asked("order");
  }
  const topic = subjectOf(low, subjects);
  return topic ? asked("help", "", topic) : asked("none");
}

const SMALL = new Set(
  "a an and are as at be been but by can did do does for from get had has have how i if in into is it its just me my no not of on or our out so some that the their them then there these they this to up us use was we were what when where which who why will with work you your about any please want need see show tell mean means really paid".split(
    " ",
  ),
);
const words = (text: string) => [
  ...new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length > 1 && !SMALL.has(word))
      .map((word) => (word.length > 4 ? word.replace(/(?:ing|ed|es|s)$/, "") : word)),
  ),
];
/** The answer whose words fit best. A word that many answers share says little, so it counts for less. */
function subjectOf(question: string, subjects: Subject[]): string {
  const all = subjects.map(({ id, ask, also }) => ({ id, of: words(ask), also: words(also) }));
  const asks = words(question);
  if (!asks.length) return "";
  const weigh = (word: string) =>
    1 / Math.max(1, all.filter(({ of, also }) => of.includes(word) || also.includes(word)).length);
  const scored = all
    .map(({ id, of, also }) => ({
      id,
      score: asks.reduce(
        (sum, word) => sum + (of.includes(word) ? 1.5 : also.includes(word) ? 1 : 0) * weigh(word),
        0,
      ),
      hits: asks.filter((word) => of.includes(word) || also.includes(word)).length,
    }))
    .sort((a, b) => b.score - a.score);
  const [best, next] = scored;
  if (!best || best.score < 0.5 || best.hits * 2 < asks.length) return "";
  return next && best.score - next.score < 0.1 ? "" : best.id;
}

/**
 * Checks what a model made of a question. It may only choose from the lists above, and what it wants
 * to find must stand in the question. Anything else makes the answer useless, not partly useful.
 */
export function readAsked(
  given: unknown,
  question: string,
  subjects: Subject[],
): Asked | undefined {
  if (typeof given !== "object" || given === null) return undefined;
  if (Object.keys(given).sort().join() !== "find,look,topic") return undefined;
  const { look, find, topic } = given as Record<string, unknown>;
  if (!LOOKS.includes(look as Look) || typeof find !== "string" || typeof topic !== "string")
    return undefined;
  if (look === "help")
    return subjects.some(({ id }) => id === topic) ? asked("help", "", topic) : undefined;
  if (look !== "payment" && look !== "order") return asked(look as Look);
  const wanted = tidy(find);
  if (wanted && (wanted.length > 60 || !nameKey(question).includes(nameKey(wanted))))
    return undefined;
  return asked(look, wanted);
}
