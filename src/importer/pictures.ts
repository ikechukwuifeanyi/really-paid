import { realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { type FileKind, LONGEST_WORDS } from "../core/files.ts";
import { inTurn, openApart } from "./apart.ts";
import { cleanJpeg, sizeOf } from "./image.ts";
import type { Opened } from "./pdf-program.ts";

/** Pages without a word in them are scans or pictures. */
export type OrderFile = {
  kind: FileKind;
  body: Buffer;
  words: string;
  pages: number;
  bare: number;
};

/** The smallest limit of the AI companies, for either side of a picture. */
const LONGEST_SIDE = 8000;
const FAILED = "This PDF could not be opened. Send a photo or a screenshot of it instead.";
const LIBRARY = () => realpathSync(join(process.cwd(), "node_modules", "unpdf", "dist"));

/** What it really is, by its first bytes. A name or a label can say anything. */
export function kindOf(body: Buffer): FileKind | "heic" | undefined {
  if (body.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
  if (body.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png";
  const [first, third] = [body.toString("latin1", 0, 4), body.toString("latin1", 8, 12)];
  if (first === "RIFF" && third === "WEBP") return "image/webp";
  // Some programs write a little before the mark, and every reader allows it.
  if (body.subarray(0, 1024).includes("%PDF-")) return "application/pdf";
  if (body.toString("latin1", 4, 8) === "ftyp" && /^(hei|hev|mif1|msf1)/.test(third)) return "heic";
  return undefined;
}

/** Checks a PDF or a photo of an order, and takes out what it can without AI. */
export async function openOrderFile(body: Buffer): Promise<OrderFile | { problem: string }> {
  const kind = kindOf(body);
  if (kind === "heic")
    return {
      problem: "This photo is in Apple's own format. Take a screenshot of it, and send that.",
    };
  if (!kind) return { problem: "Send a PDF, or a photo in JPEG, PNG or WebP." };
  if (kind === "application/pdf") return openPdf(body);
  const clean = kind === "image/jpeg" ? cleanJpeg(body) : body;
  const size = clean && sizeOf(clean, kind);
  if (!clean || !size?.width || !size.height)
    return { problem: "This photo is damaged. Take it again, or send a screenshot of it." };
  if (Math.max(size.width, size.height) > LONGEST_SIDE)
    return { problem: "This photo is more than 8,000 dots wide or high. Send a smaller one." };
  return { kind, body: clean, words: "", pages: 1, bare: 1 };
}

/** `longest` is replaced in tests only. */
export async function openPdf(
  body: Buffer,
  longest?: number,
): Promise<OrderFile | { problem: string }> {
  const place = LIBRARY();
  const opened = await inTurn(() =>
    openApart<Opened>("pdf-program.ts", body, {
      ...{ reads: [place], given: [pathToFileURL(join(place, "pdfjs.mjs")).href] },
      ...(longest && { longest }),
    }),
  );
  if (!opened) return { problem: FAILED };
  if ("problem" in opened) return opened;
  const { pages } = opened;
  const words = pages.filter(Boolean).join("\n\n").replaceAll("\0", "");
  if (words.length > LONGEST_WORDS)
    return { problem: "This PDF holds more than 10,000 characters. Send only the order." };
  return {
    ...{ kind: "application/pdf", body, words, pages: pages.length },
    bare: pages.filter((page) => !page).length,
  };
}
