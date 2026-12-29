import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { join } from "node:path";

const LONGEST = 15_000;
const LARGEST_ANSWER = 80 * 1024 * 1024;

let last: Promise<unknown> = Promise.resolve();
/** One at a time, so that many files sent at once can't use up the memory. */
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = last.then(work);
  last = mine.catch(() => {});
  return mine;
}

/** The real place, because the rights below are checked after links are followed. */
export const PLACE = () => realpathSync(join(process.cwd(), "src", "importer"));
/** It may read its own code. It may not read or write other files, start programs or load others. */
export const rights = (...places: string[]) => [
  "--permission",
  ...places.map((place) => `--allow-fs-read=${place}/*`),
  ...["--max-old-space-size=256", "--no-warnings"],
];
/** The settings hold the keys to everything, so it gets none of them. */
export const NOTHING = { NODE_ENV: "production" } as const;

/**
 * Opens a file from outside in a program of its own (docs/security.md, T12). It gets no settings, no keys,
 * and no right to read other files, start programs or stay long. Undefined: it stopped without an answer.
 */
export function openApart<T>(
  program: string,
  body: Buffer,
  {
    longest = LONGEST,
    reads = [],
    given = [],
  }: Partial<Record<"reads" | "given", string[]>> & {
    longest?: number;
  } = {},
): Promise<T | undefined> {
  const here = PLACE();
  return new Promise((done) => {
    const child = spawn(
      process.execPath,
      [...rights(here, ...reads), join(here, program), ...given],
      {
        cwd: here,
        env: NOTHING,
        stdio: ["pipe", "pipe", "ignore"],
        timeout: longest,
        killSignal: "SIGKILL",
      },
    );
    const parts: Buffer[] = [];
    let size = 0;
    child.stdout.on("data", (part: Buffer) => {
      size += part.length;
      if (size > LARGEST_ANSWER) child.kill("SIGKILL");
      else parts.push(part);
    });
    child.on("error", () => done(undefined));
    child.stdin.on("error", () => {}); // it stopped before it had read everything
    child.on("close", (code) => {
      if (code !== 0) return done(undefined);
      try {
        done(JSON.parse(Buffer.concat(parts).toString("utf8")));
      } catch {
        done(undefined);
      }
    });
    child.stdin.end(body);
  });
}
