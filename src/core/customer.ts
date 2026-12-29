import type { Content } from "./arriving.ts";
import { nameKey, readPhone, tidy } from "./words.ts";

/** What stands where a customer was. The database writes the same words: migration 0033. */
export const NOBODY = "Removed customer";
export const GONE = "Removed at the customer's request.";

export type Sought = { name: string; phone?: string | undefined };

export function readSought(name: string, phone: string): { sought: Sought } | { problem: string } {
  const [who, number] = [tidy(name), phone.trim()];
  const read = number ? readPhone(number) : undefined;
  if (number && !read) return { problem: "That phone number can’t be read. Try 0803 123 4567." };
  if (who && !wordsOf(who).length) return { problem: "Type the customer’s name in letters." };
  if (nameKey(who) === nameKey(NOBODY)) return { problem: "That customer was removed already." };
  if (!read && wordsOf(who).join("").length < 2)
    return { problem: "Type the customer’s name, their phone number, or both." };
  return { sought: { name: who, ...(read && { phone: read }) } };
}

const plain = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const wordsOf = (text: string) => plain(text).match(/[\p{L}\p{N}]+/gu) ?? [];

/** "same": this very name, however it is written. "maybe": it holds every word of it, or the other way round. */
export function fits(sought: string, name: string): "same" | "maybe" | undefined {
  if (!wordsOf(sought).length || name === NOBODY) return undefined;
  if (nameKey(sought) === nameKey(name)) return "same";
  const [a, b] = [new Set(wordsOf(sought)), new Set(wordsOf(name))];
  const within = (small: Set<string>, large: Set<string>) => [...small].every((w) => large.has(w));
  // One word alone, such as "Ada", is too little to find "Ada Obi" from the longer side.
  return within(a, b) || (b.size > 1 && within(b, a)) ? "maybe" : undefined;
}

/** The last ten figures: the same in "+234 803 123 4567" and "0803 123 4567". */
export const phoneTail = (phone: string) => phone.replace(/\D/g, "").slice(-10);

const near = (words: string[], whole: (word: string) => string) => {
  const line = (all: string[]) => all.map(whole).join(".{1,60}");
  return words.length > 1 ? `${line(words)}|${line([...words].reverse())}` : line(words);
};
/** For PostgreSQL: the name's words near each other, in a text that was made plain. */
export const inText = (name: string) => near(wordsOf(name), (word) => String.raw`\m${word}\M`);

const small = (text: string) => text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
/** How a letter outside plain English looks there, in UTF-8 and as JSON writes it. */
const asBytes = (word: string) =>
  word.replace(/[^\p{ASCII}]/gu, (one) =>
    [...Buffer.from(one)].map((byte) => String.raw`\\${byte.toString(8)}`).join(""),
  );
const asJson = (word: string) =>
  word.replace(
    /[\u0080-\uffff]/g,
    (unit) => String.raw`\\\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

/**
 * For PostgreSQL: the same in an original as it came, written out with `encode(body, 'escape')`. The
 * name can be there with or without its accents.
 */
export function inBytes(name: string): string {
  const words = name.normalize("NFC").match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];
  return near(words, (word) => {
    const cased = [word, word.toLowerCase(), word.toUpperCase()];
    const accented = cased.flatMap((one) => [one, one.normalize("NFD")]);
    const ways = accented.flatMap((one) => [asBytes(one), asJson(one)]).map(small);
    // Only a word in plain letters has edges that the database can see.
    const plainly = String.raw`\m${plain(word)}\M`;
    return `(?:${[...new Set([plainly, ...ways.filter((way) => way.includes("\\"))])].join("|")})`;
  });
}

/** What a shop says of an order whose customer was removed. */
export const nameless = <C extends Pick<Content, "typed" | "words">>(content: C): C => ({
  ...content,
  typed: { ...content.typed, customer: NOBODY, note: "" },
  ...(content.words && { words: GONE }),
});
