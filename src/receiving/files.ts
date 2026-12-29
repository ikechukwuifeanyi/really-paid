import { reportProblem } from "../connections/contract.ts";
import { readStatement, type StatementFormat, type Summary } from "../connections/statement.ts";
import { approveFile, findFile, knownLines, lineKey, openFile } from "../db/files.ts";
import { saveNotice } from "../db/notices.ts";
import type { Database } from "../db/pool.ts";

export const LARGEST_FILE = 10 * 1024 * 1024;
const LIMITS = { perMinute: 20, bytesPerDay: 200 * 1024 * 1024 };

/** Keeps a file as it is. The same file again gives back the copy we have. */
export async function saveFile(pool: Database, connection: string, body: Buffer) {
  const saved = await saveNotice(pool, connection, body, "confirmed", LIMITS);
  if (saved === "full") return undefined;
  return saved === "known" ? findFile(pool, connection, body) : saved.id;
}

export type FilePreview = {
  summary: Summary;
  /** Lines that would be added, and lines we already have. */
  fresh: number;
  known: number;
  problems: { line?: number | undefined; why: string }[];
  first: { amount: bigint; from: number; to: number; lump: boolean }[];
  /** Reasons to look again. The owner must accept them before the file counts. */
  warnings: string[];
};

const some = (count: number, one: string, many: string) =>
  count === 1 ? `1 ${one}` : `${count} ${many}`;

/** What a file would add, with nothing saved yet. */
export async function previewFile(
  pool: Database,
  connection: string,
  body: Buffer,
  format: StatementFormat,
): Promise<FilePreview> {
  const { reports, problems, summary } = readStatement(body, format);
  const bad = reports.flatMap((r) => reportProblem(r) ?? []);
  const { records, spans } = await knownLines(
    pool,
    connection,
    reports.map((r) => r.record),
  );
  const fresh = reports.filter((r) => !records.has(lineKey(r)));
  // A day in the middle of an earlier file is complete, so a new line on it is strange. The first
  // and last days may have been cut short.
  const DAY = 86_400_000;
  const late = fresh.filter((r) => spans.some((s) => r.from >= s.from + DAY && r.to <= s.to - DAY));

  const warnings: string[] = [];
  if (late.length)
    warnings.push(
      `${some(late.length, "line is", "lines are")} new, but on days you have already imported. If this file was exported in another way, or is for another account, the same money would be counted twice.`,
    );
  if (summary.balanceBreaks)
    warnings.push(
      `The balance does not add up in ${some(summary.balanceBreaks, "place", "places")}. A line may be missing, or a column may be wrong.`,
    );
  if (problems.length + bad.length)
    warnings.push(
      `${some(problems.length + bad.length, "line", "lines")} could not be read, and will not be counted.`,
    );
  if (summary.unmarkedLumps)
    warnings.push(
      `${some(summary.unmarkedLumps, "payment looks", "payments look")} like a lump sum from a POS or online payment company. Counting it as a customer's payment would count that money twice.`,
    );
  if (summary.reversals)
    warnings.push(
      `${some(summary.reversals, "line shows", "lines show")} money taken back. This is not read yet, so check those payments yourself.`,
    );
  return {
    summary,
    fresh: fresh.length,
    known: reports.length - fresh.length,
    problems: [...problems, ...bad.map((why) => ({ why }))],
    first: fresh
      .slice(0, 5)
      .map((r) => ({ amount: r.amount, from: r.from, to: r.to, lump: r.kind === "settlement" })),
    warnings,
  };
}

/** Counts a file. Everything is worked out again here, so an old page can't skip a warning. */
export async function acceptFile(
  pool: Database,
  connection: string,
  notice: string,
  format: StatementFormat,
  sure: boolean,
  actor: string,
): Promise<"accepted" | "already" | "gone" | "not sure" | "nothing"> {
  const file = await openFile(pool, connection, notice);
  if (!file || file.erased) return "gone";
  if (file.approved) return "already";
  const { warnings, fresh, known } = await previewFile(pool, connection, file.body, format);
  if (!fresh && !known) return "nothing";
  if (warnings.length && !sure) return "not sure";
  return (await approveFile(pool, connection, notice, format, actor)) ? "accepted" : "already";
}
