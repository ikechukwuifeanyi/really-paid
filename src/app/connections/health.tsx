import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { cache } from "react";
import { type Trouble, troubles } from "../../core/health.ts";
import { showWhen } from "../../core/when.ts";
import { healthFacts } from "../../db/health.ts";
import { database } from "../../db/pool.ts";
import { whyNot } from "../orders/going-out.tsx";
import { lookupProblem, mailboxProblem } from "./lumps.tsx";

export type Sick = { id: string; label: string; found: Trouble[] };

/** Every connection that sends messages by itself, and what is wrong with it. Asked once a screen. */
export const watched = cache(async () => {
  const now = Date.now();
  const all = await healthFacts(database(), new Date(now));
  return {
    now,
    all: all.map(({ id, label, facts }) => ({ id, label, found: troubles(facts, now) })),
  };
});
export const sickConnections = async (): Promise<Sick[]> =>
  (await watched()).all.filter(({ found }) => found.length);

/** What is wrong, and the one thing to do about it. */
export function inWords(trouble: Trouble, label: string): string {
  switch (trouble.what) {
    case "refused":
      return "Messages come in, but the saved key does not match, so we refuse them. Copy the key again. Until then, payments or orders may be missing.";
    case "locked":
      return "Messages come in, but we can't open the saved key, so we refuse them. Paste the key again. Until then, payments or orders may be missing.";
    case "unproven":
      return "An email says it is from your bank, but it has no proof from the bank. We did not count it. If it was real, set your mail to forward alerts automatically, not by hand.";
    case "mailbox":
      return mailboxProblem(trouble.code);
    case "unreadable":
      return trouble.count === 1
        ? "We could not read the newest message. We kept it. Open the connection to see why."
        : `The newest ${trouble.count === 100 ? "100 or more" : trouble.count} messages could not be read. We kept them. The tool may have changed how it writes them. Use your bank statement until this is fixed.`;
    case "untold":
      return `We found ${trouble.count === 1 ? "1 payment or order" : `${trouble.count} payments or orders`} only when we checked. No message came to us. Check that sending is still on there, and that the address is right.`;
    case "quiet":
      return `Nothing has arrived since ${showWhen({ from: trouble.since, to: trouble.since })}, and that is longer than usual. If your shop is closed, this is normal. If not, check the address and key there.`;
    case "stuck":
      return `${trouble.count === 1 ? "1 approved order is" : `${trouble.count} approved orders are`} still not there. ${whyNot(trouble.code)}`;
    case "lookup":
      return lookupProblem(trouble.code, label);
  }
}

/**
 * A look-up that fails for an hour hides nothing while messages still arrive, and an order that did
 * not get to another program is not missing here.
 */
export const mayBeMissing = (sick: Sick[]) =>
  sick
    .map((one) => ({
      ...one,
      found: one.found.filter(({ what }) => what !== "lookup" && what !== "stuck"),
    }))
    .filter(({ found }) => found.length);

/** On the first screen, because someone may be about to release goods. */
export const SomethingWrong = ({ sick, manage }: { sick: Sick[]; manage: boolean }) =>
  sick.length > 0 && (
    <section aria-labelledby="sick" className="warning">
      <h2 id="sick">
        <TriangleAlert size={20} aria-hidden="true" />
        Payments or orders may be missing
      </h2>
      <ul>
        {sick.map(({ id, label, found }) => (
          <li key={id}>
            {manage ? <Link href={`/connections/${id}`}>{label}</Link> : <strong>{label}</strong>}:{" "}
            {found[0] && inWords(found[0], label)}
          </li>
        ))}
      </ul>
    </section>
  );
