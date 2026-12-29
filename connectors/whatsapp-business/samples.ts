import { createHmac } from "node:crypto";
import type { Samples } from "../../src/connections/samples.ts";

/** Made up, in the shape Meta describes. See guide.md. */
const TIME = Date.UTC(2026, 11, 1, 9) / 1000;
const ADA = { profile: { name: "Ada Obi" }, wa_id: "2348030000000", user_id: "NG.1000001" };
const wrap = (value: object, field = "messages") =>
  JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "1000000000",
        changes: [
          {
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "2348000000000", phone_number_id: "2000000000" },
              ...value,
            },
            field,
          },
        ],
      },
    ],
  });
const from = (id: string, rest: object, after = 0) => ({
  ...{ from: ADA.wa_id, from_user_id: ADA.user_id, id: `wamid.${id}` },
  ...{ timestamp: String(TIME + after), ...rest },
});
const says = (id: string, body: string, after = 0) =>
  from(id, { type: "text", text: { body } }, after);
const ada = { customer: ADA.wa_id, name: "Ada Obi", phone: "+2348030000000" };

const samples: Samples = {
  secrets: { appSecret: "madeupappsecret" },
  sign: (body, { appSecret = "" }) => ({
    "x-hub-signature-256": `sha256=${createHmac("sha256", appSecret).update(body).digest("hex")}`,
  }),
  messages: [
    {
      what: "an order in one message",
      body: wrap({ contacts: [ADA], messages: [says("one", "Good morning\n2 bags of rice")] }),
      means: [],
      chats: [
        { ...ada, record: "wamid.one", at: TIME * 1000, words: "Good morning\n2 bags of rice" },
      ],
    },
    {
      what: "two messages, a picture and a thumb",
      body: wrap({
        contacts: [ADA],
        messages: [
          says("two", "3 cartons of indomie"),
          says("three", "To Yaba please", 5),
          from("four", { type: "image", image: { id: "1", caption: "This one" } }, 9),
          from("five", { type: "reaction", reaction: { message_id: "x", emoji: "👍" } }, 12),
        ],
      }),
      means: [],
      chats: [
        { ...ada, record: "wamid.two", at: TIME * 1000, words: "3 cartons of indomie" },
        { ...ada, record: "wamid.three", at: (TIME + 5) * 1000, words: "To Yaba please" },
        { ...ada, record: "wamid.four", at: (TIME + 9) * 1000, words: "[sent a picture] This one" },
      ],
    },
    {
      what: "a cart",
      body: wrap({
        contacts: [ADA],
        messages: [
          from("six", {
            type: "order",
            order: {
              catalog_id: "3000000000",
              text: "Before noon",
              product_items: [
                { product_retailer_id: "RICE50", quantity: 2, item_price: 85000, currency: "NGN" },
              ],
            },
          }),
        ],
      }),
      means: [],
      chats: [
        {
          ...{ ...ada, record: "wamid.six", at: TIME * 1000 },
          ...{ words: "2 × RICE50\nBefore noon", sure: true },
        },
      ],
    },
    {
      what: "someone who shows a name instead of a number",
      body: wrap({
        contacts: [{ profile: { name: "Musa" }, user_id: "NG.1000002" }],
        messages: [
          {
            ...{ from_user_id: "NG.1000002", id: "wamid.seven", timestamp: String(TIME) },
            ...{ type: "text", text: { body: "1 bag garri" } },
          },
        ],
      }),
      means: [],
      chats: [
        {
          ...{ record: "wamid.seven", customer: "NG.1000002", name: "Musa" },
          ...{ at: TIME * 1000, words: "1 bag garri" },
        },
      ],
    },
    {
      what: "that a message was read",
      body: wrap({
        statuses: [
          { id: "wamid.x", status: "read", timestamp: String(TIME), recipient_id: ADA.wa_id },
        ],
      }),
      means: [],
    },
  ],
  writes: ({ number, at, who, phone, words }) =>
    wrap({
      contacts: [{ profile: { name: who }, wa_id: phone }],
      messages: [
        {
          ...{ from: phone, id: `wamid.madeup${number}`, type: "text", text: { body: words } },
          timestamp: String(Math.floor(at / 1000)),
        },
      ],
    }),
};
export default samples;
