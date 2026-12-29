import { productFinder } from "./checks.ts";
import type { ListLine } from "./lists.ts";
import type { Answer } from "./reading.ts";
import { nameKey, readPhone } from "./words.ts";

/** Changes when these rules do, so that a result says which ones it measured. */
export const RULES = 3;

/**
 * Reads an order without AI: a product from the owner's list, with a number beside it. It is free, and
 * nothing leaves the copy. It knows few words, so it says when it met one that it doesn't know.
 */
const words = (text: string) => new Set(text.split(" "));
const NAMED = "one two three four five six seven eight nine ten eleven twelve".split(" ");
const PACKS = "bag carton pack tin gallon crate bottle sachet piece roll cup box dozen".split(" ");
/** Words that change nothing about an order. "Not", "or", "if" and "instead" must never be here. */
const PLAIN = words(
  "a abeg afternoon also am and are be boss bring buy carry come day dear dey evening for get give good hello help hi i in is kindly like ma madam make me morning my need of oga ok okay order our please pls plz sir send supply thank thanks the to una us want we will with would you",
);
const NO_ORDER =
  /\b(how much|price of|do you have|you get|cancel|no more|remove|don pay|paid|don't|not)\b/i;
const CHANGED = /\b(sorry|make it|instead|change|rather|no be)\b/i;
const APART = /[;+]|[,.](?!\d)|\b(?:and|plus|also|then)\b|&/gi;
const HIDDEN = "[number hidden]";
const MOST_PACK_WORDS = 2;

type Word = { text: string; from: number; to: number };
type Place = { from: number; to: number };

const many = (word: string) => {
  if (/^\d+([.,]\d+)*$/.test(word)) return word;
  const at = NAMED.indexOf(word.toLowerCase());
  return at < 0 ? undefined : String(at + 1);
};
const isPack = (word: string) =>
  PACKS.some((pack) => [pack, `${pack}s`, `${pack}es`].includes(word.toLowerCase()));
/** "50kg" may be typed as "50 kg", so it counts as two. */
const count = (name: string) => name.match(/\d+(?:[.,]\d+)*|\p{L}+/gu)?.length ?? 0;

const wordsIn = (part: string): Word[] =>
  [
    ...part
      .replaceAll(HIDDEN, " ".repeat(HIDDEN.length))
      .matchAll(/[\p{L}\p{N}]+(?:[.,']\p{N}+|['’]\p{L}+)*/gu),
  ].map((m) => ({ text: m[0], from: m.index, to: m.index + m[0].length }));

/** Every product in these words, the longest name first, as places in the list of words. */
function productsIn(part: string, all: Word[], known: (name: string) => boolean, longest: number) {
  const fits: Place[] = [];
  for (let from = 0; from < all.length; from++)
    for (let to = Math.min(all.length, from + longest); to > from; to--)
      if (known(part.slice(all[from]?.from, all[to - 1]?.to))) fits.push({ from, to });
  const taken: Place[] = [];
  for (const fit of fits.sort((a, b) => b.to - b.from - (a.to - a.from) || a.from - b.from))
    if (!taken.some(({ from, to }) => fit.from < to && fit.to > from)) taken.push(fit);
  return taken.sort((a, b) => a.from - b.from);
}

/** The parts of one line of a message. "Rice, 50 kg" stays whole when the list calls it that. */
function partsOf(line: string, products: (part: string, all: Word[]) => Place[]) {
  const all = wordsIn(line);
  const names = products(line, all).map(({ from, to }) => [all[from]?.from, all[to - 1]?.to]);
  const parts: string[] = [];
  let start = 0;
  for (const { index, 0: mark } of line.matchAll(APART)) {
    if (names.some(([from = 0, to = 0]) => index > from && index < to)) continue;
    parts.push(line.slice(start, index));
    start = index + mark.length;
  }
  return [...parts, line.slice(start)];
}

export function readByRules(message: string, products: ListLine[]): Answer {
  const find = productFinder(products);
  const known = (name: string) =>
    Boolean(find(name) ?? PACKS.map((pack) => find(`${name} ${pack}`)).find(Boolean));
  const longest = Math.max(0, ...products.map(({ name }) => count(name))) + MOST_PACK_WORDS;
  const lines: Answer["lines"] = [];
  let more = false;
  const inIt = (part: string, all: Word[]) => productsIn(part, all, known, longest);
  for (const part of message.split("\n").flatMap((line) => partsOf(line, inIt))) {
    const all = wordsIn(part);
    const found = inIt(part, all);
    if (!found.length || NO_ORDER.test(part)) {
      if (all.some(({ text }) => !PLAIN.has(text.toLowerCase()))) more = true;
      continue;
    }
    // "2 bags garri 3 bags beans", or "garri 2 bags beans 3 bags": where one line ends.
    const first = found[0] as Place;
    const before = all.slice(0, first.from).some(({ text }) => many(text));
    const ends = found.map((place, i) =>
      i === found.length - 1 ? all.length : before ? place.to : (found[i + 1] as Place).from,
    );
    for (const [i, place] of found.entries()) {
      const others = all
        .map((word, at) => ({ ...word, at }))
        .slice(ends[i - 1] ?? 0, ends[i])
        .filter(({ at }) => at < place.from || at >= place.to);
      const number = others.find(({ text }) => many(text));
      const pack = others.find(({ text }) => isPack(text));
      const used = [place.from, place.to - 1, number?.at, pack?.at].filter(
        (at) => at !== undefined,
      );
      const [start, end] = [all[Math.min(...used)], all[Math.max(...used)]];
      if (others.some((word) => !used.includes(word.at) && !PLAIN.has(word.text.toLowerCase())))
        more = true;
      lines.push({
        words: part.slice(start?.from, end?.to),
        product: part.slice(all[place.from]?.from, all[place.to - 1]?.to),
        quantity: number ? (many(number.text) ?? "") : "",
        unit: pack?.text ?? "",
        unsure: CHANGED.test(message),
      });
    }
  }
  return { lines, more };
}

/**
 * The one customer on the list whose number, or whole name of two words or more, stands in a message.
 * Undefined when there is none, or more than one. It may be the person the goods go to, so it is a
 * suggestion.
 */
export function customerIn(message: string, customers: ListLine[]) {
  const phones = new Set(
    (message.match(/\+?\d(?:[ .()-]{0,2}\d){9,14}/g) ?? []).map(readPhone).filter(Boolean),
  );
  const all = message.match(/[\p{L}\p{N}]+/gu) ?? [];
  const by = (how: "number" | "name", fits: ListLine[]) => {
    const names = [...new Map(fits.map(({ name }) => [nameKey(name), name])).values()];
    return names.length === 1 ? { name: names[0] as string, how } : undefined;
  };
  const byNumber = customers.filter(({ phone }) => phone && phones.has(phone));
  if (byNumber.length) return by("number", byNumber);
  const keys = new Set<string>();
  for (let from = 0; from < all.length; from++)
    for (let to = from + 2; to <= Math.min(all.length, from + 6); to++)
      keys.add(nameKey(all.slice(from, to).join(" ")));
  return by(
    "name",
    customers.filter(({ name }) => count(name) > 1 && keys.has(nameKey(name))),
  );
}
