/**
 * Takes the words out of one PDF, as its own program (docs/security.md, T12). It is started by apart.ts with
 * no settings, no keys, and no right to read other files, start programs or stay longer than a few seconds.
 */
import type * as Pdf from "unpdf/pdfjs";
import { type Piece, wordsOn } from "./pdf-words.ts";

/** An order is short. A catalogue or a contract is not one, and would cost a lot to read. */
const MOST_PAGES = 10;

export type Opened = { pages: string[] } | { problem: string };

/** Some PDFs don't say which letters their shapes stand for. What comes out is then nonsense. */
const readable = (words: string) =>
  (words.match(/[\p{Co}\p{Cn}\uFFFD]|(?!\n)\p{Cc}/gu)?.length ?? 0) < words.length / 20 + 1;

const parts: Buffer[] = [];
for await (const part of process.stdin) parts.push(part);

async function open(): Promise<Opened> {
  // It may not look for the library by name, so it is told where it is.
  const { getDocument }: typeof Pdf = await import(process.argv[2] ?? "");
  const data = new Uint8Array(Buffer.concat(parts));
  let file: Awaited<ReturnType<typeof getDocument>["promise"]>;
  try {
    file = await getDocument({ data, verbosity: 0 }).promise;
  } catch (error) {
    return {
      problem:
        (error as Error).name === "PasswordException"
          ? "This PDF is locked with a password. Ask for one without it."
          : "This PDF is damaged, or is not really a PDF. Ask for it again, or send a photo of it.",
    };
  }
  if (file.numPages > MOST_PAGES)
    return { problem: `This PDF has more than ${MOST_PAGES} pages. Send only the order.` };
  const pages: string[] = [];
  for (let i = 1; i <= file.numPages; i++) {
    const { items } = await (await file.getPage(i)).getTextContent();
    const words = wordsOn(items.filter((item): item is Piece & typeof item => "str" in item));
    pages.push(readable(words) ? words : "");
  }
  return { pages };
}
process.stdout.write(JSON.stringify(await open()));
