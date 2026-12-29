import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import flutterwave from "../connectors/flutterwave/connector.ts";
import kuda from "../connectors/kuda/connector.ts";
import monnify from "../connectors/monnify/connector.ts";
import nomba from "../connectors/nomba/connector.ts";
import opay from "../connectors/opay/connector.ts";
import squad from "../connectors/squad/connector.ts";
import { type Connector, NotAnswered, type Secrets } from "../src/connections/contract.ts";
import { ARRIVED, type Samples } from "../src/connections/samples.ts";
import { fields, kobo, naira, sessionIn, text } from "../src/core/fields.ts";
import { addConnection } from "../src/db/connections.ts";
import { codeHash, receive, sweep } from "../src/receiving/receive.ts";
import { migratedDatabase } from "./database.ts";
import { desk, message } from "./fake.ts";

const holds = (
  { verify }: Connector,
  body: string,
  headers: Record<string, string>,
  keys: Secrets,
) => verify?.(Buffer.from(body), new Headers(headers), keys, ARRIVED);

/** Each company's own published example, copied on 24 December 2026, so that we don't only agree with ourselves. */
describe("the companies' own examples", () => {
  test("Monnify: its sample message, key and hash", () => {
    const body = JSON.stringify({
      eventData: {
        product: { reference: "111222333", type: "OFFLINE_PAYMENT_AGENT" },
        transactionReference: "MNFY|76|20211117154810|000001",
        paymentReference: "0.01462001097368737",
        paidOn: "17/11/2021 3:48:10 PM",
        paymentDescription: "Mockaroo Jesse",
        metaData: {},
        destinationAccountInformation: {},
        paymentSourceInformation: {},
        amountPaid: 78000,
        totalPayable: 78000,
        offlineProductInformation: { code: "41470", type: "DYNAMIC" },
        cardDetails: {},
        paymentMethod: "CASH",
        currency: "NGN",
        settlementAmount: 77600,
        paymentStatus: "PAID",
        customer: { name: "Mockaroo Jesse", email: "111222333@ZZAMZ4WT4Y3E.monnify" },
      },
      eventType: "SUCCESSFUL_TRANSACTION",
    });
    const hash =
      "f04fb635e04d71648bd3cc7999003da6861483342c856d05ddfa9b2dafacb873b0de1d0f8f67405d0010b4348b721c49fa171d317972618debba6b638aedcd3c";
    // Printed in Monnify's own documents, and opens nothing.
    const key = { secretKey: "91MUDL9N6U3BQRXBQ2PJ9M0PW4J22M1Y" }; // gitleaks:allow
    expect(holds(monnify, body, { "monnify-signature": hash }, key)).toBe(true);
    expect(monnify.translate(Buffer.from(body), undefined, ARRIVED).reports[0]).toMatchObject({
      amount: 7800000n,
      fee: 40000n,
      from: Date.UTC(2021, 10, 17, 14, 48, 10),
    });
  });

  test("Nomba: its sample message, key and signature", () => {
    const body = JSON.stringify({
      event_type: "payment_success",
      requestId: "9d3b6f1e-2c4a-4e8b-a7d5-1f0c3e9b8a26",
      data: {
        merchant: {
          walletId: "66f2a91c4be7d3a5c1e08b47",
          walletBalance: 6052,
          userId: "3c8e1f72-5a9d-4b16-8e2f-7d4c0a9b6e53",
        },
        terminal: {},
        transaction: {
          aliasAccountNumber: "5343270516",
          fee: 5,
          sessionId: "100004250929105143781234567890",
          type: "vact_transfer",
          transactionId: "API-VACT_TRA-3C8E1-a4f7c2d9-6b1e-4f38-9c5a-2e8d7b0f1c64",
          responseCode: "",
          transactionAmount: 10,
          time: "2025-09-29T10:51:44Z",
        },
        customer: { senderName: "John Doe" },
      },
    });
    const signature = "q30yFZDyykoymBf9+mt1wz5UAuLk57raPGPHlGzIv00=";
    const headers = { "nomba-signature": signature, "nomba-timestamp": "2025-09-29T10:51:44Z" };
    expect(holds(nomba, body, headers, { signatureKey: "SampleSignatureKey123" })).toBe(true);
    expect(nomba.translate(Buffer.from(body), undefined, ARRIVED).reports[0]?.amount).toBe(1000n);
  });

  test("OPay: its sample message, signed by its own calculator with a made-up key", () => {
    const payload = {
      amount: "49160",
      channel: "Web",
      country: "NG",
      currency: "NGN",
      fee: "737",
      reference: "10023",
      refunded: false,
      status: "SUCCESS",
      timestamp: "2022-05-07T06:20:46Z",
      token: "220507145660712931829",
      transactionId: "220507145660712931829",
    };
    const sha512 =
      "b3fc2be082c9c1b8177f37c05a921042dbfe7cb040b417b23efc77e02b923ffb229de2e49d99b40b786587b00a7366b375da9bdb8b14994a3cbdba198420bb76";
    const body = JSON.stringify({ payload, sha512, type: "transaction-status" });
    expect(holds(opay, body, {}, { privateKey: "made-up-word" })).toBe(true);
    const lie = body.replace('"49160"', String.raw`"49160\",Currency:\"NGN"`);
    expect(holds(opay, lie, {}, { privateKey: "made-up-word" })).toBe(false);
  });

  test("Kuda: its sample username and password", () => {
    const keys = { username: "my-webhook-user", password: "my-webhook-pass" };
    // Printed in Kuda's own documents: "my-webhook-pass" in another alphabet.
    const sent = { username: "my-webhook-user", password: "bXktd2ViaG9vay1wYXNz" }; // gitleaks:allow
    expect(holds(kuda, "{}", sent, keys)).toBe(true);
    // Kuda's page says that it never sends the usual kind of password, or this one as it is.
    const usual = Buffer.from("my-webhook-user:my-webhook-pass").toString("base64");
    expect(holds(kuda, "{}", { authorization: `Basic ${usual}` }, keys)).toBe(false);
    expect(holds(kuda, "{}", { ...sent, password: "my-webhook-pass" }, keys)).toBe(false);
    expect(holds(kuda, "{}", { ...sent, username: "someone" }, keys)).toBe(false);
  });
});

