import {
  type Call,
  type Connector,
  NotAnswered,
  type Operation,
  type Secrets,
  tellsNothing,
} from "../../src/connections/contract.ts";
import type { OrderOut, Placed } from "../../src/core/going.ts";

/** Zoho keeps each business in one part of the world, and its keys work only there. */
const REGIONS = {
  com: ["accounts.zoho.com", "www.zohoapis.com"],
  eu: ["accounts.zoho.eu", "www.zohoapis.eu"],
  in: ["accounts.zoho.in", "www.zohoapis.in"],
  au: ["accounts.zoho.com.au", "www.zohoapis.com.au"],
  jp: ["accounts.zoho.jp", "www.zohoapis.jp"],
  ca: ["accounts.zohocloud.ca", "www.zohoapis.ca"],
  sa: ["accounts.zoho.sa", "www.zohoapis.sa"],
  ae: ["accounts.zoho.ae", "www.zohoapis.ae"],
};
const SCOPES = [
  ...["settings.READ", "contacts.READ", "contacts.CREATE", "estimates.READ", "estimates.CREATE"],
].map((scope) => `ZohoBooks.${scope}`);

const operations: Operation[] = Object.entries(REGIONS).flatMap(
  ([region, [door, api]]): Operation[] => {
    const at = `https://${api}/books/v3`;
    const quotes = { url: `${at}/estimates`, seconds: 30 };
    const customers = { url: `${at}/contacts`, seconds: 30 };
    return [
      {
        ...{ name: `pass-${region}`, method: "POST", url: `https://${door}/oauth/v2/token` },
        // Zoho reads these from the address, and not from the body.
        query: ["client_id", "client_secret", "grant_type", "code", "refresh_token"],
        ...{ form: true, effect: "read" },
      },
      {
        ...{ name: `businesses-${region}`, method: "GET", url: `${at}/organizations` },
        effect: "read",
      },
      {
        ...{ ...customers, name: `find-customer-${region}`, method: "GET", effect: "read" },
        query: ["organization_id", "contact_name", "contact_type"],
      },
      {
        ...{ ...customers, name: `add-customer-${region}`, method: "POST", effect: "draft" },
        ...{ query: ["organization_id"], fixed: { contact_type: "customer" } },
      },
      {
        ...{ ...quotes, name: `find-quote-${region}`, method: "GET", effect: "read" },
        query: ["organization_id", "reference_number"],
      },
      {
        // "send" is not in the list, so a quote can never be mailed to a customer from here.
        ...{ ...quotes, name: `add-quote-${region}`, method: "POST", effect: "draft" },
        query: ["organization_id"],
      },
    ];
  },
);

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {};

/** Their numbers can be longer than JSON holds exactly, and come with or without quotes. */
const parsed = (body: Uint8Array): unknown =>
  JSON.parse(
    Buffer.from(body)
      .toString()
      .replaceAll(/("[a-z_]+_id"\s*:\s*)(\d{10,30})(?=\s*[,}])/g, '$1"$2"'),
  );
const idOf = (value: unknown): string => {
  const id = String(value ?? "");
  if (!/^\d{1,30}$/.test(id)) throw new NotAnswered("strange");
  return id;
};

/** Zoho says how it went twice: in the status, and in a number of its own that is 0 when all is well. */
function read({ status, body }: { status: number; body: Uint8Array }): Fields {
  if (status === 401) throw new NotAnswered("key");
  if (status === 429 || status >= 500) throw new NotAnswered("down");
  let found: Fields;
  try {
    found = fields(parsed(body));
  } catch {
    throw new NotAnswered("strange");
  }
  if (typeof found.code !== "number") throw new NotAnswered("strange");
  if (found.code !== 0) throw new NotAnswered("refused", found.code);
  if (status >= 300) throw new NotAnswered("strange");
  return found;
}
const list = (value: unknown): Fields[] => {
  if (!Array.isArray(value)) throw new NotAnswered("strange");
  return value.map(fields);
};

