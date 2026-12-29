import { createHash } from "node:crypto";
import { resolve as ask } from "node:dns/promises";
import { dkimVerify } from "mailauth/lib/dkim/verify";
import PostalMime from "postal-mime";
import { newWords, wordsOfHtml } from "../core/mail.ts";

export type Resolver = (name: string, kind: string) => Promise<string[][]>;
const REAL = ask as unknown as Resolver;

/** A name server didn't answer, so nobody can say yet whether a signature holds. */
export class NotYet extends Error {
  readonly code = "names_down";
}

/** What an alert's meaning rests on. A line that the signature leaves open could be changed on the way. */
const SEALED = ["from", "to", "subject"];

/**
 * Did the company that owns the sender's address sign this whole email? `arrived` is when our own mail
 * server got it, because a signature can be made to last only some days.
 */
export async function signed(raw: Buffer, arrived: Date, resolver = REAL): Promise<boolean> {
  const { results } = await dkimVerify(raw, {
    ...{ resolver: resolver as never, curTime: arrived },
    ...{ maxSignatures: 5, minBitLength: 1024, rejectRsaSha1: true },
  });
  const good = results.some(({ status, canonBodyLengthLimited, signingHeaders }) => {
    const keys = String(signingHeaders?.keys ?? "")
      .toLowerCase()
      .split(/[\s:,]+/);
    return (
      status.result === "pass" &&
      Boolean(status.aligned) &&
      canonBodyLengthLimited === false &&
      SEALED.every((name) => keys.includes(name))
    );
  });
  // Only the sender's own signature is worth waiting for. Anyone can add one whose name server is silent.
  if (!good && results.some(({ status }) => status.result === "temperror" && status.aligned))
    throw new NotYet();
  return good;
}

export type Mail = {
  from: string;
  name: string;
  to: string;
  subject: string;
  id: string;
  /** All that it says: tables and all, and only what is new. */
  whole: string;
  fresh: string;
  automatic: boolean;
  files: boolean;
};

const ROBOT =
  /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?|notifications?|alerts?)\b/i;

/** Nothing means that it can't be read safely, such as an email that names two senders. */
export async function openMail(raw: Buffer): Promise<Mail | undefined> {
  const mail = await new PostalMime({
    ...{ maxNestingDepth: 20, maxHeadersSize: 256 * 1024, maxPartCount: 200 },
    maxRfc822NestingDepth: 0,
  })
    .parse(raw)
    .catch(() => undefined);
  if (!mail) return undefined;
  const all = (name: string) => mail.headers.filter(({ key }) => key.trim() === name);
  // A second one on top would be shown, while the signature is about the first.
  if (SEALED.some((name) => all(name).length > 1)) return undefined;
  const from = mail.from?.address?.toLowerCase();
  if (!from) return undefined;
  const text = mail.text?.trim() ? mail.text : "";
  const html = mail.html ? wordsOfHtml(mail.html) : "";
  const says = (name: string, what: RegExp) => all(name).some(({ value }) => what.test(value));
  return {
    ...{ from, name: mail.from?.name ?? "", subject: mail.subject?.trim() ?? "" },
    to: (mail.to ?? [])
      .flatMap((one) => (one.address ? [one.address.toLowerCase()] : []))
      .sort()
      .join(", "),
    id: mail.messageId ?? createHash("sha256").update(raw).digest("hex"),
    ...{ whole: html || text, fresh: newWords(text || html) },
    files: mail.attachments.some(({ disposition }) => disposition === "attachment"),
    automatic:
      ROBOT.test(from) ||
      says("auto-submitted", /^\s*auto-/i) ||
      says("precedence", /bulk|list|junk/i) ||
      all("list-id").length + all("list-unsubscribe").length > 0,
  };
}
