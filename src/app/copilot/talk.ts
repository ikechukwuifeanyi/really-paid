import type { Reply } from "../ask/route.ts";

export type Turn = { id: number; ask: string; reply?: Reply; lost?: true };
/** What the panel holds. `words` is a question that was typed and not sent yet. */
export type Talk = { turns: Turn[]; words: string };

export const NOTHING: Talk = { turns: [], words: "" };
const DAY = 86_400_000;
const MOST = 30;

const isText = (value: unknown): value is string => typeof value === "string";
const isTexts = (value: unknown) => Array.isArray(value) && value.every(isText);
const isHere = (value: unknown) => isText(value) && /^\/(?![/\\])/.test(value);
type Any = Record<string, unknown>;
const isThing = (value: unknown): value is Any =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function isReply(reply: unknown): boolean {
  if (!isThing(reply) || !isTexts(reply.say)) return false;
  const { rows = [], next = [], go } = reply;
  if (!Array.isArray(rows) || !isTexts(next)) return false;
  if (go !== undefined && !(isThing(go) && isHere(go.to) && isText(go.name))) return false;
  return rows.every(
    (row) =>
      isThing(row) &&
      isHere(row.to) &&
      isText(row.name) &&
      [row.about, row.worth, row.word, row.tone].every((v) => v === undefined || isText(v)),
  );
}
const isTurn = (turn: unknown): turn is Turn =>
  isThing(turn) &&
  Number.isSafeInteger(turn.id) &&
  isText(turn.ask) &&
  (turn.reply === undefined || isReply(turn.reply));

/** The newest questions and answers, with whose they are. */
export const writeTalk = (who: string, { turns, words }: Talk) =>
  JSON.stringify({ who, words, turns: turns.slice(-MOST) });

/**
 * What this tab held before the page was loaded again. Nothing, if it was someone else's or is odd.
 * What is older than a day is left out. A question that was still being answered goes back into the box.
 */
export function readTalk(text: string | null, who: string, now: number): Talk {
  let kept: unknown;
  try {
    kept = JSON.parse(text ?? "");
  } catch {
    return NOTHING;
  }
  if (!isThing(kept) || !who || kept.who !== who || !isText(kept.words)) return NOTHING;
  if (!Array.isArray(kept.turns) || !kept.turns.every(isTurn)) return NOTHING;
  const turns: Turn[] = kept.turns.filter(({ id }) => id <= now && now - id < DAY);
  const last = turns.at(-1);
  const open = last && !last.reply && !last.lost ? last : undefined;
  return {
    turns: turns.filter(({ reply, lost }) => reply || lost),
    words: kept.words || (open?.ask ?? ""),
  };
}
