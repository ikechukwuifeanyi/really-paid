import type { Drawn, Operation } from "../connections/contract.ts";
import type { FileKind } from "../core/files.ts";

export type Problem =
  | "key"
  | "money"
  | "busy"
  | "refused"
  | "too_slow"
  | "unreachable"
  | "declined"
  | "cut_short"
  | "strange";

/** A photo, or a PDF whose pages are pictures. */
export type Picture = { kind: FileKind; body: Buffer; pages: number };
/** One question for a model: what it must do, the only words it gets, and the shape of its answer. */
export type Ask = { rules: string; words: string; name: string; shape: object; most: number } & {
  /** Sent whole, before the words: nothing in it can be hidden. */
  picture?: Picture;
};

/** What a company's reply holds. The reason comes before the words: a cut answer may look complete. */
export type Reply = {
  problem?: Problem | undefined;
  said?: unknown;
  /** Tokens, as the company counts them for its bill. Output includes what the model thought. */
  input?: unknown;
  output?: unknown;
};

/** In billionths of a dollar for one token: $4 for a million is 4,000. */
export type Price = { id: string; name: string; input: bigint; output: bigint } & {
  /** It reads words only. */
  wordsOnly?: true;
};

/**
 * An AI company the owner can choose. It only says how to ask and how to read the reply. What is
 * asked, what is hidden, what may be spent and what counts as an answer are the same for all.
 */
export type Company = {
  id: string;
  /** What people know it by, and who makes it. */
  title: string;
  name: string;
  /** Its own logo, from its own site, unchanged. */
  logo: Drawn;
  /** Finishes "sent to …". */
  place: string;
  /** What it says it does with the words, and where. The owner sees this before agreeing. */
  terms: string;
  prices: { read: string; note?: string };
  models: Price[];
  key: { hint: string; shape: RegExp; wrong: string };
  /** "ask" and "check-key", and nothing else. */
  operations: Operation[];
  headers: (key: string) => Record<string, string>;
  body: (model: string, ask: Ask) => Record<string, unknown>;
  /** The most tokens one photo, or one page of a PDF, is counted as. */
  picture: { tokens: number; pdf: boolean };
  reply: (json: Json) => Reply;
  /** Where its errors differ from what the status alone says. */
  refusal?: (status: number, json: Json) => Problem | undefined;
  /** Its keys may be limited to asking, and then can't list models. That is no reason to refuse one. */
  narrowKeys?: boolean;
};

// biome-ignore lint/suspicious/noExplicitAny: an outside reply can hold anything, and is checked where it is used
export type Json = any;

export const base64 = ({ body }: Picture) => body.toString("base64");
export const dataUrl = (picture: Picture) => `data:${picture.kind};base64,${base64(picture)}`;
export const isPdf = ({ kind }: Picture) => kind === "application/pdf";

export const bearer = (key: string) => ({ authorization: `Bearer ${key}` });
