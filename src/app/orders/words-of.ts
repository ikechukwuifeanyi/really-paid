import { LONGEST_MESSAGE } from "./message.tsx";

/** What a customer wrote, as it can be kept, or what is wrong with it. */
export function wordsOf(given: string): { words: string } | { problem: string } {
  // A browser sends each new line as two characters, which it didn't count when it was typed.
  const words = given.replaceAll("\r\n", "\n");
  if (!words.trim()) return { problem: "Paste what the customer wrote." };
  if (words.length > LONGEST_MESSAGE)
    return { problem: "It is longer than 10,000 characters. Paste only the order." };
  if (words.includes("\0")) return { problem: "This is not text. Paste only the words." };
  return { words };
}
