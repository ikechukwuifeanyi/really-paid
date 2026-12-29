import { appUrl } from "../config.ts";
import { CallRefused, guardedClient } from "../connections/client.ts";
import type { Call, Operation } from "../connections/contract.ts";
import { noteAlerts, type Outgoing, type Result, settleAlert, takeAlerts } from "../db/alerts.ts";
import { mailboxIn, sendMail } from "./mail.ts";
import { close, phoneIn, proof, pushTo } from "./push.ts";

type Open = Outgoing & { address: string };
type Desk = Parameters<typeof noteAlerts>[0];
export type Wires = { client: (operations: Operation[]) => Call; mail: typeof sendMail };
const REAL: Wires = { client: guardedClient, mail: sendMail };

/** https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks */
export const SLACK = /^https:\/\/hooks\.slack\.com\/services\/[A-Z0-9]+\/[A-Z0-9]+\/[A-Za-z0-9]+$/;

/** Notes what is new, then sends what has to go out. */
export async function tell(pool: Desk, master: () => string, wires: Partial<Wires> = {}) {
  await noteAlerts(pool);
  const all = await takeAlerts(pool, master);
  await Promise.all(
    all.map(async (one) => settleAlert(pool, one, await send(one, master, { ...REAL, ...wires }))),
  );
  return all.length;
}

async function send(taken: Outgoing, master: () => string, wires: Wires): Promise<Result> {
  if (taken.address === undefined) return { gone: "locked" };
  const one = { ...taken, address: taken.address };
  try {
    if (one.kind === "slack") return await toSlack(one, wires);
    if (one.kind === "email") return await toMail(one, wires);
    return await toPhone(one, master, wires);
  } catch (error) {
    if (error instanceof CallRefused) return { again: "down" };
    throw error;
  }
}

async function toPhone({ words, address }: Open, master: () => string, wires: Wires) {
  const phone = phoneIn(address);
  if (!phone) return { gone: "strange" };
  const { operation, query } = pushTo(phone);
  const site = appUrl();
  // Whom the carrier can ask when something is wrong. It takes only an https address.
  const contact = site.startsWith("https:")
    ? site
    : "https://github.com/ikechukwuifeanyi/really-paid";
  const { status } = await wires.client([operation])("push", {
    query,
    headers: {
      authorization: proof(master(), phone.endpoint, contact),
      ...{ ttl: "86400", urgency: "high", "content-encoding": "aes128gcm" },
    },
    bytes: close(words, phone),
  });
  if (status === 404 || status === 410) return { gone: "gone" };
  if (status === 401 || status === 403) return { gone: "key" }; // the master key was changed
  return status < 300 ? "sent" : { again: "refused" };
}

async function toSlack({ words, address }: Open, wires: Wires): Promise<Result> {
  if (!SLACK.test(address)) return { gone: "strange" };
  const hook: Operation = { name: "say", method: "POST", url: address, effect: "alert" };
  const { status } = await wires.client([hook])("say", {
    body: { text: `*Really Paid*\n${words}\n<${appUrl()}|Open it>` },
  });
  if (status < 300) return "sent";
  // 403, 404 and 410: the webhook, its channel or its workspace is no longer there.
  return [403, 404, 410].includes(status) ? { gone: "gone" } : { again: "refused" };
}

async function toMail({ words, address }: Open, wires: Wires): Promise<Result> {
  const mailbox = mailboxIn(address);
  if (!mailbox) return { gone: "strange" };
  const [first = ""] = words.split("\n");
  const said = await wires.mail(mailbox, `Really Paid: ${first}`, `${words}\n\n${appUrl()}\n`);
  if (said === "sent") return said;
  return said === "key" ? { gone: "key" } : { again: said };
}