type Case = [string, object, string];
const why = async (name: string, connector: Connector, at: number, cases: Case[]) => {
  const { default: samples }: { default: Samples } = await import(
    `../connectors/${name}/samples.ts`
  );
  const merge = (one: object, change: object): object =>
    Object.fromEntries(
      Object.entries({ ...one, ...change }).map(([key, value]) => [
        key,
        value && typeof value === "object" && !Array.isArray(value) && key in one
          ? merge(fields(fields(one)[key]), value)
          : value,
      ]),
    );
  for (const [what, change, words] of cases) {
    const body = JSON.stringify(merge(JSON.parse(samples.messages[at]?.body ?? ""), change));
    const { reports, problems } = connector.translate(Buffer.from(body), undefined, ARRIVED);
    expect(reports, what).toEqual([]);
    expect(problems[0]?.why, what).toContain(words);
  }
};
test("what is unclear is explained, and never counted", async () => {
  await why("monnify", monnify, 0, [
    ["reversed after it was paid", { eventData: { paymentStatus: "REVERSED" } }, "not marked"],
    ["part of a kobo", { eventData: { amountPaid: "100.005" } }, "amount"],
    ["the broken amount in its own example", { eventData: { amountPaid: "10:00" } }, "amount"],
    ["an event added later", { eventType: "SOMETHING_NEW" }, "don't know"],
  ]);
  await why("nomba", nomba, 0, [
    ["a kind added later", { data: { transaction: { type: "p2p" } } }, "don't know"],
    ["less than nothing", { data: { transaction: { transactionAmount: -5 } } }, "amount"],
    ["no number", { data: { transaction: { transactionId: null } } }, "twice"],
  ]);
  await why("opay", opay, 0, [
    ["an amount in words", { payload: { amount: "one" } }, "amount"],
    ["sent back", { payload: { refunded: true } }, "sent back"],
  ]);
  await why("kuda", kuda, 0, [
    ["neither in nor out", { transactionType: "Other" }, "came in or went out"],
    ["an amount in naira", { amount: "10,000.50" }, "amount"],
    ["no date", { transactionDate: null }, "date"],
  ]);
  await why("squad", squad, 0, [
    ["an event added later", { Event: "refund_done" }, "don't know"],
    ["naira where kobo should be", { Body: { amount: 100.5 } }, "amount"],
  ]);
  await why("flutterwave", flutterwave, 0, [
    ["no amount", { data: { amount: null } }, "amount"],
    ["an event added later", { event: "charge.disputed" }, "don't know"],
    ["a mark of test mode", { data: { flw_ref: "FLW-M03K-1" } }, "test payment"],
  ]);
});

test("a lump sum shows what it was made of only when nothing is missing from the list", async () => {
  const { default: samples } = await import("../connectors/monnify/samples.ts");
  const body = samples.messages.find(({ what }) => what.startsWith("a lump sum"))?.body ?? "";
  const read = (from: string) =>
    monnify.translate(Buffer.from(from), undefined, ARRIVED).reports[0];
  expect(read(body)?.includes).toHaveLength(1);
  const cut = read(body.replace('"transactionsCount":1', '"transactionsCount":2'));
  expect(cut).toMatchObject({ kind: "settlement", amount: 982550n });
  expect(cut?.includes).toBeUndefined();
});

