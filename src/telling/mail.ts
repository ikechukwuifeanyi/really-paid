import { createTransport } from "nodemailer";
import { publicAddress, siteIn } from "../connections/client.ts";
import { fields, parse } from "../core/fields.ts";

/** The owner's own mail account, which sends the alert, and who gets it. */
export type Mailbox = { host: string; login: string; password: string; to: string };

const ADDRESS = /^[^\s@<>,;:"()[\]\\]{1,64}@[^\s@<>,;:"()[\]\\]{3,190}$/;
export const isEmail = (text: string) => ADDRESS.test(text) && !!siteIn(text.split("@")[1] ?? "");

export function mailboxIn(saved: string): Mailbox | undefined {
  const { host, login, password, to } = fields(parse(Buffer.from(saved)));
  return [host, login, password, to].every((one) => typeof one === "string")
    ? ({ host, login, password, to } as Mailbox)
    : undefined;
}

export type MailWires = {
  resolve: typeof publicAddress;
  /** Closed from the first byte, or opened plainly and closed before the login is said. Never left open. */
  ports: { port: number; closed: boolean }[];
  tls: object;
  longest: number;
};
const REAL: MailWires = {
  resolve: publicAddress,
  ports: [
    { port: 465, closed: true },
    { port: 587, closed: false },
  ],
  tls: {},
  longest: 10_000,
};

type Said = "sent" | "key" | "refused" | "down";
/**
 * One plain message over an encrypted connection. "key": the server refused the login. What the server
 * says is never passed on, because it can hold the address or more.
 */
export async function sendMail(
  mailbox: Mailbox,
  subject: string,
  words: string,
  wires: Partial<MailWires> = {},
): Promise<Said> {
  const all = { ...REAL, ...wires };
  const where = await all.resolve(mailbox.host).catch(() => undefined);
  if (!where) return "down";
  for (const port of all.ports) {
    const said = await over(port, where.address, mailbox, subject, words, all);
    if (said) return said;
  }
  return "down";
}

/** Nothing means that no conversation began there, so another port can be tried without sending twice. */
async function over(
  { port, closed }: MailWires["ports"][number],
  address: string,
  { host, login, password, to }: Mailbox,
  subject: string,
  words: string,
  { tls, longest }: MailWires,
): Promise<Said | undefined> {
  const server = createTransport({
    // Exactly the address that was checked, under the name that its certificate must have.
    ...{
      host: address,
      port,
      secure: closed,
      requireTLS: !closed,
      tls: { ...tls, servername: host },
    },
    auth: { user: login, pass: password },
    ...{ connectionTimeout: longest, greetingTimeout: longest, socketTimeout: longest },
    ...{ disableFileAccess: true, disableUrlAccess: true },
  });
  try {
    await server.sendMail({
      ...{ from: { name: "Really Paid", address: login }, to, subject, text: words },
      headers: { "Auto-Submitted": "auto-generated" }, // so that no holiday reply comes back
    });
    return "sent";
  } catch (error) {
    const {
      code = "",
      responseCode = 0,
      command,
    } = error as {
      code?: string;
      responseCode?: number;
      command?: string;
    };
    if (code === "EAUTH") return "key";
    if (responseCode >= 500) return "refused";
    return command === "CONN" ? undefined : "down";
  } finally {
    server.close();
  }
}
