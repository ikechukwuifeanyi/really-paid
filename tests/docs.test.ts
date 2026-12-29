import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { checkDocs } from "../scripts/check-docs.ts";
import { logos } from "../scripts/logos.ts";

const ROOT = join(import.meta.dirname, "..");
let copy: string;
beforeEach(() => {
  copy = mkdtempSync(join(tmpdir(), "rp-docs-"));
  for (const path of [
    "docs",
    "README.md",
    "ROADMAP.md",
    "llms.txt",
    "CONTRIBUTING.md",
    "SECURITY.md",
    "LICENSE",
    "CODE_OF_CONDUCT.md",
    "GOVERNANCE.md",
    "CHANGELOG.md",
    "brand",
    "src",
    "migrations",
    "connectors",
    "tests",
    "deploy/compose.yaml",
  ])
    cpSync(join(ROOT, path), join(copy, path), { recursive: true });
});
afterEach(() => rmSync(copy, { recursive: true }));

const edit = (page: string, change: (text: string) => string) =>
  writeFileSync(join(copy, page), change(readFileSync(join(copy, page), "utf8")));

test("the documents are sound", () => expect(checkDocs(copy)).toEqual([]));

test("the logos in the README are the ones that the app shows", () => {
  const folder = join(ROOT, "docs/pictures/logos");
  for (const [name, svg] of logos())
    expect(readFileSync(join(folder, name), "utf8"), `${name}: run node scripts/logos.ts`).toBe(
      svg,
    );
  const pictures = readFileSync(join(ROOT, "README.md"), "utf8").matchAll(/src="([^"]+)"/g);
  for (const [, path = ""] of pictures)
    if (!path.startsWith("https:")) expect(existsSync(join(ROOT, path)), path).toBe(true);
});

test("the page for AI tools leads only to files that exist", () => {
  const links = [
    ...readFileSync(join(ROOT, "llms.txt"), "utf8").matchAll(/\/blob\/main\/([^)]+)\)/g),
  ].map((one) => one[1] ?? "");
  expect(links.length).toBeGreaterThan(5);
  expect(links.filter((link) => !existsSync(join(ROOT, link)))).toEqual([]);
});

test.each([
  ["a dead link", "README.md", (t: string) => `${t}\n[x](docs/nowhere.md)`, "does not exist"],
  [
    "a dead heading",
    "README.md",
    (t: string) => `${t}\n[x](docs/product.md#nowhere)`,
    "no such heading",
  ],
  [
    "a plain web link",
    "README.md",
    (t: string) => `${t}\n[x](http://example.com)`,
    "not encrypted",
  ],
  ["an unknown number", "README.md", (t: string) => `${t}\nSee T99.`, "T99 is not defined"],
  [
    "an internal milestone",
    "docs/product.md",
    (t: string) => `${t}\nThis comes in M5.`,
    "M5 is an internal milestone",
  ],
  [
    "an unlisted page",
    "docs/README.md",
    (t: string) => t.replace("(product.md)", "()"),
    "does not list product.md",
  ],
])("%s is caught", (_, page, change, message) => {
  edit(page, change);
  expect(checkDocs(copy).join("\n")).toContain(message);
});
