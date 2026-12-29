import type { StatementFormat } from "../../connections/statement.ts";
import { showMoney } from "../../core/money.ts";
import { showWhen } from "../../core/when.ts";
import { database } from "../../db/pool.ts";
import { previewFile } from "../../receiving/files.ts";
import type { Says } from "../what-it-says.tsx";

export type FileState = {
  problem?: string;
  roles?: string[];
  preview?: Says & { format: string };
};

const naira = (minor: bigint) => showMoney({ minor, currency: "NGN" });
const count = (n: number) => n.toLocaleString("en-GB");

/** What a file says, in words, for the owner to accept or not. */
export async function stateOfFile(
  connection: string,
  body: Buffer,
  format: StatementFormat,
): Promise<FileState> {
  const read = await previewFile(database(), connection, body, format);
  const { summary } = read;
  if (!read.fresh && !read.known)
    return { problem: read.problems[0]?.why ?? "No money in was found." };
  const day = (at: number | undefined) =>
    at === undefined ? "" : showWhen({ from: at, to: at + 1 });
  const rows: [string, string][] = [
    ["Dates", `${day(summary.first)} to ${day(summary.last)}`],
    ["Payments in", count(summary.payments)],
    ["Their total", naira(summary.total)],
    ["Payouts, not counted as payments", count(summary.lumps)],
    ["Money in that you told us to skip", count(summary.skipped)],
    ["Money out, not counted", count(summary.out)],
    ["Lines you already sent", count(read.known)],
    ["New lines", count(read.fresh)],
    [
      "Balance",
      summary.balanceBreaks === undefined
        ? "Not checked, because there is no balance column"
        : summary.balanceBreaks
          ? "Does not add up"
          : "Adds up on every line",
    ],
  ];
  return {
    preview: {
      rows,
      first: read.first.map((f) => [showWhen(f) + (f.lump ? " (payout)" : ""), naira(f.amount)]),
      warnings: read.warnings,
      problems: read.problems
        .slice(0, 20)
        .map(({ line, why }) => (line ? `Line ${line}: ${why}` : why)),
      format: JSON.stringify(format),
    },
  };
}
