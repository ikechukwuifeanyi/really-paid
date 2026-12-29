import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type TLSSocket } from "node:tls";

export const HOST = "imap.example.com";
export type Letter = { uid: number; at: Date; raw: Buffer };

/** A made-up mail server that speaks as much IMAP as reading one mailbox needs. */
export async function mailServer() {
  const folder = mkdtempSync(join(tmpdir(), "rp-imap-"));
  const [key, cert] = [join(folder, "key"), join(folder, "cert")];
  execFileSync(
    "openssl",
    [
      ...["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes"],
      ...["-keyout", key, "-out", cert, "-days", "1", "-subj", `/CN=${HOST}`],
      ...["-addext", `subjectAltName=DNS:${HOST}`],
    ],
    { stdio: "ignore" },
  );
  const ca = readFileSync(cert);
  const state = {
    ...{ letters: [] as Letter[], validity: 7, password: "made-up-app-password" },
    /** Every command it was given, without the login. */
    heard: [] as string[],
  };
  const server = createServer({ key: readFileSync(key), cert: ca }, (socket) =>
    talk(socket, state),
  );
  rmSync(folder, { recursive: true });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    state,
    wires: {
      resolve: async () => ({ address: "127.0.0.1", family: 4 as const }),
      ...{ port: (server.address() as AddressInfo).port, tls: { ca }, longest: 5000 },
    },
    stop: () => new Promise((done) => server.close(done)),
  };
}

type State = Awaited<ReturnType<typeof mailServer>>["state"];
function talk(socket: TLSSocket, state: State) {
  const say = (...lines: string[]) => socket.write(lines.map((l) => `${l}\r\n`).join(""));
  const quoted = (text: string) => `"${text.replaceAll(/["\\]/g, "\\$&")}"`;
  const day = (at: Date) => {
    const [, d, m, y] = at.toUTCString().split(" ");
    return `${d}-${m}-${y} ${at.toISOString().slice(11, 19)} +0000`;
  };
  socket.on("error", () => {});
  say("* OK [CAPABILITY IMAP4rev1] made up");
  let left = "";
  socket.on("data", (data) => {
    left += data;
    for (let end = left.indexOf("\r\n"); end >= 0; end = left.indexOf("\r\n")) {
      answer(left.slice(0, end));
      left = left.slice(end + 2);
    }
  });
  function answer(line: string) {
    const [tag = "", ...rest] = line.split(" ");
    const said = rest.join(" ");
    const { letters } = state;
    if (!/^LOGIN/i.test(said)) state.heard.push(said);
    const has = (range: string, uid: number, i: number) =>
      range.split(",").some((part) => {
        const [from = "", to = from] = part.split(":");
        const last = letters.at(-1)?.uid ?? 0;
        const [a, b] = [Number(from), to === "*" ? last : Number(to)];
        // As the standard has it, "9:*" always gives at least the last one.
        return (
          (uid >= Math.min(a, b) && uid <= Math.max(a, b)) ||
          (to === "*" && i === letters.length - 1)
        );
      });
    if (/^LOGIN/i.test(said))
      return said.includes(state.password)
        ? say(`${tag} OK in`)
        : say(`${tag} NO [AUTHENTICATIONFAILED] wrong`);
    if (/^CAPABILITY/i.test(said)) return say("* CAPABILITY IMAP4rev1", `${tag} OK done`);
    if (/^(EXAMINE|SELECT)/i.test(said))
      return say(
        `* ${letters.length} EXISTS`,
        "* FLAGS ()",
        `* OK [UIDVALIDITY ${state.validity}] x`,
        `* OK [UIDNEXT ${(letters.at(-1)?.uid ?? 0) + 1}] x`,
        `${tag} OK [READ-ONLY] open`,
      );
    if (/^UID SEARCH/i.test(said)) {
      const since = new Date(/SINCE "?([\w-]+)/i.exec(said)?.[1] ?? 0);
      const found = letters.filter(({ at }) => at.getTime() >= since.getTime());
      return say(`* SEARCH ${found.map(({ uid }) => uid).join(" ")}`.trim(), `${tag} OK done`);
    }
    const [, range = "", what = ""] = /^UID FETCH (\S+) (.*)$/i.exec(said) ?? [];
    if (!range) return say('* LIST () "/" INBOX', `${tag} OK done`);
    for (const [i, { uid, at, raw }] of letters.entries()) {
      if (!has(range, uid, i)) continue;
      const [, name = "", box = "", host = ""] =
        /^From: *(?:"?([^"<\r\n]*?)"? *<)?([^@<\s]+)@([^>\s]+)/im.exec(raw.toString()) ?? [];
      const from = `((${name ? quoted(name) : "NIL"} NIL ${quoted(box)} ${quoted(host)}))`;
      const parts = [`UID ${uid}`];
      if (/INTERNALDATE/i.test(what)) parts.push(`INTERNALDATE "${day(at)}"`);
      if (/RFC822\.SIZE/i.test(what)) parts.push(`RFC822.SIZE ${raw.length}`);
      if (/ENVELOPE/i.test(what))
        parts.push(`ENVELOPE (NIL NIL ${from} ${from} ${from} NIL NIL NIL NIL NIL)`);
      const [, most] = /BODY\.PEEK\[\](?:<0\.(\d+)>)?/i.exec(what) ?? [];
      if (/BODY\.PEEK\[\]/i.test(what)) {
        const part = raw.subarray(0, most ? Number(most) : undefined);
        socket.write(
          `* ${i + 1} FETCH (${parts.join(" ")} BODY[]${most ? "<0>" : ""} {${part.length}}\r\n`,
        );
        socket.write(part);
        say(")");
      } else say(`* ${i + 1} FETCH (${parts.join(" ")})`);
    }
    say(`${tag} OK done`);
  }
}
