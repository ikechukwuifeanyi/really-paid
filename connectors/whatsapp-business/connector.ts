import { createHmac, timingSafeEqual } from "node:crypto";
import type { Connector, Translation } from "../../src/connections/contract.ts";
import type { Said } from "../../src/core/chats.ts";

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {};
const list = (value: unknown): Fields[] => (Array.isArray(value) ? value.map(fields) : []);
const text = (value: unknown, most: number) =>
  typeof value === "string"
    ? value
        .replaceAll(/[^\P{Cc}\n]+/gu, " ")
        .trim()
        .slice(0, most)
    : "";
const line = (value: unknown, most: number) => text(value, most).replaceAll("\n", " ");

/** What can't be read here is named, so that a person knows to open the chat. */
const SENT: Record<string, string> = {
  image: "a picture",
  video: "a video",
  audio: "a voice note",
  document: "a document",
  location: "a place on the map",
  contacts: "a contact",
};

/** What it says, and whether it is an order by itself. Nothing for what is not a message to the shop. */
function wordsOf(one: Fields): { words: string; sure?: boolean } | undefined {
  const type = String(one.type);
  const given = fields(one[type]);
  if (type === "text") return { words: text(given.body, 4900) };
  if (type === "button") return { words: text(given.text, 1000) };
  if (type === "order") {
    // Its prices are left out: Meta does not say clearly in which unit they are.
    const items = list(given.product_items).map(
      ({ quantity, product_retailer_id }) =>
        `${line(String(quantity ?? 1), 20)} × ${line(product_retailer_id, 100) || "an item"}`,
    );
    const words = [...items, text(given.text, 1000)].filter(Boolean).join("\n").slice(0, 4900);
    return { words, sure: items.length > 0 };
  }
  const what = Object.hasOwn(SENT, type) ? SENT[type] : undefined;
  return what
    ? { words: [`[sent ${what}]`, text(given.caption, 2000)].filter(Boolean).join(" ") }
    : undefined;
}

function saidIn(value: Fields): Said[] {
  const names = new Map(
    list(value.contacts).flatMap((one) => {
      const name = line(fields(one.profile).name, 200);
      return [one.wa_id, one.user_id].map((id) => [id, name] as const);
    }),
  );
  return list(value.messages).flatMap((one): Said[] => {
    const found = wordsOf(one);
    // Someone who shows a name instead of a number has only the second of these.
    const number = line(one.from, 40);
    const customer = number || line(one.from_user_id, 200);
    const at = /^\d{9,11}$/.test(String(one.timestamp)) ? Number(one.timestamp) * 1000 : Number.NaN;
    const record = line(one.id, 500);
    if (!found?.words || !customer || !record || Number.isNaN(at)) return [];
    const name = names.get(one.from) || names.get(one.from_user_id);
    return [
      {
        ...{ record, customer, at, words: found.words },
        ...(name && { name }),
        ...(/^\d{7,15}$/.test(number) && { phone: `+${number}` }),
        ...(found.sure && { sure: true }),
      },
    ];
  });
}

const problem = (why: string): Translation => ({ reports: [], problems: [{ why }] });

const connector: Connector = {
  name: "whatsapp-business",
  title: "WhatsApp",
  brings: "chats",
  gives: "Orders that customers send to your shop's WhatsApp number. You approve each one.",
  logo: {
    size: [24, 24],
    shapes: [
      {
        fill: "#25d366",
        path: "M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z",
      },
    ],
  },
  operations: [],
  keys: [
    {
      name: "appSecret",
      label: "App secret",
      hint: "At Meta, open App settings, then Basic. It proves that a message is really from WhatsApp.",
    },
  ],
  steps: [
    "Choose a number that is not in use in the WhatsApp app on a phone. Meta asks for one that is free.",
    "At developers.facebook.com, make a business app and add WhatsApp to it. Then add your number there.",
    "Under WhatsApp, Configuration, paste the address from step 1 as the Callback URL. As the Verify token, type any word.",
    "On the same page, under Webhook fields, subscribe to messages. Nothing else is needed.",
    "Copy the App secret into step 3. Then switch the app to Live, or Meta sends only tests.",
  ],
  limits: [
    "It never replies to a customer. You still do that yourself.",
    "You can't use the number that is on your phone now. Meta allows that only through its partners.",
    "We tell you when a customer sends a picture or voice note, but we can't read it. Open the chat to see it.",
    "A message that does not look like an order stays here for a day, then we delete it.",
    "If a message does not reach us, we can't check for it later, although WhatsApp keeps trying for days.",
  ],
  largest: 3 * 1024 * 1024,

  greets: (query) =>
    query.get("hub.mode") === "subscribe" ? (query.get("hub.challenge") ?? undefined) : undefined,

  verify(raw, headers, { appSecret = "" }) {
    const [, given] =
      /^sha256=([0-9a-f]{64})$/.exec(headers.get("x-hub-signature-256") ?? "") ?? [];
    if (!appSecret || !given) return false;
    const right = createHmac("sha256", appSecret).update(raw).digest();
    return timingSafeEqual(Buffer.from(given, "hex"), right);
  },

  translate(raw) {
    let read: Fields;
    try {
      read = fields(JSON.parse(Buffer.from(raw).toString()));
    } catch {
      return problem("it is not in a form we can read");
    }
    if (read.object !== "whatsapp_business_account" || !Array.isArray(read.entry))
      return problem("it is not a message from WhatsApp");
    // Most of what arrives says that something was delivered or read. None of that is kept.
    const chats = list(read.entry)
      .flatMap(({ changes }) => list(changes))
      .filter(({ field }) => field === "messages")
      .flatMap(({ value }) => saidIn(fields(value)));
    return { reports: [], chats, problems: [] };
  },
};
export default connector;
