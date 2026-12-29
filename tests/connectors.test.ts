import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import example from "../connectors/example/connector.ts";
import good from "../connectors/example/samples.ts";
import type { Connector, Open, Report } from "../src/connections/contract.ts";
import { goingFaults } from "../src/connections/going.ts";
import { faults, type Samples } from "../src/connections/samples.ts";
import { CONNECTORS } from "../src/receiving/connectors.ts";

const FOLDER = join(import.meta.dirname, "../connectors");
const names = readdirSync(FOLDER);

/** A connection translates. It reaches nothing else, so a reader can check it in one sitting. */
const ALLOWED =
  /^(\.\/[\w-]+\.ts|\.\.\/\.\.\/src\/(connections\/(contract|samples|going)|core\/\w+)\.ts|node:crypto)$/;
const REACHES =
  /\b(fetch\s*\((?!call)|process\b|eval\b|Function\b|require\b|globalThis\b|console\b|WebSocket\b|import\s*\()/;
function outside(text: string): string[] {
  const code = text
    .replaceAll(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")
    // Two websites that an owner is told to open. Nothing else that is called console may stand there.
    .replaceAll(/\b(console\.cloud\.google\.com|api-console\.zoho\.com)\b/g, "");
  const imports = [...code.matchAll(/\bfrom\s*["']([^"']+)["']|^import\s*["']([^"']+)["']/gm)];
  const bad = imports.map(([, a, b]) => a ?? b ?? "").filter((name) => !ALLOWED.test(name));
  const reach = REACHES.exec(code)?.[0];
  return reach ? [...bad, reach] : bad;
}

describe.each(names)("%s", (name) => {
  test("passes every shared test", async () => {
    const { default: connector } = await import(`../connectors/${name}/connector.ts`);
    const { default: samples } = await import(`../connectors/${name}/samples.ts`);
    expect(connector.name).toBe(name);
    expect(await (connector.takes ? goingFaults : faults)(connector, samples as never)).toEqual([]);
  });
  test("reaches nothing it was not given", () => {
    const files = readdirSync(join(FOLDER, name)).filter((file) => file.endsWith(".ts"));
    for (const file of files)
      expect(outside(readFileSync(join(FOLDER, name, file), "utf8"))).toEqual([]);
  });
  test("has a guide, and is switched on unless it is the example", () => {
    expect(existsSync(join(FOLDER, name, "guide.md"))).toBe(true);
    expect(CONNECTORS.has(name)).toBe(name !== "example");
  });
});

test.each([
  ['import { database } from "../../src/db/pool.ts";'],
  ['import { request } from "node:https";'],
  ['import "./../../src/db/pool.ts";'],
  ['const { Client } = await import("pg");'],
  ["const key = process.env.AUTH_SECRET;"],
  ['await fetch("https://elsewhere.example");'],
  ['console.log("console.cloud.google.com", secrets);'],
])("a connection may not contain: %s", (line) => {
  expect(outside(line)).not.toEqual([]);
});

const change = (how: (report: Report) => Partial<Report>): Partial<Connector> => ({
  translate: (raw, saved, arrived) => {
    const read = example.translate(raw, saved, arrived);
    return { ...read, reports: read.reports.map((r) => ({ ...r, ...how(r) })) };
  },
});
const crash = () => {
  throw new Error("no");
};
let calls = 0;
/** Accepts any amount, as a company that doesn't sign the amount would make us do. */
const loose = (unsealed: Open[]): Partial<Connector> => ({
  unsealed,
  limits: [...(example.limits ?? []), "Its signature does not cover the amount."],
  verify: (raw, headers, keys, now) => {
    const text = Buffer.from(raw).toString();
    return good.messages.some(({ body }) => {
      const hidden = (one: string) => one.replace(/"amount":[^,}]+/, "");
      return (
        hidden(body) === hidden(text) && !!example.verify?.(Buffer.from(body), headers, keys, now)
      );
    });
  },
});
const EXTRA = { name: "password", label: "Password", hint: "Yours" };

/** One deliberately bad connection for each thing that can go wrong. */
const BAD: [string, string, Partial<Connector>, Partial<Samples>?][] = [
  ["naira read as kobo", "amount", change((r) => ({ amount: r.amount / 100n }))],
  ["kobo read as naira", "amount", change((r) => ({ amount: r.amount * 100n }))],
  ["the fee taken off", "amount", change((r) => ({ amount: r.amount - (r.fee ?? 0n) }))],
  ["the fee forgotten", "fee", change(() => ({ fee: undefined }))],
  ["the time an hour out", "from, to", change((r) => ({ from: r.from + 36e5, to: r.to + 36e5 }))],
  [
    "a new number each time",
    "differently the second time",
    change((r) => ({ record: `${r.record}-${++calls}` })),
  ],
  [
    "pending counted as paid",
    'misreads "not finished yet"',
    {
      translate: (raw, saved, arrived) =>
        example.translate(
          Buffer.from(Buffer.from(raw).toString().replace("pending", "paid")),
          saved,
          arrived,
        ),
    },
  ],
  ["money sent back counted as paid", "kind differs", change(() => ({ kind: "payment" }))],
  ["an impossible report", "impossible report", change(() => ({ currency: "naira" }))],
  [
    "throws at a strange message",
    "throws",
    { translate: (raw) => ({ reports: JSON.parse(Buffer.from(raw).toString()).x, problems: [] }) },
  ],
  ["gives no lists", "must always give a list", { translate: () => ({}) as never }],
  [
    "says nothing about a strange message",
    "says nothing about",
    {
      translate: (raw, saved, arrived) => ({
        ...example.translate(raw, saved, arrived),
        problems: [],
      }),
    },
  ],
  [
    "repeats the message",
    "repeats what",
    {
      translate: (raw, saved, arrived) => {
        const read = example.translate(raw, saved, arrived);
        const text = Buffer.from(raw).toString();
        return { ...read, problems: read.problems.map(() => ({ why: `can't read ${text}` })) };
      },
    },
  ],
  ["accepts every signature", "edited", { verify: () => true }],
  [
    "accepts no signature at all",
    "no signature",
    {
      verify: (raw, headers, keys, now) =>
        !headers.has("x-example-signature") || !!example.verify?.(raw, headers, keys, now),
    },
  ],
  [
    "ignores which key",
    "another key",
    {
      verify: (raw, headers, _, now) => !!example.verify?.(raw, headers, good.secrets, now),
    },
  ],
  ["hides that part of it is not signed", "also leaves the amount open", loose([])],
  ["says more is open than is", "covers the date", loose(["amount", "date"])],
  [
    "does not tell the owner that part is open",
    "tell the owner what its signature",
    { ...loose(["amount"]), limits: ["It has limits."] },
  ],
  ["refuses every signature", "good signature", { verify: () => false }],
  [
    "accepts an empty key",
    "key is missing",
    {
      verify: (raw, headers, keys, now) =>
        keys.signingKey
          ? !!example.verify?.(raw, headers, keys, now)
          : headers.has("x-example-signature"),
    },
  ],
  ["says every key works", "with a wrong key", { check: async () => {} }],
  ["says no key works", "refuses a key that works", { check: crash }],
  [
    "hides that the provider is down",
    "a provider that is down",
    {
      fetch: async (...given) => (await example.fetch?.(...given).catch(() => [])) ?? [],
    },
  ],
  [
    "calls something not in its list",
    '"transfer"',
    {
      check: async (call, secrets) => {
        await call("transfer");
        await example.check?.(call, secrets);
      },
    },
  ],
  [
    "lists something that moves money",
    "must only read",
    {
      operations: [
        { ...example.operations[0], name: "pay", method: "POST", effect: "transfer" } as never,
      ],
    },
  ],
  [
    "loses which refund it was",
    "numbers of their own",
    {},
    { messages: [...good.messages, good.messages[2]] as Samples["messages"] },
  ],
  ["never asks for its key", "never asks the owner", { keys: [] }],
  ["asks for a key it never uses", "other keys", { keys: [...(example.keys ?? []), EXTRA] }],
  [
    "does not explain a key",
    "a label and a hint",
    { keys: example.keys?.map((k) => ({ ...k, hint: "" })) as never },
  ],
  ["does not say how to get its key", "how to get its key", { steps: [] }],
  ["hides what it can't see", "what it can't see", { limits: [] }, { neverGives: ["fee"] }],
  ["shows no fee sample", "sample with a fee", {}, { messages: good.messages.slice(1) }],
  [
    "shows no unfinished payment",
    "not finished",
    {},
    { messages: [good.messages[0], good.messages[2]] as Samples["messages"] },
  ],
  ["shows no reversal", "sent back", {}, { messages: good.messages.slice(0, 2) }],
  ["shows no kobo", "naira and kobo", {}, { messages: [] }],
];
test.each(BAD)(
  "a connection with this fault is caught: %s",
  async (_, expected, broken, samples) => {
    const found = await faults({ ...example, ...broken }, { ...good, ...samples });
    expect(found.join("\n")).toContain(expected);
  },
);
