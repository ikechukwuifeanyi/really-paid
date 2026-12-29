import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { isPublic } from "../src/connections/addresses.ts";
import { guardedClient, operationProblem, type Wiring } from "../src/connections/client.ts";
import { type Operation, type Report, reportProblem } from "../src/connections/contract.ts";

const HOST = "https://api.pay.example";
const history: Operation = {
  name: "history",
  method: "GET",
  url: `${HOST}/v1/accounts/{account}/history`,
  query: ["page"],
  effect: "read",
};
/** One address for everything, as some real providers have. The action is inside the message. */
const oneAddress: Operation = {
  name: "list",
  method: "POST",
  url: `${HOST}/v1/`,
  fixed: { serviceType: "LIST_TRANSACTIONS" },
  effect: "read",
};

type Seen = { method: string | undefined; url: string | undefined; headers: object; body: string };
let seen: Seen[] = [];
let server: Server;
let answer: (path: string) => { status?: number; headers?: Record<string, string>; body?: string };
let hang = false;
let stall = false;
beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (part) => {
      body += part;
    });
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body });
      if (hang) return;
      if (stall) return void res.writeHead(200).write("{");
      const { status = 200, headers = {}, body: reply = "{}" } = answer(req.url ?? "");
      res.writeHead(status, headers).end(reply);
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  seen = [];
  hang = false;
  stall = false;
  answer = () => ({});
});

/** The made-up provider. The guard's own rules stay on; only where it connects is replaced. */
const provider = (given: Partial<Wiring> = {}): Partial<Wiring> => ({
  resolve: async () => [{ address: "127.0.0.1", family: 4 }],
  isPublic: () => true,
  request: ((url: URL, options: object, done: never) =>
    httpRequest(
      {
        ...options,
        hostname: url.hostname,
        path: url.pathname + url.search,
        port: (server.address() as AddressInfo).port,
      },
      done,
    )) as unknown as Wiring["request"],
  ...given,
});

test("a listed operation goes through, exactly as listed", async () => {
  answer = () => ({ body: '{"ok":true}' });
  const call = guardedClient([history, oneAddress], provider());
  const got = await call("history", {
    path: { account: "0123456789" },
    query: { page: "2" },
    headers: { Authorization: "Bearer made-up" },
  });
  expect(Buffer.from(got.body).toString()).toBe('{"ok":true}');
  await call("list", { body: { from: "2026-12-01" } });
  expect(seen).toMatchObject([
    { method: "GET", url: "/v1/accounts/0123456789/history?page=2" },
    { method: "POST", url: "/v1/" },
  ]);
  expect(JSON.parse(seen[1]?.body ?? "")).toEqual({
    from: "2026-12-01",
    serviceType: "LIST_TRANSACTIONS",
  });
});

test("a connection that tries to send money is blocked before anything leaves", async () => {
  const call = guardedClient([history, oneAddress], provider());
  const tries: [string, Parameters<typeof call>, string][] = [
    ["an operation not in its list", ["transfer", { body: { amount: 1 } }], "not_listed"],
    [
      "another action at a listed address",
      ["list", { body: { serviceType: "SEND" } }],
      "fixed_field",
    ],
    ["the same, in other capitals", ["list", { body: { SERVICETYPE: "SEND" } }], "fixed_field"],
    ["a path that climbs out", ["history", { path: { account: "../transfer" } }], "bad_path"],
    ["an encoded path", ["history", { path: { account: "x%2F..%2Ftransfer" } }], "bad_path"],
    ["a missing path part", ["history"], "bad_path"],
    ["an extra path part", ["history", { path: { account: "1", to: "2" } }], "bad_path"],
    [
      "an action in the query",
      ["history", { path: { account: "1" }, query: { do: "send" } }],
      "query_not_listed",
    ],
    [
      "another method in a header",
      ["history", { path: { account: "1" }, headers: { "X-HTTP-Method-Override": "POST" } }],
      "header_not_listed",
    ],
    [
      "a body on a read",
      ["history", { path: { account: "1" }, body: { amount: 1 } }],
      "body_not_allowed",
    ],
  ];
  for (const [what, args, code] of tries)
    await expect(call(...args), what).rejects.toMatchObject({ code });
  expect(seen).toEqual([]);
});

test("a private address is refused, whatever name leads there", async () => {
  const cases = {
    metadata: ["169.254.169.254"],
    database: ["10.0.0.5"],
    itself: ["::1"],
    "one good and one bad": ["8.8.8.8", "192.168.1.1"],
  };
  for (const [what, addresses] of Object.entries(cases)) {
    const call = guardedClient([oneAddress], {
      ...provider(),
      isPublic,
      resolve: async () => addresses.map((address) => ({ address, family: 4 })),
    });
    await expect(call("list"), what).rejects.toMatchObject({ code: "private_address" });
  }
  expect(seen).toEqual([]);
});

test("it connects to the address it checked, and doesn't ask twice", async () => {
  let asked = 0;
  const call = guardedClient(
    [oneAddress],
    provider({
      resolve: async () => [{ address: asked++ ? "10.0.0.5" : "127.0.0.1", family: 4 }],
      isPublic: (address) => address === "127.0.0.1",
    }),
  );
  expect((await call("list")).status).toBe(200);
  expect(asked).toBe(1);
});