async function pass(call: Call, { region = "", client = "", secret = "" }: Secrets, more: Secrets) {
  const { status, body } = await call(`pass-${region}`, {
    query: { client_id: client, client_secret: secret, ...more },
  });
  if (status === 429 || status >= 500) throw new NotAnswered("down");
  let found: Fields = {};
  try {
    found = fields(parsed(body));
  } catch {
    throw new NotAnswered("strange");
  }
  // At most ten in ten minutes. The key is still good.
  if (found.error === "Access Denied") throw new NotAnswered("down");
  if (found.error !== undefined || status === 400 || status === 401) throw new NotAnswered("key");
  const { access_token, refresh_token, expires_in } = found;
  if (typeof access_token !== "string" || !access_token) throw new NotAnswered("strange");
  return {
    pass: access_token,
    lasting: typeof refresh_token === "string" ? refresh_token : undefined,
    seconds: typeof expires_in === "number" ? Math.min(expires_in, 3600) : 3600,
  };
}
const by = (token: string) => ({ authorization: `Zoho-oauthtoken ${token}` });

const kobo = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? BigInt(Math.round(value * 100)) : undefined;
function placed({ estimate_number, total }: Fields): Placed {
  if (typeof estimate_number !== "string" || !estimate_number) throw new NotAnswered("strange");
  return { name: `quote ${estimate_number}`, total: kobo(total) };
}

/** The customer of exactly this name, added if there is none. Found again if this is tried again. */
async function customer(
  call: Call,
  { region = "", business: organization_id = "" }: Secrets,
  token: string,
  name: string,
): Promise<string> {
  const same = (text: unknown) => String(text).trim().toLowerCase() === name.toLowerCase();
  const found = list(
    read(
      await call(`find-customer-${region}`, {
        query: { organization_id, contact_name: name, contact_type: "customer" },
        headers: by(token),
      }),
    ).contacts,
  ).find(({ contact_name }) => same(contact_name));
  if (found) return idOf(found.contact_id);
  const made = read(
    await call(`add-customer-${region}`, {
      ...{ query: { organization_id }, headers: by(token) },
      body: { contact_name: name },
    }),
  );
  return idOf(fields(made.contact).contact_id);
}

const LONGEST = 100;
const naira = (amount: bigint) => Number(amount) / 100;
/** "2026-12-24", in Nigeria. */
const LAGOS = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: "Africa/Lagos" });

function quoteOf(order: OrderOut, customer_id: string) {
  // Something taken off is no product, so it goes where Zoho has a place for it.
  const less = order.lines.filter(({ amount }) => amount < 0n);
  return {
    ...{ customer_id, reference_number: order.reference, date: LAGOS.format(order.approvedAt) },
    // Our prices are what the customer pays, so no tax may be put on top.
    is_inclusive_tax: true,
    line_items: order.lines
      .filter(({ amount }) => amount >= 0n)
      .map(({ what, milli, price }, i) => ({
        ...{ item_order: i + 1, name: what.slice(0, LONGEST) },
        ...(what.length > LONGEST && { description: what }),
        ...{ rate: naira(price), quantity: Number(milli) / 1000 },
      })),
    ...(less.length && {
      adjustment: naira(less.reduce((sum, { amount }) => sum + amount, 0n)),
      adjustment_description: less
        .map(({ what }) => what)
        .join(", ")
        .slice(0, LONGEST),
    }),
  };
}

