import { productFinder } from "./checks.ts";
import { LONGEST_WORDS } from "./files.ts";
import type { ListLine } from "./lists.ts";
import { showMoney } from "./money.ts";
import { MOST_LINES, readQuantity, showQuantity, type TypedLine } from "./order.ts";
import { nameKey, tidy } from "./words.ts";

/** What a model may say about a message, and nothing else. It has no words of its own in it. */
export type Answer = {
  lines: { words: string; product: string; quantity: string; unit: string; unsure: boolean }[];
  /** It saw something about the order that is not in the lines. */
  more: boolean;
  /** Only for a picture: all the words the model saw in it. Nothing proves them but a person's eye. */
  text?: string;
};
export type DraftLine = TypedLine & { from: string; doubts: string[] };
export type Draft = { lines: DraftLine[]; doubts: string[] };

/** What a model writes for something in a picture that it can't read. */
export const UNREAD = "[?]";
const HIDDEN = "[number hidden]";
/** Phone and account numbers, so that they are not sent to anyone. Prices and quantities stay. */
export const hideNumbers = (body: string) =>
  body
    .replaceAll(
      /(?<!\d)(?!\d\d[ .-]\d\d[ .-]\d{4}\b)(?:\+?234[ .-]{0,3}|0)[789](?:[ .-]{0,3}\d){9}(?!\d)/g,
      HIDDEN,
    )
    .replaceAll(/(?<!\d|\d[,.])(?!\d\d[ .-]\d\d[ .-]\d{4}\b)0\d(?:[ .-]?\d){8}(?!\d)/g, HIDDEN)
    .replaceAll(/\+\d(?:[ .()-]{0,2}\d){7,14}(?!\d)/g, HIDDEN)
    .replaceAll(/(?<!\d|\d[,.])\d{10,}(?!\d)/g, HIDDEN);

/** Checks the shape of an answer. Anything unexpected in it makes it useless, not partly useful. */
export const readAnswer = (given: unknown) => check(given, ["lines", "more"]);

/** The same for a picture, where the words themselves are the model's too. */
export function readPicture(given: unknown): Answer | undefined {
  const answer = check(given, ["lines", "more", "text"]);
  return typeof answer?.text === "string" &&
    answer.text.length <= LONGEST_WORDS &&
    !answer.text.includes("\0")
    ? answer
    : undefined;
}

function check(given: unknown, all: string[]): Answer | undefined {
  const is = (value: unknown, keys: string[]): value is Record<string, unknown> =>
    typeof value === "object" &&
    value !== null &&
    Object.keys(value).sort().join() === [...keys].sort().join();
  if (!is(given, all) || typeof given.more !== "boolean") return undefined;
  if (!Array.isArray(given.lines) || given.lines.length > MOST_LINES) return undefined;
  for (const line of given.lines) {
    if (!is(line, ["words", "product", "quantity", "unit", "unsure"])) return undefined;
    const { unsure, ...texts } = line;
    if (typeof unsure !== "boolean") return undefined;
    if (Object.values(texts).some((t) => typeof t !== "string" || t.length > 500)) return undefined;
  }
  return given as Answer;
}

type Span = { from: number; to: number };
/** Every place where these exact words stand, as whole words: "5 rice" is not in "15 rice" or "1.5 rice". */
function places(text: string, words: string): Span[] {
  const parts = tidy(words)
    .split(" ")
    .filter(Boolean)
    .map((part) => part.replaceAll(/[\\^$.*+?()[\]{}|/]/g, "\\$&"));
  if (!parts.length) return [];
  const exact = new RegExp(
    `(?<![\\p{L}\\p{N}]|\\d[.,/])${parts.join("\\s+")}(?![\\p{L}\\p{N}]|[.,/]\\d)`,
    "giu",
  );
  return [...text.matchAll(exact)].map((m) => ({ from: m.index, to: m.index + m[0].length }));
}
const blank = (text: string, { from, to }: Span) =>
  text.slice(0, from) + text.slice(from, to).replaceAll(/[^\n]/g, " ") + text.slice(to);

