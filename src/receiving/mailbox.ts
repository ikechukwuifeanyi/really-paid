import { type FetchMessageObject, ImapFlow } from "imapflow";
import { publicAddress } from "../connections/client.ts";
import { type Connector, NotAnswered, type Secrets } from "../connections/contract.ts";
import { noteRefusal } from "../db/health.ts";
import { mailboxesDue, mailboxSource, saveMailbox } from "../db/mailboxes.ts";
import type { LookupDesk } from "./lookup.ts";
import { NotYet, openMail, type Resolver, signed } from "./mail.ts";
import { keep, LIMITS, readNotice } from "./receive.ts";

export type MailDesk = LookupDesk & { wires?: Partial<MailWires> };
/** Replaced in tests only. */
export type MailWires = {
  resolve: typeof publicAddress;
  port: number;
  tls: object;
  names?: Resolver;
  longest: number;
};
const REAL: MailWires = { resolve: publicAddress, port: 993, tls: {}, longest: 15_000 };

const DAY = 86_400_000;
const MB = 1024 * 1024;
/** One round. What is left waits for the next minute, so that one full mailbox doesn't hold up another. */
const MOST = 200;
/** Alerts from before are there to show us how the bank writes them. */
const EARLIER = 30 * DAY;

const codeOf = (error: unknown) => {
  const { code, name } = error as { code?: string; name?: string };
  return (code ?? name ?? "unknown").replaceAll(/\W/g, "_").slice(0, 40) || "unknown";
};
const log = (event: string, error: unknown) =>
  console.error(JSON.stringify({ event, code: codeOf(error) }));

/** Opens it to read only: nothing there is changed, marked as read or deleted. */
async function open(secrets: Secrets, { resolve, port, tls, longest }: MailWires) {
  const { host = "", login: user = "", password: pass = "" } = secrets;
  const { address } = await resolve(host);
  const box = new ImapFlow({
    // Exactly the address that was checked, under the name that its certificate must have.
    ...{ host: address, port, secure: true, servername: host, tls: { ...tls, servername: host } },
    ...{ auth: { user, pass }, logger: false, disableAutoIdle: true },
    ...{ connectionTimeout: longest, greetingTimeout: longest, socketTimeout: longest },
    ...{ maxLineLength: 2 * MB, maxLiteralSize: 4 * MB, maxResponseSize: 8 * MB },
  });
  box.on("error", () => {}); // it also fails what is being asked
  try {
    await box.connect();
    return { box, inbox: await box.mailboxOpen("INBOX", { readOnly: true }) };
  } catch (error) {
    box.close();
    const refused = (error as { authenticationFailed?: boolean }).authenticationFailed;
    throw new NotAnswered(refused ? "key" : "down");
  }
}

/** Do these open the mailbox? Throws when they don't. */
export async function tryMailbox(secrets: Secrets, wires: Partial<MailWires> = {}): Promise<void> {
  const { box } = await open(secrets, { ...REAL, ...wires });
  box.close();
}

