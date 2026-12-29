/**
 * Opens one Excel file, as its own program (docs/security.md, T12). It is started by apart.ts with no
 * settings, no keys, and no right to read other files, start programs or stay longer than a few seconds.
 */
import { NotRead, readWorkbook, toCsv } from "./xlsx.ts";

const parts: Buffer[] = [];
for await (const part of process.stdin) parts.push(part);
let answer: { csv: string } | { problem: string };
try {
  answer = { csv: toCsv(readWorkbook(Buffer.concat(parts))) };
} catch (error) {
  if (!(error instanceof NotRead)) throw error;
  answer = { problem: error.message };
}
process.stdout.write(JSON.stringify(answer));