const NAMED: Record<string, bigint> = Object.fromEntries(
  "one two three four five six seven eight nine ten eleven twelve"
    .split(" ")
    .map((word, i) => [word, BigInt(i + 1) * 1000n]),
);
/** "₦5000", "N5,000" or "5000 naira": what it costs, or what they have, and never how many. */
const MONEY =
  /(?:[₦#]\s*|(?<!\p{L})(?:ngn\s*|n))\d+(?:[.,]\d+)*k?|\d+(?:[.,]\d+)*k?\s*(?:₦|(?:naira|ngn)(?!\p{L}))/giu;
/** The numbers in some words. Undefined stands for one that we can't be sure of, such as "2k" or "½". */
function numbersIn(text: string): (bigint | undefined)[] {
  const found = text
    .toLowerCase()
    .replaceAll(MONEY, " 0k ")
    .matchAll(/\d+(?:[.,]\d+)*(k(?!\p{L}))?|\p{No}|\p{L}+/gu);
  return [...found].flatMap(([one, thousands]) => {
    if (/^\p{L}/u.test(one)) {
      if (["half", "dozen", "hundred", "thousand"].includes(one)) return [undefined];
      return one in NAMED ? [NAMED[one]] : [];
    }
    return [thousands ? undefined : readQuantity(one)];
  });
}

/** "bags" is also tried as "bag", and "boxes" as "box". */
const singles = (unit: string) => [unit, unit.replace(/s$/i, ""), unit.replace(/es$/i, "")];
const MOST_SHOWN = 5;

/**
 * Turns an answer into a draft for a person. Every word on it must stand in the message, or it is left
 * out. A price comes only from the owner's list, and anything not certain is a doubt to look at.
 */
export function draftFrom(message: string, answer: Answer, products: ListLine[] = []): Draft {
  const find = productFinder(products);
  const draft: Draft = { lines: [], doubts: [] };
  const money = [...message.matchAll(MONEY)].map((m) => [m.index, m.index + m[0].length] as const);
  let rest = message;
  let strange = 0;
  for (const { words, product, quantity, unit, unsure } of answer.lines) {
    const doubts: string[] = [];
    const unused = places(rest, words)[0];
    const at = unused ?? places(message, words)[0];
    const name = tidy(product);
    const parts = name.split(" ").filter(Boolean);
    const from = at && message.slice(at.from, at.to);
    if (!at || !from || !parts.length || parts.some((part) => !places(from, part).length)) {
      strange++;
      continue;
    }
    if (unused) rest = blank(rest, unused);
    else doubts.push("Another line already used these words.");

    let others = from;
    for (const part of parts) {
      const [place] = places(others, part);
      if (place) others = blank(others, place);
    }
    const many = readQuantity(quantity);
    const written = numbersIn(others);
    // "5000" out of "5000 naira": the words that were given back hide that it is money.
    const cut = money.some(
      ([start, end]) => start < at.to && end > at.from && (start < at.from || end > at.to),
    );
    if (!written.length) doubts.push("It is not clear how many they want.");
    else if (cut || written.length > 1 || !quantity.trim() || written[0] !== many)
      doubts.push("Check how many. The number is not clear.");
    if (from.includes(UNREAD)) doubts.push("We could not read part of it.");
    if (unsure) doubts.push("The words are not clear.");

    const pack = tidy(unit);
    const isWritten = pack && [pack, `${pack}s`, `${pack}es`].some((u) => places(from, u).length);
    if (pack && !isWritten) doubts.push("Check the size or the pack.");
    const packs = isWritten ? singles(pack) : [];
    const bare = find(name);
    // "2 bags R50": the code names one product, and it is sold by the bag.
    const same = packs.some((u) => bare?.unit && nameKey(u) === nameKey(bare.unit));
    const listed = same ? bare : packs.map((u) => find(`${name} ${u}`)).find(Boolean);
    let [what, price] = [isWritten ? `${name} ${pack}` : name, ""];
    if (listed || (bare && !isWritten) || (bare && !bare.unit)) {
      const sure = (listed ?? bare) as ListLine;
      // The name alone could be a tin or a carton, so then the pack is part of it.
      what = find(sure.name) || !sure.unit ? sure.name : `${sure.name} ${sure.unit}`;
      if (sure.amount === undefined) doubts.push("Your list has no price for it.");
      else price = showMoney({ minor: sure.amount, currency: "NGN" });
      if (!listed && sure.unit)
        doubts.push(`They did not say “${sure.unit}”. Your price is for one ${sure.unit}.`);
      if (!listed && isWritten)
        doubts.push(`They wrote “${pack}”. Your list does not say what one is.`);
    } else if (bare)
      doubts.push(`They wrote “${pack}”, and your price is for one ${bare.unit}. Type the price.`);
    else doubts.push("We are not sure which product this is. Type the price.");
    draft.lines.push({
      ...{ what: what.slice(0, 200), quantity: many ? showQuantity(many) : "", price },
      ...{ from: tidy(from), doubts },
    });
  }
  if (strange)
    draft.doubts.push(
      "Part of the AI's answer was not in the message, so we left it out. Read the whole message.",
    );
  if (answer.more) draft.doubts.push("Something may be missing below.");
  // A line that the model missed is found here, without asking the model.
  const left = rest
    .split("\n")
    .map(tidy)
    .filter((line) => numbersIn(line).length > 0 || line.includes(UNREAD));
  for (const line of left.slice(0, MOST_SHOWN))
    draft.doubts.push(`Not used: “${line.length > 120 ? `${line.slice(0, 120)}…` : line}”`);
  if (left.length > MOST_SHOWN)
    draft.doubts.push(`${left.length - MOST_SHOWN} more parts were not used.`);
  return draft;
}
