import type { Said } from "../core/chats.ts";
import { fields, parse, text } from "../core/fields.ts";
import { MAILBOX, NEW_MAILBOX } from "./alerts.ts";
import type { Connector } from "./contract.ts";

/** Orders that customers write in an email, in their own words. A person reads and approves each. */
export const mailOrders: Connector = {
  ...{ name: "mail-orders", title: "Orders by email", operations: [] },
  ...{ brings: "chats", site: "host", mail: {}, keys: MAILBOX },
  steps: [
    NEW_MAILBOX,
    "Give customers this address, or forward mail to it automatically from the address they know.",
  ],
  limits: [
    "Anyone can fake a name on an email. Check who it is before you send goods.",
    "We do not read files in an email yet. We tell you if there was one.",
    "Some mail accounts do not work with this, such as Outlook.com.",
  ],
  translate(raw) {
    const mail = fields(parse(raw));
    const [from, id] = [text(mail.from, 200), text(mail.id, 500)];
    // A receipt, a newsletter or a bank's alert is nobody's order.
    if (mail.automatic === true) return { reports: [], problems: [] };
    if (!from || !id || typeof mail.at !== "number")
      return { reports: [], problems: [{ why: "it has no usable sender" }] };
    const words = [
      text(mail.subject, 200),
      typeof mail.text === "string" ? mail.text : undefined,
      mail.files === true ? "[sent a file]" : undefined,
    ]
      .filter(Boolean)
      .join("\n")
      .slice(0, 4900);
    const name = text(mail.name, 90);
    const said: Said = {
      ...{ record: id, customer: from.toLowerCase(), at: mail.at, words },
      name: [name, from].filter(Boolean).join(", ").slice(0, 200),
    };
    return { reports: [], problems: [], chats: words ? [said] : [] };
  },
};
