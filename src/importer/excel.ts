import { inTurn, openApart } from "./apart.ts";

const FAILED = {
  problem:
    "This Excel file could not be opened. In Excel, choose Save As, then CSV, and send that.",
};
const OLD = {
  problem:
    "This is an old Excel file, or one with a password. In Excel, choose Save As, then .xlsx, without a password.",
};

/**
 * An Excel file becomes the same lines in CSV, as it arrives. From then on there is one kind of file, and
 * a harmful one is never kept. Any other file is given back as it is.
 */
export async function fromExcel(body: Buffer): Promise<{ body: Buffer } | { problem: string }> {
  const starts = (hex: string) => body.subarray(0, hex.length / 2).toString("hex") === hex;
  if (starts("d0cf11e0")) return OLD;
  if (!starts("504b0304")) return { body };
  const answer = await inTurn(() => openExcel(body));
  return "csv" in answer ? { body: Buffer.from(answer.csv) } : answer;
}

/** `longest` is replaced in tests only. */
export const openExcel = async (body: Buffer, longest?: number) =>
  (await openApart<{ csv: string } | { problem: string }>("excel-program.ts", body, {
    ...(longest && { longest }),
  })) ?? FAILED;
