import { createVerify, generateKeyPairSync } from "node:crypto";
import type { Account, Answered, GoingSamples } from "../../src/connections/going.ts";

/** A made-up account, in the shape Google describes. See guide.md. */
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  ...{ privateKeyEncoding: { format: "pem", type: "pkcs8" } },
  ...{ publicKeyEncoding: { format: "pem", type: "spki" } },
});
const EMAIL = "orders@made-up-shop.iam.gserviceaccount.com";
const SHEET = "1MadeUpSheet_0123456789-abcdefghijklmnopqrs";
const file = {
  ...{ type: "service_account", project_id: "made-up-shop", private_key_id: "0f1e2d3c4b5a" },
  ...{ private_key: privateKey, client_email: EMAIL, client_id: "100000000000000000000" },
  ...{ token_uri: "https://oauth2.googleapis.com/token", universe_domain: "googleapis.com" },
};
const json = (status: number, body: object): Answered => ({ status, body: JSON.stringify(body) });
const no = (code: number, status: string) => json(code, { error: { code, message: "No", status } });

export function account({
  tab = "Orders",
  shared = true,
  cells = [] as unknown[][],
} = {}): Account {
  const rows = [...cells];
  const answer: Account["answer"] = ({ method, url, headers, body }) => {
    if (url.href === "https://oauth2.googleapis.com/token") {
      const form = new URLSearchParams(body);
      const [head = "", claims = "", mark = ""] = (form.get("assertion") ?? "").split(".");
      const { iss, aud, scope, iat, exp } = JSON.parse(Buffer.from(claims, "base64url").toString());
      const holds = createVerify("RSA-SHA256")
        .update(`${head}.${claims}`)
        .verify(publicKey, Buffer.from(mark, "base64url"));
      return holds &&
        method === "POST" &&
        headers["content-type"] === "application/x-www-form-urlencoded" &&
        form.get("grant_type") === "urn:ietf:params:oauth:grant-type:jwt-bearer" &&
        iss === EMAIL &&
        aud === url.href &&
        scope === "https://www.googleapis.com/auth/spreadsheets" &&
        exp - iat <= 3600
        ? json(200, { access_token: "ya29.made-up", scope, token_type: "Bearer", expires_in: 3599 })
        : json(400, { error: "invalid_grant", error_description: "Invalid JWT Signature." });
    }
    if (headers.authorization !== "Bearer ya29.made-up") return no(401, "UNAUTHENTICATED");
    const [, id, range = ""] =
      /^\/v4\/spreadsheets\/([^/]+)\/values\/(.+)$/.exec(decodeURIComponent(url.pathname)) ?? [];
    if (id !== SHEET) return no(404, "NOT_FOUND");
    if (!shared) return no(403, "PERMISSION_DENIED");
    if (!range.startsWith(`${tab}!`)) return no(400, "INVALID_ARGUMENT");
    if (method === "GET") {
      if (url.searchParams.get("majorDimension") !== "COLUMNS") return no(400, "INVALID_ARGUMENT");
      const values = rows.length ? { values: [rows.map(([first]) => first)] } : {};
      return json(200, { range: `${tab}!A1:A1000`, majorDimension: "COLUMNS", ...values });
    }
    if (
      range !== `${tab}!A1:append` ||
      url.searchParams.get("valueInputOption") !== "RAW" ||
      url.searchParams.get("insertDataOption") !== "INSERT_ROWS"
    )
      return no(400, "INVALID_ARGUMENT");
    const { values } = JSON.parse(body) as { values: unknown[][] };
    const from = rows.push(...values) - values.length + 1;
    const updatedRange = `${tab}!A${from}:L${rows.length}`;
    return json(200, {
      spreadsheetId: SHEET,
      ...(from > 1 && { tableRange: `${tab}!A1:L${from - 1}` }),
      updates: {
        ...{ spreadsheetId: SHEET, updatedRange, updatedRows: values.length },
        ...{ updatedColumns: 12, updatedCells: values.length * 12 },
      },
    });
  };
  return {
    answer,
    holds: () => {
      const all = new Map<string, { reference: string; customer: string; naira: number }>();
      for (const [mark, , , customer, , , , , amount] of rows.slice(1)) {
        const one = all.get(String(mark)) ?? { reference: String(mark), customer: "", naira: 0 };
        all.set(one.reference, {
          ...one,
          customer: String(customer),
          naira: one.naira + Number(amount),
        });
      }
      return [...all.values()];
    },
  };
}

const at = `https://docs.google.com/spreadsheets/d/${SHEET}/edit?gid=0#gid=0`;
const samples: GoingSamples = {
  given: { sheet: at, robot: JSON.stringify(file, undefined, 2) },
  wrong: [
    { given: { sheet: "https://docs.google.com/document/d/1abc/edit" }, says: "not the address" },
    { given: { sheet: at.replace("1MadeUp", "2MadeUp") }, says: "can't find that sheet" },
    { given: { robot: '{"installed":{"client_id":"x"}}' }, says: "service account" },
    { given: { robot: "not a file" }, says: "service account" },
  ],
  account,
};
export default samples;
