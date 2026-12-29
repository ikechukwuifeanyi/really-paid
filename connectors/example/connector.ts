import { createHmac, timingSafeEqual } from "node:crypto";
import { type Connector, NotAnswered, type Report } from "../../src/connections/contract.ts";

/**
 * Example Pay does not exist. Copy this folder to start a real connection, then change the samples
 * first. Its messages look like this:
 * { "id": "EX-1", "status": "paid", "amount": 5000.5, "fee": 25, "paid_at": "2026-12-01T09:00:00Z", … }
 */
type Message = {
  id: string;
  status: "pending" | "paid" | "reversed";
  amount: number; // naira, so it is multiplied by 100 below
  fee?: number;
  paid_at: string;
  session?: string;
  payer?: string;
};

const looksRight = (m: unknown): m is Message => {
  const { id, status, amount, paid_at } = (m ?? {}) as Partial<Message>;
  return [id, status, paid_at].every((t) => typeof t === "string") && Number.isFinite(amount);
};
const kobo = (naira: number) => BigInt(Math.round(naira * 100));

function read(message: Message): Report[] {
  // The same payment is announced as "pending" first. Money that has not arrived is not evidence.
  if (message.status !== "paid" && message.status !== "reversed") return [];
  const at = Date.parse(message.paid_at);
  return [
    {
      record: message.id,
      kind: message.status === "paid" ? "payment" : "reversal",
      amount: kobo(message.amount),
      fee: message.fee === undefined ? undefined : kobo(message.fee),
      currency: "NGN",
      from: at,
      to: at,
      references: message.session ? [{ scheme: "nip-session", value: message.session }] : [],
      payer: message.payer,
    },
  ];
}

const connector: Connector = {
  name: "example",
  title: "Example Pay",
  keys: [
    {
      name: "signingKey",
      label: "Signing key",
      hint: "On the Messages page. It can't move money.",
    },
    {
      name: "apiKey",
      label: "Read-only key",
      hint: "Choose the least access that can read payments.",
      opens: "lookups",
    },
  ],
  steps: ["Open Example Pay, then Messages.", "Paste the private address, then copy the keys."],
  limits: ["It does not exist."],
  operations: [
    {
      name: "list",
      method: "GET",
      url: "https://api.example.com/v1/payments",
      query: ["since"],
      effect: "read",
    },
  ],

  verify(raw, headers, { signingKey = "" }) {
    // An empty key would accept anything signed with nothing.
    if (!signingKey) return false;
    const given = Buffer.from(headers.get("x-example-signature") ?? "", "hex");
    const right = createHmac("sha256", signingKey).update(raw).digest();
    return given.length === right.length && timingSafeEqual(given, right);
  },

  translate(raw) {
    let message: unknown;
    try {
      message = JSON.parse(Buffer.from(raw).toString("utf8"));
    } catch {
      return { reports: [], problems: [{ why: "it is not in the form Example Pay uses" }] };
    }
    if (!looksRight(message))
      return { reports: [], problems: [{ why: "it is not a payment message" }] };
    return { reports: read(message), problems: [] };
  },

  async check(call, { apiKey = "" }) {
    const { status } = await call("list", { headers: { authorization: `Bearer ${apiKey}` } });
    if (status !== 200) throw new NotAnswered(status === 401 ? "key" : "down");
  },

  async fetch(call, { apiKey = "" }, since) {
    const { status, body } = await call("list", {
      query: { since: since.toISOString() },
      headers: { authorization: `Bearer ${apiKey}` },
    });
    // An empty list here would look like "nothing was missed".
    if (status !== 200) throw new NotAnswered(status === 401 ? "key" : "down");
    const found: unknown = JSON.parse(Buffer.from(body).toString("utf8"));
    if (!Array.isArray(found)) throw new NotAnswered("strange");
    return found.map((one) => Buffer.from(JSON.stringify(one)));
  },
};
export default connector;
