/**
 * Draws the logos in the README from the ones that the app shows, so that they can't differ:
 *   node scripts/logos.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  ClipboardList,
  FileSpreadsheet,
  Landmark,
  type LucideIcon,
  Mail,
  Smartphone,
  Webhook,
} from "lucide-react";
import { createElement, type ReactElement } from "react";
import type { Drawn } from "../src/connections/contract.ts";
import { COMPANIES } from "../src/reader/ask.ts";
import { CONNECTORS } from "../src/receiving/connectors.ts";

/** It comes without types, and nothing else here needs them. */
const { renderToStaticMarkup }: { renderToStaticMarkup: (one: ReactElement) => string } =
  createRequire(import.meta.url)("react-dom/server");

/** The white card is there for GitHub's dark theme too, because most logos are drawn for a light ground. */
const card = (title: string, inside: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><title>${title}</title><rect x="1" y="1" width="94" height="94" rx="20" fill="#fff" stroke="#d5dbd6" stroke-width="2"/>${inside}</svg>\n`;

const logo = (title: string, { from: [x, y] = [0, 0], size: [wide, high], shapes }: Drawn) =>
  card(
    title,
    `<svg role="presentation" x="18" y="18" width="60" height="60" viewBox="${x} ${y} ${wide} ${high}">${shapes
      .map(({ path, fill }) => {
        const colour = fill === "ink" ? "#17211b" : fill;
        return `<path fill="${colour}" fill-rule="evenodd" d="${path}"/>`;
      })
      .join("")}</svg>`,
  );
/** For what no company stands behind. */
const sign = (title: string, icon: LucideIcon) =>
  card(
    title,
    renderToStaticMarkup(
      createElement(icon, { x: 24, y: 24, size: 48, color: "#1f5c33", strokeWidth: 1.75 }),
    ),
  );

/** Alerts go there. The app names it in words, so only this page needs its mark, unchanged. */
const SLACK: Drawn = {
  size: [127, 127],
  shapes: [
    {
      fill: "#E01E5A",
      path: "M27.2 80c0 7.3-5.9 13.2-13.2 13.2C6.7 93.2.8 87.3.8 80c0-7.3 5.9-13.2 13.2-13.2h13.2V80zm6.6 0c0-7.3 5.9-13.2 13.2-13.2 7.3 0 13.2 5.9 13.2 13.2v33c0 7.3-5.9 13.2-13.2 13.2-7.3 0-13.2-5.9-13.2-13.2V80z",
    },
    {
      fill: "#36C5F0",
      path: "M47 27c-7.3 0-13.2-5.9-13.2-13.2C33.8 6.5 39.7.6 47 .6c7.3 0 13.2 5.9 13.2 13.2V27H47zm0 6.7c7.3 0 13.2 5.9 13.2 13.2 0 7.3-5.9 13.2-13.2 13.2H13.9C6.6 60.1.7 54.2.7 46.9c0-7.3 5.9-13.2 13.2-13.2H47z",
    },
    {
      fill: "#2EB67D",
      path: "M99.9 46.9c0-7.3 5.9-13.2 13.2-13.2 7.3 0 13.2 5.9 13.2 13.2 0 7.3-5.9 13.2-13.2 13.2H99.9V46.9zm-6.6 0c0 7.3-5.9 13.2-13.2 13.2-7.3 0-13.2-5.9-13.2-13.2V13.8C66.9 6.5 72.8.6 80.1.6c7.3 0 13.2 5.9 13.2 13.2v33.1z",
    },
    {
      fill: "#ECB22E",
      path: "M80.1 99.8c7.3 0 13.2 5.9 13.2 13.2 0 7.3-5.9 13.2-13.2 13.2-7.3 0-13.2-5.9-13.2-13.2V99.8h13.2zm0-6.6c-7.3 0-13.2-5.9-13.2-13.2 0-7.3 5.9-13.2 13.2-13.2h33.1c7.3 0 13.2 5.9 13.2 13.2 0 7.3-5.9 13.2-13.2 13.2H80.1z",
    },
  ],
};
const SIGNS: Record<string, LucideIcon> = {
  statement: Landmark,
  "bank-alerts": Mail,
  "mail-orders": Mail,
};

/** Each file, and what is in it. */
export function logos(): Map<string, string> {
  const files = new Map<string, string>();
  for (const [name, { title, logo: own }] of CONNECTORS)
    files.set(`${name}.svg`, own ? logo(title, own) : sign(title, SIGNS[name] ?? Webhook));
  for (const { id, title, logo: own } of COMPANIES) files.set(`${id}.svg`, logo(title, own));
  files.set("slack.svg", logo("Slack", SLACK));
  files.set("excel.svg", sign("Excel file", FileSpreadsheet));
  files.set("phone.svg", sign("Phone", Smartphone));
  files.set("typed.svg", sign("Typed order", ClipboardList));
  return files;
}

if (import.meta.main) {
  const out = new URL("../docs/pictures/logos/", import.meta.url);
  mkdirSync(out, { recursive: true });
  for (const [name, svg] of logos()) writeFileSync(new URL(name, out), svg);
}