/** Fetches what is new in one mailbox. Undefined: this connection has none. */
export async function readMailbox(desk: MailDesk, id: string): Promise<string | "ok" | undefined> {
  const source = await mailboxSource(desk.pool, id);
  const connector = source && desk.connectors.get(source.connector);
  if (!source || !connector?.mail) return undefined;
  const wires = { ...REAL, ...desk.wires };
  let place: { validity: string; last: number } | undefined;
  let box: ImapFlow | undefined;
  let problem: string | undefined;
  try {
    const secrets = await desk.secrets(id);
    if (connector.keys?.some(({ name }) => !secrets[name])) return undefined;
    const opened = await open(secrets, wires);
    box = opened.box;
    const validity = String(opened.inbox.uidValidity);
    const marked = source.validity === validity ? Number(source.last_uid) : 0;
    const worked = source.worked_at?.getTime();
    // Nothing from before this is ever taken, however often a round breaks off.
    const earliest = connector.mail.only
      ? Math.min(Date.now() - EARLIER, worked ? worked - DAY : Number.POSITIVE_INFINITY)
      : // Servers count in whole seconds, and their clocks differ a little from ours.
        source.created_at.getTime() - 60_000;
    const follows = marked > 0 && worked !== undefined;
    const uids = !follows
      ? // The server counts whole days by its own clock, so one more is asked for.
        (await box.search(
          { since: new Date(Math.max(earliest, worked ? worked - DAY : 0) - DAY) },
          { uid: true },
        )) || []
      : opened.inbox.uidNext - 1 > marked
        ? (await box.fetchAll(`${marked + 1}:*`, { uid: true }, { uid: true })).map((m) => m.uid)
        : [];
    const fresh = uids.filter((uid) => uid > marked).sort((a, b) => a - b);
    const now = fresh.slice(0, MOST);
    place = { validity, last: marked };
    const about = now.length
      ? await box.fetchAll(
          now.join(","),
          { uid: true, size: true, internalDate: true, envelope: true },
          { uid: true },
        )
      : [];
    for (const one of about.sort((a, b) => a.uid - b.uid)) {
      const at = new Date(one.internalDate ?? Date.now());
      try {
        if (at.getTime() >= earliest)
          await take(desk, { id, connector, secrets }, box, one, at, wires);
      } catch (error) {
        // This one waits, and is read again from here. What is behind it does not wait with it.
        if (!(error instanceof NotYet)) throw error;
        problem = codeOf(error);
      }
      if (!problem) place.last = one.uid;
    }
    if (!problem && fresh.length <= MOST)
      place.last = Math.max(place.last, opened.inbox.uidNext - 1);
  } catch (error) {
    problem = codeOf(error);
    log("mailbox.failed", error);
  } finally {
    box?.close();
  }
  await saveMailbox(desk.pool, id, { place, ...(problem && { problem }) });
  return problem ?? "ok";
}

/** Keeps one email, or leaves it alone. It throws only for what is worth trying again. */
async function take(
  desk: MailDesk,
  { id, connector, secrets }: { id: string; connector: Connector; secrets: Secrets },
  box: ImapFlow,
  { uid, size = 0, envelope }: FetchMessageObject,
  at: Date,
  { names }: MailWires,
): Promise<void> {
  const only = connector.mail?.only && secrets[connector.mail.only]?.toLowerCase();
  if (connector.mail?.only) {
    if (envelope?.from?.[0]?.address?.toLowerCase() !== only) return;
    // A signature is about every letter, so half of it would prove nothing.
    if (size > 3 * MB) {
      log("mailbox.left_out", { code: "too_large" });
      await noteRefusal(desk.pool, id, "message.bad_signature");
      return;
    }
  }
  const got = await box.fetchOne(
    String(uid),
    // The words come before the files, and nobody writes a megabyte of them.
    { source: only ? true : { maxLength: MB } },
    { uid: true },
  );
  const raw = got ? got.source : undefined;
  if (!raw) return; // deleted since
  const mail = await openMail(raw);
  // It names the bank and can't be read safely, such as one with two senders.
  if (!mail && only) await noteRefusal(desk.pool, id, "message.bad_signature");
  if (!mail || (only && mail.from !== only)) return;
  if (only) {
    const holds = await signed(raw, at, names).catch((error) => {
      if (error instanceof NotYet && Date.now() - at.getTime() < DAY) throw error;
      return false;
    });
    if (!holds) {
      await noteRefusal(desk.pool, id, "message.bad_signature");
      return;
    }
  }
  const { from, name, to, subject, id: number, whole, fresh, automatic, files } = mail;
  const body = only
    ? { to, subject, text: whole }
    : { id: number, from, name, subject, text: fresh, at: at.getTime(), automatic, files };
  const kept = await keep(
    desk,
    { id, connector },
    Buffer.from(JSON.stringify(body)),
    "reported",
    LIMITS,
  );
  if (kept === "full") throw Object.assign(new Error(), { code: "full" });
  // If this fails, the sweep reads it later.
  if (typeof kept === "object")
    await readNotice(desk, kept.id).catch((error) => log("message.read_failed", error));
}

/** Every mailbox whose turn it is. One that fails does not hold up the rest. */
export async function readMailboxesDue(desk: MailDesk): Promise<void> {
  const able = [...desk.connectors.values()].filter(({ mail }) => mail).map(({ name }) => name);
  await Promise.all(
    (await mailboxesDue(desk.pool, able)).map((id) =>
      readMailbox(desk, id).catch((error) => log("mailbox.failed", error)),
    ),
  );
}