const connector: Connector = {
  name: "zoho-books",
  title: "Zoho Books",
  gives: "Each approved order becomes a draft quote, which you can turn into an invoice.",
  // Zoho's own sign, as Simple Icons gives it, on 24 December 2026.
  logo: {
    size: [24, 24],
    shapes: [
      {
        fill: "#e42527",
        path: "M8.66 6.897a1.299 1.299 0 0 0-1.205.765l-.642 1.44-.062-.385A1.291 1.291 0 0 0 5.27 7.648l-4.185.678A1.291 1.291 0 0 0 .016 9.807l.678 4.18a1.293 1.293 0 0 0 1.27 1.087c.074 0 .143-.01.216-.017l4.18-.678c.436-.07.784-.351.96-.723l2.933 1.307a1.304 1.304 0 0 0 .988.026c.321-.12.575-.365.716-.678l.28-.629.038.276a1.297 1.297 0 0 0 1.455 1.103l3.712-.501a1.29 1.29 0 0 0 1.03.514h4.236c.713 0 1.29-.58 1.291-1.291V9.545c0-.712-.58-1.291-1.291-1.291h-4.236c-.079 0-.155.008-.23.022a1.309 1.309 0 0 0-.275-.288c-.275-.21-.614-.3-.958-.253l-4.197.571c-.155.021-.3.07-.432.14L9.159 7.01a1.27 1.27 0 0 0-.499-.113zm-.025.705c.077 0 .159.013.24.052l2.971 1.324c-.128.238-.18.508-.142.782l.357 2.596h.002l-.745 1.672a.59.59 0 0 1-.777.296l-3.107-1.385-.004-.041-.41-2.526L8.1 7.95a.589.589 0 0 1 .536-.348zm-3.159.733c.125 0 .245.039.343.112.13.09.21.227.237.382l.234 1.446-.56 1.259a1.27 1.27 0 0 0-.026.987c.12.322.364.575.678.717l.295.131a.585.585 0 0 1-.428.314l-4.185.678a.59.59 0 0 1-.674-.485l-.678-4.18a.588.588 0 0 1 .485-.674l4.185-.678c.03-.004.064-.01.094-.01zm11.705.09a.59.59 0 0 1 .415.173 1.287 1.287 0 0 0-.416.947v4.237c0 .033.003.065.005.097l-3.55.482a.586.586 0 0 1-.66-.502l-.191-1.403.899-2.017a1.29 1.29 0 0 0-.333-1.5l3.754-.51c.026-.004.051-.004.077-.004zm1.3.532h4.227c.326 0 .588.266.588.588v4.237a.589.589 0 0 1-.588.588h-4.237a.564.564 0 0 1-.12-.013c.47-.246.758-.765.684-1.318zm-5.988.309.254.113c.296.133.43.48.296.777l-.432.97-.207-1.465a.58.58 0 0 1 .09-.395zm5.39.538.453 3.325a.583.583 0 0 1-.453.65zM6.496 11.545l.17 1.052a.588.588 0 0 1-.293-.776zm3.985 4.344a.588.588 0 0 0-.612.603c0 .358.244.61.601.61a.582.582 0 0 0 .607-.608c0-.35-.242-.605-.596-.605zm5.545 0a.588.588 0 0 0-.612.603c0 .358.245.61.602.61a.582.582 0 0 0 .606-.608c0-.35-.24-.605-.596-.605zm-8.537.018a.047.047 0 0 0-.048.047v.085c0 .026.021.047.048.047h.52l-.623.9a.052.052 0 0 0-.009.027v.027c0 .026.021.047.048.047h.815a.047.047 0 0 0 .047-.047v-.085a.047.047 0 0 0-.047-.047h-.55l.606-.9a.05.05 0 0 0 .008-.026v-.028a.047.047 0 0 0-.047-.047zm5.303 0a.047.047 0 0 0-.047.047v1.086c0 .026.02.047.047.047h.135a.047.047 0 0 0 .047-.047v-.454h.545v.454c0 .026.02.047.047.047h.134a.047.047 0 0 0 .047-.047v-1.086a.047.047 0 0 0-.047-.047h-.134a.047.047 0 0 0-.047.047v.453h-.545v-.453a.047.047 0 0 0-.047-.047zm-2.324.164c.25 0 .372.194.372.425 0 .219-.109.425-.358.426-.242 0-.375-.197-.375-.419 0-.235.108-.432.36-.432zm5.545 0c.25 0 .372.194.372.425 0 .219-.108.425-.358.426-.242 0-.374-.197-.374-.419 0-.235.108-.432.36-.432z",
      },
    ],
  },
  operations,
  keys: [
    {
      name: "region",
      label: "Where do you sign in to Zoho?",
      hint: "Look at your browser's address bar while you sign in. Zoho keeps each business in one part of the world.",
      choices: Object.entries(REGIONS).map(([value, [label = ""]]) => ({ value, label })),
      plain: true,
    },
    {
      name: "client",
      label: "Client ID",
      hint: "Under Client Secret, in the Self Client you made.",
      starts: "1000.",
      plain: true,
    },
    { name: "secret", label: "Client Secret", hint: "Just below the Client ID." },
    {
      name: "lasting",
      label: "Code",
      hint: "From Generate Code. It works once, and only for the minutes you chose, so paste it last.",
      starts: "1000.",
    },
    {
      name: "business",
      label: "Organization ID",
      hint: "Only if you have several businesses there. In Zoho Books, press the name of your business, then Manage Organizations.",
      ...{ optional: true, plain: true },
    },
  ],
  steps: [
    "Open api-console.zoho.com, and sign in as you do in Zoho Books. If you sign in at zoho.eu or another ending, use that ending here too.",
    "Choose Self Client, and press Create. Under Client Secret you find the first two things we ask for.",
    "Under Generate Code, paste the scope that stands below.",
    "Choose 10 minutes, write anything as the description, press Create, and copy the code.",
  ],
  pastes: { label: "Scope", text: SCOPES.join(",") },
  limits: [
    "You need the Standard plan or higher. The free plan does not allow other apps to connect.",
    "Quotes are drafts. We never send, change or delete one.",
    "We use the customer with the same name. If there is none, we add one with just the name.",
    "We do not send the note on an order, because the customer could read it on the quote.",
    "If an order changes or is cancelled, the old draft stays there, and we tell you here.",
  ],
  translate: tellsNothing,

  async joins(call, given, saved) {
    const all: Secrets = { ...saved, ...given };
    if (given.region && given.region !== saved.region && !given.lasting)
      return { problem: "Keys work in one region only. Make a new code there too." };
    const got = await pass(
      call,
      all,
      given.lasting
        ? { grant_type: "authorization_code", code: given.lasting }
        : { grant_type: "refresh_token", refresh_token: all.lasting ?? "" },
    );
    if (given.lasting && !got.lasting) throw new NotAnswered("strange");
    const businesses = list(
      read(await call(`businesses-${all.region}`, { headers: by(got.pass) })).organizations,
    );
    const wanted = given.business || (given.lasting ? undefined : saved.business);
    const one = wanted
      ? businesses.find(({ organization_id }) => String(organization_id) === wanted)
      : businesses.length === 1
        ? businesses[0]
        : undefined;
    if (!one)
      return {
        problem: `${
          wanted
            ? "Zoho Books can't find that Organization ID."
            : "You have several businesses in Zoho Books, so type the Organization ID of the right one."
        } The code is used now, so make a new one too.`,
      };
    if (one.currency_code !== "NGN")
      return { problem: "That business does not keep its books in naira, so nothing was saved." };
    return {
      keep: {
        ...given,
        business: idOf(one.organization_id),
        ...(got.lasting && { lasting: got.lasting }),
      },
    };
  },

  takes: {
    as: "a draft quote",
    async enter(call, secrets, now) {
      const got = await pass(call, secrets, {
        ...{ grant_type: "refresh_token", refresh_token: secrets.lasting ?? "" },
      });
      return { pass: got.pass, until: now + got.seconds * 1000 };
    },
    async find(call, { region, business = "" }, token, reference) {
      const { estimates } = read(
        await call(`find-quote-${region}`, {
          query: { organization_id: business, reference_number: reference },
          headers: by(token),
        }),
      );
      const found = list(estimates).find(({ reference_number }) => reference_number === reference);
      return found && placed(found);
    },
    async put(call, secrets, token, order) {
      if (order.currency !== "NGN") throw new NotAnswered("refused");
      const name = order.customer.replaceAll(/\s+/g, " ").trim().slice(0, LONGEST).trim();
      const customer_id = await customer(call, secrets, token, name);
      const made = read(
        await call(`add-quote-${secrets.region}`, {
          ...{ query: { organization_id: secrets.business ?? "" }, headers: by(token) },
          body: quoteOf(order, customer_id),
        }),
      );
      const quote = fields(made.estimate);
      if (quote.reference_number !== order.reference) throw new NotAnswered("strange");
      return placed(quote);
    },
  },
};
export default connector;
