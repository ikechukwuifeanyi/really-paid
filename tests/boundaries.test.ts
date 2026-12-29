import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { expect, test } from "vitest";

/** The table in docs/architecture.md#parts. A part may use itself and what is listed here. */
const MAY_USE: Record<string, string[]> = {
  app: [
    "auth",
    "config",
    "connections",
    "core",
    "db",
    "importer",
    "reader",
    "receiving",
    "telling",
    "worker",
  ],
  auth: ["config", "db"],
  config: [],
  connections: ["core"],
  core: [],
  db: ["config", "core", "worker/queues"],
  demo: ["auth", "config", "connections", "connectors", "core", "db", "importer", "receiving"],
  importer: ["core", "db"],
  instrumentation: ["config", "worker"],
  proxy: [],
  reader: ["connections", "core", "db"],
  receiving: ["connections", "connectors", "core", "db"],
  sending: ["connections", "core", "db"],
  telling: ["config", "connections", "core", "db"],
  worker: ["db", "receiving", "sending", "telling"],
};
const ONLY: Record<string, string[]> = {
  pg: ["db"],
  "better-auth": ["auth"],
  "pg-boss": ["db", "worker"],
  next: ["app", "proxy"],
  nodemailer: ["telling"],
  imapflow: ["receiving"],
  mailauth: ["receiving"],
  "postal-mime": ["receiving"],
  unpdf: ["importer"],
  react: ["app"],
  uqr: ["app"],
};

const SRC = join(import.meta.dirname, "../src");
const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) =>
  /\.tsx?$/.test(f),
);
/** Brands live beside src, in connectors/. Their own rule is in connectors.test.ts. */
const partOf = (path: string) =>
  path
    .replace(/^\.\.\/(?=connectors\/)/, "")
    .split("/")[0]
    ?.replace(/\.tsx?$/, "") ?? "";

function problems(file: string, text: string): string[] {
  const from = partOf(file);
  const allowed = MAY_USE[from];
  if (!allowed) return [`${file}: '${from}' is not a part listed in docs/architecture.md`];
  return [...text.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].flatMap(
    ([, name = ""]) => {
      if (name.startsWith(".")) {
        const target = relative(SRC, resolve(SRC, dirname(file), name)).replace(/\.tsx?$/, "");
        // Where the version is written. It holds no code.
        if (file === "config.ts" && target === "../package.json") return [];
        const to = partOf(target);
        return to === from || allowed.includes(to) || allowed.includes(target)
          ? []
          : [`${file} may not use ${target}`];
      }
      const owners = ONLY[name.split("/")[0] ?? ""];
      return owners && !owners.includes(from) ? [`${file} may not use ${name}`] : [];
    },
  );
}

test("each part uses only what it may", () => {
  expect(files.length).toBeGreaterThan(5);
  expect(files.flatMap((file) => problems(file, readFileSync(join(SRC, file), "utf8")))).toEqual(
    [],
  );
});

test("only the reader knows an AI provider's address", () => {
  const known = files.filter((file) =>
    /api\.(anthropic|openai|deepseek)|generativelanguage|@ai-sdk|@anthropic-ai/.test(
      readFileSync(join(SRC, file), "utf8"),
    ),
  );
  expect(known.sort()).toEqual(
    ["anthropic", "deepseek", "google", "openai"].map((name) => `reader/${name}.ts`),
  );
});

test("the architecture page matches the enforced boundaries", () => {
  const page = readFileSync(join(SRC, "../docs/architecture.md"), "utf8");
  const rows = [...page.matchAll(/^\| `(\w+)` \|[^|]*\|([^|]*)\|$/gm)];
  // Connections live beside src. The shared tests check what each of them can reach.
  const inside = rows.filter(([, part]) => part !== "connectors");
  expect(inside).toHaveLength(rows.length - 1);
  const documented = inside.map(([, part = "", uses = ""]) => [
    part,
    [...uses.matchAll(/`([\w/]+)`/g)].map((m) => m[1]).sort(),
  ]);
  expect(Object.fromEntries(documented)).toEqual(MAY_USE);
});

test.each([
  ["config.ts", 'import { database } from "./db/pool.ts";'],
  ["app/page.tsx", 'import { Client } from "pg";'],
  ["worker/worker.ts", 'const x = await import("../app/page.tsx");'],
  ["extras/new.ts", ""],
])("a rule broken in %s is caught", (file, text) => {
  expect(problems(file, text)).toHaveLength(1);
});

test("the development server may not write files into the project", async () => {
  const { default: config } = await import("../next.config.ts");
  expect(config.agentRules).toBe(false);
  expect(config.experimental?.agentUpgrade).toBe(false);
});