test("the newer Flutterwave account is held to its stronger signature", async () => {
  const { default: samples } = await import("../connectors/flutterwave/samples.ts");
  const body = samples.messages.find(({ what }) => what.includes("newer kind"))?.body ?? "";
  const good = samples.sign?.(body, samples.secrets, ARRIVED) ?? {};
  expect(holds(flutterwave, body, good, samples.secrets)).toBe(true);
  expect(holds(flutterwave, body.replace("2500.5", "9500.5"), good, samples.secrets)).toBe(false);
  // A wrong one of these is not saved by a right one of the other kind.
  const both = { "flutterwave-signature": "AAAA", "verif-hash": samples.secrets.secretHash ?? "" };
  expect(holds(flutterwave, body, both, samples.secrets)).toBe(false);
});

test("refunds that don't fit on one page are asked for in shorter times, and none is lost", async () => {
  const asked: string[] = [];
  const days = new Map([
    ["2026-12-02", 1],
    ["2026-12-09", 2],
    ["2026-12-11", 3],
  ]);
  const answer = (data: object[], pages: number) => ({
    status: 200,
    body: Buffer.from(
      JSON.stringify({ status: "success", meta: { page_info: { total_pages: pages } }, data }),
    ),
  });
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 12) });
  const found = await flutterwave.fetch?.(
    async (operation, { query = {} } = {}) => {
      if (operation === "transactions") return answer([], 0);
      const { from = "", to = "" } = query;
      asked.push(`${from} ${to}`);
      const inside = [...days].filter(([day]) => day >= from && day <= to);
      return answer(
        inside.slice(0, 1).map(([day, id]) => ({
          ...{ id, amount_refunded: 100, status: "completed", flw_ref: "FLW-1" },
          created_at: `${day}T09:00:00.000Z`,
        })),
        inside.length,
      );
    },
    { secretKey: "made-up" },
    new Date(Date.UTC(2026, 11, 1)),
  );
  vi.useRealTimers();
  expect(asked.length).toBeGreaterThan(3);
  expect(found?.map((one) => JSON.parse(Buffer.from(one).toString()).data.id).sort()).toEqual([
    1, 2, 3,
  ]);
  await expect(
    flutterwave.fetch?.(
      async (operation) => answer([], operation === "refunds" ? 2 : 1),
      { secretKey: "made-up" },
      new Date(),
    ),
  ).rejects.toThrow(NotAnswered);
});

test.each([
  [1199, 119900n],
  ["1199.00", 119900n],
  [93.6, 9360n],
  [0.1 + 0.2, undefined],
  ["1199.001", undefined],
  ["1,199", undefined],
  [-5, undefined],
  [1e21, undefined],
  [null, undefined],
  ["", undefined],
])("naira written as %s", (written, meant) => {
  expect(naira(written)).toBe(meant);
});
test("a fee is rounded, and an amount in kobo is whole", () => {
  expect(naira(140.007, "round")).toBe(14001n);
  expect(naira("1.995", "round")).toBe(200n);
  expect(naira("1.004", "round")).toBe(100n);
  expect([kobo(5), kobo("5"), kobo(5.5), kobo("5.5"), kobo(true)]).toEqual([
    5n,
    5n,
    undefined,
    undefined,
    undefined,
  ]);
  expect(text(" a\u0000b\n")).toBe("a b");
  expect(sessionIn("0000132612010900")).toEqual([]);
});

let db: Awaited<ReturnType<typeof migratedDatabase>>;
beforeAll(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  db = await migratedDatabase();
});
afterAll(() => db.drop());

test("one transfer that two companies tell of, under the bank's own number, is one payment", async () => {
  const session = "000013261201104412345678901234";
  const connectors = new Map([kuda, nomba].map((one) => [one.name, one]));
  const send = async (connector: Connector, change: (body: string) => string) => {
    const { default: samples }: { default: Samples } = await import(
      `../connectors/${connector.name}/samples.ts`
    );
    const code = `code-${connector.name}`;
    const given = { connector: connector.name, label: "Shop", needsFormat: false };
    await addConnection(db.pool, { ...given, codeHash: codeHash(code) }, "test");
    const body = change(samples.messages[0]?.body ?? "");
    const ours = desk(db.pool, { connectors, secrets: async () => samples.secrets });
    const signed = samples.sign?.(body, samples.secrets, Date.now()) ?? {};
    // Twice, because every one of them sends again when it is not sure.
    for (let i = 0; i < 2; i++)
      expect((await receive(ours, code, message(body, signed))).status).toBe(200);
    await sweep(ours);
  };
  await send(kuda, (body) => body.replace(/"sessionId":"\d+"/, `"sessionId":"${session}"`));
  await send(nomba, (body) => body.replace(/"sessionId":"\d+"/, `"sessionId":"${session}"`));
  const { rows } = await db.pool.query("SELECT amount_minor, trust FROM payment_now");
  expect(rows).toEqual([{ amount_minor: "1000050", trust: "reported" }]);
});
