/** Catch documents that have drifted: dead links, unlisted pages, undefined numbers, internal planning. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const HOMES = { R: "docs/product.md", Q: "docs/architecture.md", T: "docs/security.md" };
const ADR_PARTS = [
  "Status:",
  "## Context",
  "## Options",
  "## Decision",
  "## Consequences",
  "## How we",
];
const SKIP = new Set(["node_modules", ".next", ".git", "private", "var", "AGENTS.md", "CLAUDE.md"]);

const withoutCode = (text: string) => text.replace(/^```[\s\S]*?^```/gm, "");
const anchors = (text: string) =>
  new Set(
    [...withoutCode(text).matchAll(/^#{1,6} +(.+?) *$/gm)].map((m) =>
      (m[1] ?? "")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\-_ ]/gu, "")
        .replaceAll(" ", "-"),
    ),
  );

export function checkDocs(root: string): string[] {
  const pages = new Map(
    readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((path) => path.endsWith(".md") && !path.split("/").some((part) => SKIP.has(part)))
      .map((path) => [path, readFileSync(join(root, path), "utf8")] as const),
  );
  const errors: string[] = [];

  for (const [page, text] of pages) {
    for (const [, link = ""] of withoutCode(text).matchAll(/\[[^\]]+\]\(([^)\s]+)\)/g)) {
      if (/^(https:|mailto:)/.test(link)) continue;
      if (link.startsWith("http:")) {
        errors.push(`${page}: ${link} is not encrypted`);
        continue;
      }
      const [path = "", anchor] = link.split("#");
      const target = path ? resolve(root, dirname(page), path) : join(root, page);
      const known = pages.get(relative(root, target));
      if (!existsSync(target)) errors.push(`${page}: ${link} does not exist`);
      else if (anchor && known && !anchors(known).has(anchor))
        errors.push(`${page}: ${link} has no such heading`);
    }
  }

  // Every number that is used must be defined.
  for (const [letter, home] of Object.entries(HOMES)) {
    const defined = new Set(
      [...(pages.get(home) ?? "").matchAll(new RegExp(`^\\| (${letter}\\d+) \\|`, "gm"))].map(
        (m) => m[1],
      ),
    );
    if (!defined.size) errors.push(`${home}: defines no ${letter} numbers`);
    for (const [page, text] of pages)
      for (const [used] of text.matchAll(new RegExp(`\\b${letter}\\d{1,2}\\b`, "g")))
        if (!defined.has(used)) errors.push(`${page}: ${used} is not defined in ${home}`);
  }

  // The roadmap says what comes next. Milestone numbers mean nothing to a reader.
  for (const [page, text] of pages)
    for (const [milestone] of withoutCode(text).matchAll(/\bM\d\b/g))
      errors.push(`${page}: ${milestone} is an internal milestone`);

  const index = pages.get("docs/README.md") ?? "";
  for (const page of pages.keys())
    if (
      page.startsWith("docs/") &&
      page !== "docs/README.md" &&
      !index.includes(`(${page.slice(5)})`)
    )
      errors.push(`docs/README.md does not list ${page.slice(5)}`);

  [...pages.keys()]
    .filter((page) => /^docs\/adr\/\d/.test(page))
    .sort()
    .forEach((page, i) => {
      const number = String(i + 1).padStart(4, "0");
      if (!page.startsWith(`docs/adr/${number}-`))
        errors.push(`${page}: expected number ${number}`);
      for (const part of ADR_PARTS)
        if (!pages.get(page)?.includes(part)) errors.push(`${page}: missing '${part}'`);
    });
  return [...new Set(errors)].sort();
}

if (import.meta.main) {
  const errors = checkDocs(resolve(import.meta.dirname, ".."));
  console.log(errors.join("\n") || "documents: ok");
  process.exitCode = errors.length ? 1 : 0;
}
