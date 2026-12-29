import { createPrivateKey, createSign } from "node:crypto";
import {
  type Call,
  type Connector,
  NotAnswered,
  type Operation,
  type Secrets,
  tellsNothing,
} from "../../src/connections/contract.ts";
import type { OrderOut } from "../../src/core/going.ts";

const SHEET = "https://sheets.googleapis.com/v4/spreadsheets/{sheet}/values/Orders";
const ASKED = "https://oauth2.googleapis.com/token";
const COLUMNS = [
  ...["Our mark", "Order", "New or changed", "Customer", "Line", "Product", "Quantity"],
  ...["Price for one (NGN)", "Amount (NGN)", "Note", "Approved by", "Approved on"],
];
/** "2026-12-23 16:48", in Nigeria. */
const LAGOS = new Intl.DateTimeFormat("sv-SE", {
  ...{ dateStyle: "short", timeStyle: "short", timeZone: "Africa/Lagos" },
});

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {};

function read({ status, body }: { status: number; body: Uint8Array }): Fields {
  if (status === 401) throw new NotAnswered("key");
  // Not shared any more, no such sheet, or no tab called Orders.
  if ([400, 403, 404].includes(status)) throw new NotAnswered("closed", status);
  if (status === 429 || status >= 500) throw new NotAnswered("down");
  try {
    const found: unknown = JSON.parse(Buffer.from(body).toString());
    if (status < 300 && found && typeof found === "object" && !Array.isArray(found))
      return found as Fields;
  } catch {
    // Said below.
  }
  throw new NotAnswered("strange");
}

const encoded = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
/** The robot proves who it is by signing a note. Its key never travels. */
function signed({ email = "", robot = "" }: Secrets, now: number): string {
  const at = Math.floor(now / 1000);
  const note = `${encoded({ alg: "RS256", typ: "JWT" })}.${encoded({
    ...{ iss: email, scope: "https://www.googleapis.com/auth/spreadsheets", aud: ASKED },
    ...{ iat: at, exp: at + 3600 },
  })}`;
  try {
    const key = createPrivateKey({
      ...{ key: Buffer.from(robot, "base64"), format: "der", type: "pkcs8" },
    });
    return `${note}.${createSign("RSA-SHA256").update(note).sign(key).toString("base64url")}`;
  } catch {
    throw new NotAnswered("key");
  }
}

async function enter(call: Call, secrets: Secrets, now: number) {
  const answer = await call("pass", { body: { assertion: signed(secrets, now) } });
  // "invalid_grant": the key was deleted, or this computer's clock is wrong.
  if (answer.status === 400) throw new NotAnswered("key");
  const { access_token, expires_in } = read(answer);
  if (typeof access_token !== "string" || !access_token || typeof expires_in !== "number")
    throw new NotAnswered("strange");
  return { pass: access_token, until: now + expires_in * 1000 };
}

/** The first column. An empty sheet has none, and any other gap would be a wrong "not there". */
async function marks(call: Call, { sheet = "" }: Secrets, pass: string): Promise<unknown[]> {
  const { range, values } = read(
    await call("look", {
      path: { sheet },
      query: { majorDimension: "COLUMNS" },
      headers: { authorization: `Bearer ${pass}` },
    }),
  );
  if (typeof range !== "string" || !/^'?Orders'?!/.test(range)) throw new NotAnswered("strange");
  if (values === undefined) return [];
  if (!Array.isArray(values) || !Array.isArray(values[0])) throw new NotAnswered("strange");
  return values[0];
}

async function add(call: Call, { sheet = "" }: Secrets, pass: string, rows: unknown[][]) {
  const { updates } = read(
    await call("add", {
      path: { sheet },
      // As they are: a product called "=SUM(A1)" stays words, and is never worked out.
      query: { valueInputOption: "RAW", insertDataOption: "INSERT_ROWS" },
      headers: { authorization: `Bearer ${pass}` },
      body: { majorDimension: "ROWS", values: rows },
    }),
  );
  const { updatedRange, updatedRows } = fields(updates);
  const [, from, to] = /![A-Z]+(\d+)(?::[A-Z]+(\d+))?$/.exec(String(updatedRange)) ?? [];
  if (!from || updatedRows !== rows.length) throw new NotAnswered("strange");
  return named(Number(from), Number(to ?? from));
}
const named = (from: number, to: number) => (from === to ? `row ${from}` : `rows ${from} to ${to}`);

const naira = (kobo: bigint) => Number(kobo) / 100;
const rowsOf = (order: OrderOut) =>
  order.lines.map(({ what, milli, price, amount }, i) => [
    order.reference,
    order.number,
    order.replaces ? `Changed: replaces ${order.replaces}` : "New",
    ...[order.customer, i + 1, what, Number(milli) / 1000, naira(price), naira(amount)],
    i === 0 ? (order.note ?? "") : "",
    ...[order.approvedBy ?? "", LAGOS.format(order.approvedAt)],
  ]);

