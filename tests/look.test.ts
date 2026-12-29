import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { TOPICS } from "../src/app/help/topics.ts";
import { may } from "../src/auth/permissions.ts";
import type { Connector } from "../src/connections/contract.ts";
import { lastPage, offered, readPage } from "../src/core/pages.ts";
import { week } from "../src/core/week.ts";
import { showDay } from "../src/core/when.ts";
import { COMPANIES } from "../src/reader/ask.ts";

const ROOT = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

/** Each colour as [light, dark], straight from the file that every screen uses. */
const colours = new Map<string, [string, string]>(
  [
    ...read("src/app/styles/tokens.css").matchAll(
      /--([\w-]+): (?:light-dark\((#\w{6}), (#\w{6})\)|(#\w{6}));/g,
    ),
  ].map(([, name, light, dark, both]) => [
    name as string,
    [light ?? both, dark ?? both] as [string, string],
  ]),
);
/** https://www.w3.org/TR/WCAG22/#dfn-relative-luminance */
function light(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const part = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(one: string, other: string): number {
  const [low, high] = [light(one), light(other)].sort((a, b) => a - b) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

const GROUNDS = ["canvas", "panel", "well", "chosen"];
const TEXT: [text: string, on: string[]][] = [
  ["ink", GROUNDS],
  ["soft", GROUNDS],
  ["link", GROUNDS],
  ...["confirmed", "reported", "claimed", "problem"].map((name): [string, string[]] => [
    name,
    ["canvas", "panel", `${name}-tint`],
  ]),
  ["ink", ["confirmed-tint", "reported-tint", "claimed-tint", "problem-tint", "ask"]],
  ["link", ["ask"]],
  ["on-act", ["act", "act-more"]],
  ["on-deep", ["deep"]],
  ["on-deep-soft", ["deep"]],
];
describe.each([
  ["light", 0],
  ["dark", 1],
] as const)("in %s", (_, side) => {
  const of = (name: string) => {
    const pair = colours.get(name);
    if (!pair) throw new Error(`there is no colour ${name}`);
    return pair[side];
  };
  test.each(TEXT.flatMap(([text, on]) => on.map((ground) => [text, ground])))(
    "%s can be read on %s",
    (text, ground) => {
      expect(contrast(of(text as string), of(ground as string))).toBeGreaterThanOrEqual(4.5);
    },
  );
  test("the edge of a box to fill in, and the ring around what has the focus, can be seen", () => {
    expect(contrast(of("edge"), of("panel"))).toBeGreaterThanOrEqual(3);
    for (const ground of ["canvas", "panel"])
      expect(contrast(of("link"), of(ground))).toBeGreaterThanOrEqual(3);
  });
});
test("the contrast is really measured", () => {
  expect(contrast("#000000", "#ffffff")).toBeCloseTo(21);
  expect(contrast("#777777", "#ffffff")).toBeLessThan(4.5);
});

test("the documents show the colours that the screens use", () => {
  const rows = [
    ...read("docs/experience.md").matchAll(/^\| ([\w ]+) \| `(#\w+)` \| `(#\w+)` \|/gm),
  ];
  expect(rows.length).toBeGreaterThanOrEqual(8);
  const name = (role: string) => ({ paper: "canvas", action: "act" })[role] ?? role;
  for (const [, role, day, night] of rows)
    expect([role, day?.toLowerCase(), night?.toLowerCase()]).toEqual([
      role,
      ...(colours.get(name((role as string).toLowerCase())) ?? []),
    ]);
});

test("no style is written on an element, because the policy of every page refuses it", () => {
  const files = readdirSync(join(ROOT, "src/app"), { recursive: true, encoding: "utf8" });
  const pages = files.filter((file) => file.endsWith(".tsx"));
  expect(pages.length).toBeGreaterThan(40);
  expect(pages.filter((file) => /\sstyle=/.test(read(`src/app/${file}`)))).toEqual([]);
});

test.each<[number, number, (number | "gap")[]]>([
  [1, 1, [1]],
  [1, 3, [1, 2, 3]],
  [1, 10, [1, 2, "gap", 10]],
  [4, 10, [1, 2, 3, 4, 5, "gap", 10]],
  [5, 10, [1, "gap", 4, 5, 6, "gap", 10]],
  [10, 10, [1, "gap", 9, 10]],
])("page %i of %i offers %j", (page, last, wanted) => {
  expect(offered(page, last)).toEqual(wanted);
});
test("a page number is a whole number from 1, or the first page", () => {
  expect(["3", "", "0", "-1", "1.5", "2x", "9999999", "' OR 1=1"].map(readPage)).toEqual([
    3, 1, 1, 1, 1, 1, 1, 1,
  ]);
  expect([0, 1, 25, 26, 5000].map((total) => lastPage(total))).toEqual([1, 1, 1, 2, 200]);
});

test("the week adds each day once, and only money with proof is in its columns", () => {
  const sums = week([
    { ago: 0, trust: "confirmed", minor: 5n },
    { ago: 0, trust: "claimed", minor: 7n },
    { ago: 6, trust: "confirmed", minor: 3n },
    { ago: 7, trust: "confirmed", minor: 1000n },
    { ago: -1, trust: "confirmed", minor: 1000n },
  ]);
  expect(sums).toEqual({
    ...{ confirmed: 8n, reported: 0n, claimed: 7n },
    today: { confirmed: 5n, reported: 0n, claimed: 7n },
    days: [3n, 0n, 0n, 0n, 0n, 0n, 5n],
  });
});
test("a day is a day in Nigeria", () => {
  const now = Date.parse("2026-12-23T00:30:00+01:00");
  const at = (text: string) => showDay(Date.parse(text), now);
  expect(at("2026-12-23T00:01:00+01:00")).toBe("Today");
  expect(at("2026-12-22T23:59:00+01:00")).toBe("Yesterday");
  expect(at("2026-12-22T00:00:00+01:00")).toBe("Yesterday");
  expect(at("2026-12-21T23:59:00+01:00")).toBe("21 December 2026");
});

test("each answer under Help has its own name, says something, and leads to a screen we have", () => {
  expect(new Set(TOPICS.map(({ id }) => id)).size).toBe(TOPICS.length);
  for (const { ask, say, go } of TOPICS) {
    expect(ask.length).toBeGreaterThan(8);
    expect(say.length).toBeGreaterThan(0);
    if (!go) continue;
    const [path] = go.to.split(/[?#]/) as [string];
    const page = read(
      `src/app${path === "/" ? "" : path.replace(/^\/todo\/.+/, "/todo/[kind]")}/page.tsx`,
    );
    const asked = /mayView\("([\w.]+)"\)/.exec(page)?.[1] as Parameters<typeof may>[1];
    // Nobody is sent to a screen that would refuse them.
    for (const role of ["owner", "staff"] as const)
      if (!go.needs || may(role, go.needs)) expect([go.to, role, may(role, asked)]).toContain(true);
  }
});

const drawn = await Promise.all(
  readdirSync(join(ROOT, "connectors")).map(async (name) => {
    const { default: one }: { default: Connector } = await import(
      `../connectors/${name}/connector.ts`
    );
    return [name, one.logo] as const;
  }),
);
const makers = COMPANIES.map(({ id, logo }) => [id, logo] as const);
test.each([...drawn, ...makers])(
  "%s is known by its own logo, drawn from plain shapes",
  (name, logo) => {
    if (name === "example" && !logo) return;
    const { size, shapes } = logo ?? { size: [0, 0], shapes: [] };
    expect(Math.min(...size)).toBeGreaterThan(0);
    expect(shapes.length).toBeGreaterThan(0);
    for (const { path, fill } of shapes) {
      expect(path).toMatch(/^M[\d\s.,MmLlHhVvCcSsQqTtAaZz-]+$/);
      expect(fill).toMatch(/^(ink|#[\da-f]{3}|#[\da-f]{6})$/i);
    }
  },
);
