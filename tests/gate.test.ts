import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

/** Open to people who have not signed in. Adding one here is a decision, so say why. */
const OPEN = new Set([
  "healthz/route.ts", // the host asks if the program runs
  "readyz/route.ts", // the host asks if it can do its job
  "in/[code]/route.ts", // messages from other tools; the address itself is the secret
  "setup/page.tsx", // needs the setup code
  "sign-in/page.tsx",
  "sign-in/code/page.tsx", // the second half of signing in, after the password was right
  "join/[code]/page.tsx", // needs a link that works once
  "not-allowed/page.tsx",
]);

const APP = join(import.meta.dirname, "../src/app");
const files = readdirSync(APP, { recursive: true, encoding: "utf8" }).filter((f) =>
  /\.tsx?$/.test(f),
);

function ungated(file: string, text: string): string[] {
  if (/(^|\/)(page\.tsx|route\.ts)$/.test(file))
    return OPEN.has(file) || /^ {2}(const \w+ = )?await (mayView|mayChange)\("/m.test(text)
      ? []
      : [file];
  if (!text.startsWith('"use server"')) return text.includes('"use server"') ? [file] : [];
  return [...text.matchAll(/^export (?:async )?(?:function|const) (\w+)[\s\S]*?\{\n(.*)\n/gm)]
    .filter(
      ([, , first = ""]) => !/^\s*(const \w+ = )?await (mayChange\("|ourForm\(\))/.test(first),
    )
    .map(([, name]) => `${file}: ${name}`);
}

test("every page and every action starts at the gate", () => {
  expect(files.length).toBeGreaterThan(8);
  expect(files.flatMap((f) => ungated(f, readFileSync(join(APP, f), "utf8")))).toEqual([]);
  for (const file of OPEN) expect(files).toContain(file);
});

test("a page or action without the gate is caught", () => {
  expect(ungated("reports/page.tsx", "export default function Page() {}")).toHaveLength(1);
  expect(ungated("export/route.ts", "export const GET = () => {}")).toHaveLength(1);
  const actions = `"use server";\n\nexport async function wipe(form: FormData) {\n  await erase();\n}\n`;
  expect(ungated("actions.ts", actions)).toEqual(["actions.ts: wipe"]);
  expect(ungated("late.tsx", 'async function x() { "use server"; }')).toHaveLength(1);
});

test("no page is made ahead of time, before anyone has asked for it", () => {
  const layout = readFileSync(join(APP, "layout.tsx"), "utf8");
  expect(layout).toContain('export const dynamic = "force-dynamic"');
  const own = files.filter((f) => f.endsWith("page.tsx"));
  for (const f of own) expect(readFileSync(join(APP, f), "utf8")).not.toContain("const dynamic");
});
