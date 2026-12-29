/** What is known about one connection that sends messages. Times in milliseconds. */
export type Facts = {
  /** The newest message that was kept. */
  last: number | undefined;
  /**
   * How many messages came in the weeks before, over the same hours of the week as the silence since
   * the last one. A week we were not yet connected is left out.
   */
  before: number[];
  /** How many of the newest messages, one after another, could not be read at all. */
  unreadable: number;
  /** The newest message refused because its signature did not hold, or its key did not open. */
  badSignature: number | undefined;
  keyNotOpened: number | undefined;
  /** Payments newer than the last one it told us, which we only know from looking them up. */
  untold: number;
  /** Why the newest look-up failed. */
  lookup: string | undefined;
  /** It is a mailbox that we open. Nothing arrives by itself, so a failing look-up hides everything. */
  mail?: boolean;
  /** Approved orders that do not get there: how many, and why the newest does not. */
  stuck?: { count: number; code: string };
};
export type Trouble =
  | { what: "refused" | "locked" | "unproven" }
  | { what: "unreadable" | "untold"; count: number }
  | { what: "quiet"; since: number }
  | { what: "stuck"; count: number; code: string }
  | { what: "lookup" | "mailbox"; code: string };

const HOUR = 3_600_000;
const WEEK = 168 * HOUR;
/** Fewer than this can be missing by chance. A slow shop is therefore noticed later than a busy one. */
const USUAL = 5;

/** What the owner should hear about, worst first. A closed shop sends nothing, so it is compared with itself. */
export function troubles(facts: Facts, now: number): Trouble[] {
  const { last, unreadable, badSignature, keyNotOpened, untold, lookup, mail } = facts;
  const found: Trouble[] = [];
  if (mail && lookup) found.push({ what: "mailbox", code: lookup });
  const since = (time: number | undefined) => time !== undefined && time > (last ?? 0);
  // A good message after a refused one means the key is right, and the other was not from them.
  if (since(keyNotOpened)) found.push({ what: "locked" });
  else if (since(badSignature)) found.push({ what: mail ? "unproven" : "refused" });
  if (unreadable) found.push({ what: "unreadable", count: unreadable });
  if (untold) found.push({ what: "untold", count: untold });
  else if (last !== undefined && quiet(facts.before, now - last))
    found.push({ what: "quiet", since: last });
  if (facts.stuck) found.push({ what: "stuck", ...facts.stuck });
  if (lookup && !mail) found.push({ what: "lookup", code: lookup });
  return found;
}

function quiet(before: number[], silence: number): boolean {
  if (silence < HOUR) return false;
  if (silence >= WEEK) return true;
  if (before.length < 3) return false;
  // One of four weeks may be a holiday. With only three, all must agree.
  const [least = 0, next = 0] = [...before].sort((a, b) => a - b);
  return (before.length > 3 ? next : least) >= USUAL;
}