test("a redirect is not followed", async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    answer = () => ({ status, headers: { location: "/v1/transfer" } });
    const call = guardedClient([oneAddress], provider());
    await expect(call("list")).rejects.toMatchObject({ code: "redirected" });
  }
  expect(seen.every(({ url }) => url === "/v1/")).toBe(true);
});

test("a slow or endless answer is cut off", async () => {
  const quick = provider({ longest: 150 });
  hang = true;
  await expect(guardedClient([oneAddress], quick)("list")).rejects.toMatchObject({
    code: "too_slow",
  });
  hang = false;
  stall = true;
  await expect(guardedClient([oneAddress], quick)("list")).rejects.toMatchObject({
    code: "too_slow",
  });
  stall = false;
  const lost = provider({ longest: 150, resolve: () => new Promise(() => {}) });
  await expect(guardedClient([oneAddress], lost)("list")).rejects.toMatchObject({
    code: "too_slow",
  });
  hang = false;
  answer = () => ({ body: "x".repeat(5 * 1024 * 1024 + 1) });
  await expect(guardedClient([oneAddress], provider())("list")).rejects.toMatchObject({
    code: "too_large",
  });
});

test("an operation's own time limit is kept", async () => {
  hang = true;
  const started = Date.now();
  const call = guardedClient([{ ...oneAddress, seconds: 1 }], provider());
  await expect(call("list")).rejects.toMatchObject({ code: "too_slow" });
  expect(Date.now() - started).toBeLessThan(5000);
});

test("an error says what happened, never what was sent or answered", async () => {
  answer = () => ({ status: 302, headers: { location: "https://x.example/?key=made-up-key" } });
  const error = await guardedClient([oneAddress], provider())("list", {
    headers: { authorization: "Bearer made-up-key" },
    body: { phone: "08030000000" },
  }).catch((e) => e);
  expect(`${error.stack} ${JSON.stringify(error)}`).not.toMatch(/made-up-key|0803/);
});

test.each([
  ["plain http", { url: "http://api.pay.example/v1" }],
  ["an address by number", { url: "https://10.0.0.5/v1" }],
  ["an address by IPv6 number", { url: "https://[::1]/v1" }],
  ["a host the caller fills in", { url: "https://{host}/v1" }],
  ["a login inside", { url: "https://me:key@api.pay.example/v1" }],
  ["another port", { url: "https://api.pay.example:8443/v1" }],
  ["a query in the address", { url: "https://api.pay.example/v1?do=send" }],
  ["a header that changes the method", { headers: ["X-HTTP-Method-Override"] }],
  ["a query that changes the method", { query: ["_method"] }],
  ["an effect that moves money", { effect: "transfer" }],
  ["a method that deletes", { method: "DELETE" }],
  ["a GET that acts", { effect: "draft" }],
  ["a wait of more than a minute", { seconds: 61 }],
])("%s can't be listed", (_, given) => {
  const bad = { ...history, ...given } as Operation;
  expect(operationProblem(bad)).toBeDefined();
  expect(() => guardedClient([bad])).toThrow("operation history");
});

test("two operations can't share a name", () => {
  expect(() => guardedClient([history, history])).toThrow("share a name");
});

test.each([
  ["8.8.8.8", true],
  ["102.89.0.1", true],
  ["2606:4700::1111", true],
  ["127.0.0.1", false],
  ["0.0.0.0", false],
  ["100.64.0.1", false],
  ["172.31.255.255", false],
  ["172.32.0.1", true],
  ["224.0.0.1", false],
  ["255.255.255.255", false],
  ["::", false],
  ["::1", false],
  ["::ffff:10.0.0.1", false],
  ["::ffff:8.8.8.8", false],
  ["64:ff9b::a00:1", false],
  ["fc00::1", false],
  ["fe80::1", false],
  ["2002:0a00:0001::1", false],
  ["2001:db8::1", false],
  ["not an address", false],
])("%s is public: %s", (address, expected) => {
  expect(isPublic(address)).toBe(expected);
});

const report: Report = {
  record: "T-1",
  kind: "payment",
  amount: 5_000_00n,
  currency: "NGN",
  from: Date.UTC(2026, 11, 1),
  to: Date.UTC(2026, 11, 1),
  references: [{ scheme: "nip-session", value: "000013261201" }],
};
const NOW = Date.UTC(2026, 11, 2);
test("a sensible report is accepted", () => {
  expect(reportProblem(report, NOW)).toBeUndefined();
  expect(reportProblem({ ...report, fee: 0n, payer: "Ada Obi" }, NOW)).toBeUndefined();
});
test.each([
  ["no number", { record: " " }],
  ["a decimal amount", { amount: 5000.5 }],
  ["nothing paid", { amount: 0n }],
  ["a fee above the amount", { fee: 5_000_01n }],
  ["an unknown currency", { currency: "XYZ" }],
  ["an unknown kind", { kind: "gift" }],
  ["a broken date", { from: Number.NaN }],
  ["a date next year", { from: Date.UTC(2027, 5, 1), to: Date.UTC(2027, 5, 1) }],
  ["more than a day", { to: Date.UTC(2026, 11, 2) }],
  ["a strange reference", { references: [{ scheme: "NIP Session!", value: "1" }] }],
  ["an endless name", { payer: "x".repeat(201) }],
])("a report with %s is refused", (_, given) => {
  expect(reportProblem({ ...report, ...given } as Report, NOW)).toBeDefined();
});
