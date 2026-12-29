import { randomInt } from "node:crypto";

/** Without letters and numbers that look alike on paper. */
const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";
const HALF = 5;

/** A code for a lost phone, such as "k7mfq-2xhpd". It is written down, so it is easy to read. */
export function newCode(): string {
  const half = () =>
    Array.from({ length: HALF }, () => LETTERS[randomInt(LETTERS.length)]).join("");
  return `${half()}-${half()}`;
}

/** What someone typed: six numbers from the phone, or a spare code. Anything else is neither. */
export function readCode(text: string): { phone: string } | { spare: string } | undefined {
  const typed = text.toLowerCase().replace(/[\s-]/g, "");
  if (/^\d{6}$/.test(typed)) return { phone: typed };
  if (typed.length !== 2 * HALF || [...typed].some((one) => !LETTERS.includes(one)))
    return undefined;
  return { spare: `${typed.slice(0, HALF)}-${typed.slice(HALF)}` };
}