const operations: Operation[] = [
  {
    ...{ name: "pass", method: "POST", url: ASKED, form: true, effect: "read" },
    fixed: { grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer" },
  },
  {
    ...{ name: "look", method: "GET", url: `${SHEET}!A:A`, effect: "read" },
    ...{ query: ["majorDimension"], seconds: 30 },
  },
  {
    ...{ name: "add", method: "POST", url: `${SHEET}!A1:append`, effect: "draft" },
    ...{ query: ["valueInputOption", "insertDataOption"], seconds: 60 },
  },
];

const connector: Connector = {
  name: "google-sheets",
  title: "Google Sheets",
  gives: "Each approved order goes into your sheet, with one row for each product.",
  // Google's own sign, as Simple Icons gives it, on 24 December 2026.
  logo: {
    from: [-1, -1],
    size: [26, 26],
    shapes: [
      {
        fill: "#34a853",
        path: "M11.318 12.545H7.91v-1.909h3.41v1.91zM14.728 0v6h6l-6-6zm1.363 10.636h-3.41v1.91h3.41v-1.91zm0 3.273h-3.41v1.91h3.41v-1.91zM20.727 6.5v15.864c0 .904-.732 1.636-1.636 1.636H4.909a1.636 1.636 0 0 1-1.636-1.636V1.636C3.273.732 4.005 0 4.909 0h9.318v6.5h6.5zm-3.273 2.773H6.545v7.909h10.91v-7.91zm-6.136 4.636H7.91v1.91h3.41v-1.91z",
      },
    ],
  },
  operations,
  keys: [
    {
      name: "sheet",
      label: "Your sheet's address",
      hint: "Open the sheet, and copy the whole address from your browser.",
      plain: true,
    },
    {
      name: "robot",
      label: "The key file",
      hint: "The file that Google saved on your computer in the fourth step above. Its name ends in .json.",
      file: ".json,application/json",
    },
  ],
  steps: [
    "Make a new Google sheet. Name its tab at the bottom Orders, and leave it empty.",
    "Open console.cloud.google.com and make a project. Search for Google Sheets API there, and press Enable.",
    "Under IAM & Admin, Service Accounts, press Create service account. Give it any name, and no role. It gets an email address of its own.",
    "Open it, then Keys, Add key, Create new key, JSON. Google saves a file on your computer.",
    "Back in your sheet, press Share, paste the service account's email address, and choose Editor.",
  ],
  limits: [
    "It can see only this one sheet, not the rest of your Google Drive.",
    "We only add rows. If an order changes or is cancelled, the old rows stay, and we tell you here.",
    "Keep the marks in the first column. We use them so no order is added twice.",
    "Some company Google accounts do not allow key files. Ask the person who manages the account.",
  ],
  translate: tellsNothing,

  async joins(call, given, saved) {
    const keep: Record<string, string> = {};
    if (given.sheet) {
      const [, sheet] =
        /^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{20,100})(?:[/?#]|$)/.exec(
          given.sheet,
        ) ?? [];
      if (!sheet)
        return {
          problem:
            "That is not the address of a Google sheet. It starts with https://docs.google.com/spreadsheets/d/.",
        };
      keep.sheet = sheet;
    }
    if (given.robot) {
      let file: Fields = {};
      try {
        file = fields(JSON.parse(given.robot));
      } catch {
        // Said below.
      }
      const { type, client_email, private_key } = file;
      const [, key] =
        /^-----BEGIN PRIVATE KEY-----([A-Za-z0-9+/=\s]+)-----END PRIVATE KEY-----\s*$/.exec(
          String(private_key),
        ) ?? [];
      if (type !== "service_account" || typeof client_email !== "string" || !key)
        return {
          problem:
            "That is not the key file of a service account. Make a key of the kind JSON, and choose the file that Google saves.",
        };
      keep.email = client_email;
      keep.robot = key.replaceAll(/\s/g, "");
    }
    const all = { ...saved, ...keep };
    const { pass } = await enter(call, all, Date.now());
    try {
      const [first] = await marks(call, all, pass);
      if (first === undefined) await add(call, all, pass, [COLUMNS]);
      else if (first !== COLUMNS[0])
        return {
          problem:
            "The Orders tab already has something in it. Rename it, and add a new empty tab called Orders.",
        };
    } catch (error) {
      if (!(error instanceof NotAnswered && error.code === "closed")) throw error;
      return {
        problem:
          error.reason === 403
            ? `Google does not let us in yet. Share the sheet with ${all.email} as an Editor, and check that the Google Sheets API is enabled. Then try again.`
            : error.reason === 404
              ? "Google can't find that sheet. Copy the address again."
              : "The sheet has no tab called Orders. Rename one, exactly like that.",
      };
    }
    return { keep };
  },

  takes: {
    as: "rows in your sheet",
    enter,
    async find(call, secrets, pass, reference) {
      const all = await marks(call, secrets, pass);
      const first = all.indexOf(reference);
      return first < 0 ? undefined : { name: named(first + 1, all.lastIndexOf(reference) + 1) };
    },
    async put(call, secrets, pass, order) {
      if (order.currency !== "NGN") throw new NotAnswered("refused");
      return { name: await add(call, secrets, pass, rowsOf(order)) };
    },
  },
};
export default connector;
