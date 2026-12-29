import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Pool } from "pg";
import type { Connector, Report } from "../src/connections/contract.ts";
import { codeHash, type Desk } from "../src/receiving/receive.ts";

/** Made-up tools. "signed" refuses a bad signature, "either" keeps it as a claim, "plain" has none. */
const translate: Connector["translate"] = (raw) => {
  const { reports } = JSON.parse(Buffer.from(raw).toString());
  return {
    reports: reports.map((r: Report) => ({
      ...r,
      amount: BigInt(r.amount),
      fee: r.fee && BigInt(r.fee),
    })),
    problems: [],
  };
};
const KEY = "made-up-signing-key";
export const sign = (body: string) => createHmac("sha256", KEY).update(body).digest("hex");
const verify: Connector["verify"] = (raw, headers, secrets) => {
  const [given, right] = [
    Buffer.from(headers.get("x-signature") ?? "", "hex"),
    createHmac("sha256", secrets.key ?? "")
      .update(raw)
      .digest(),
  ];
  return given.length === right.length && timingSafeEqual(given, right);
};
const base = { title: "Made-up tool", operations: [], translate };
export const FAKES: ReadonlyMap<string, Connector> = new Map<string, Connector>([
  ["fake-signed", { ...base, name: "fake-signed", verify }],
  ["fake-either", { ...base, name: "fake-either", verify, unsigned: "claim" }],
  ["fake-plain", { ...base, name: "fake-plain" }],
]);

export const desk = (pool: Pool, given: Partial<Desk> = {}): Desk => ({
  pool,
  connectors: FAKES,
  secrets: async () => ({ key: KEY }),
  nudge: async () => {},
  ...given,
});

export async function connect(pool: Pool, connector: string) {
  const { rows } = await pool.query(
    "INSERT INTO connection (connector, label) VALUES ($1, 'Made-up') RETURNING id",
    [connector],
  );
  const code = randomBytes(16).toString("hex");
  await pool.query(
    "INSERT INTO address (connection_id, code_hash, made_by) VALUES ($1, $2, 'test')",
    [rows[0].id, codeHash(code)],
  );
  return { id: rows[0].id as string, code };
}

export const NOON = Date.UTC(2026, 11, 1, 12);
let count = 0;
export const report = (given: Partial<Report> = {}): Report => ({
  record: `R-${++count}`,
  kind: "payment",
  amount: 5_000_00n,
  currency: "NGN",
  from: NOON,
  to: NOON,
  references: [],
  ...given,
});
export const write = (...reports: Report[]) =>
  JSON.stringify({ reports }, (_, v) => (typeof v === "bigint" ? String(v) : v));
export const message = (body: BodyInit, headers: Record<string, string> = {}) =>
  new Request("https://shop.example/in/x", {
    method: "POST",
    body,
    headers,
    duplex: "half",
  } as RequestInit);
