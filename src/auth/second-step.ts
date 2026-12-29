import { record, secondStepIsOn, spendCode } from "../db/people.ts";
import type { database } from "../db/pool.ts";
import { type Auth, fingerprint, type Person, send } from "./auth.ts";
import { readCode } from "./codes.ts";

type Database = ReturnType<typeof database>;
export type Refused = { ok: false; why: "wrong" | "wait" | "over" };
type Answer = Awaited<ReturnType<typeof send>>;

/** "over": the password must be given again. */
const refused = ({ status, said }: Answer): Refused => ({
  ok: false,
  why:
    status === 429
      ? "wait"
      : ["INVALID_CODE", "INVALID_BACKUP_CODE", "INVALID_PASSWORD"].includes(String(said.code))
        ? "wrong"
        : "over",
});

/** The library's cookie that says whose password was right a moment ago. */
const waiting = (from: Headers) =>
  (from.get("cookie") ?? "")
    .split(/;\s*/)
    .filter((one) => /^(__Secure-)?better-auth\.two_factor=./.test(one))
    .join("; ");
export const codeIsNext = (from: Headers) => waiting(from) !== "";

/** The second half of signing in. */
export async function giveCode(auth: Auth, pool: Database, typed: string, from: Headers) {
  const code = readCode(typed);
  if (!code) return { ok: false, why: "wrong" } satisfies Refused;
  const phone = "phone" in code;
  const answer = await send(
    auth,
    phone ? "/two-factor/verify-totp" : "/two-factor/verify-backup-code",
    { code: phone ? code.phone : code.spare },
    from,
    // Not the session of someone else who is signed in here, or their code would be asked for.
    waiting(from),
  );
  if (!answer.ok) return refused(answer);
  const { user, token } = answer.said as { user: { id: string }; token: string };
  if (phone && !(await spendCode(pool, user.id, fingerprint(code.phone)))) {
    await pool.query("DELETE FROM session WHERE token = $1", [token]);
    return { ok: false, why: "over" } satisfies Refused;
  }
  if (!phone) await record(pool, `person:${user.id}`, "person.spare_code_used", user.id);
  return { ok: true as const, cookies: answer.cookies };
}

const own = (from: Headers) => from.get("cookie") ?? "";

/** Makes the secret for the phone, and the spare codes. Nothing is asked for until `finishSetUp`. */
export async function beginSetUp(auth: Auth, password: string, from: Headers) {
  const answer = await send(auth, "/two-factor/enable", { password }, from, own(from));
  if (!answer.ok) return refused(answer);
  const { totpURI, backupCodes } = answer.said as { totpURI: string; backupCodes: string[] };
  return { ok: true as const, uri: totpURI, codes: backupCodes };
}

/** The first code from the phone turns it on, and signs out every other place. */
export async function finishSetUp(
  auth: Auth,
  pool: Database,
  me: Person,
  typed: string,
  from: Headers,
) {
  const code = readCode(typed);
  if (!code || !("phone" in code)) return { ok: false, why: "wrong" } satisfies Refused;
  const answer = await send(auth, "/two-factor/verify-totp", { code: code.phone }, from, own(from));
  if (!answer.ok) return refused(answer);
  const cookie = answer.cookies.map((one) => one.split(";")[0]).join("; ");
  const now = await auth.api.getSession({ headers: new Headers({ cookie }) });
  if (!now) return { ok: false, why: "over" } satisfies Refused;
  await spendCode(pool, me.id, fingerprint(code.phone));
  await secondStepIsOn(pool, me.id, now.session.token);
  return { ok: true as const, cookies: answer.cookies };
}

/** The old ones stop working. */
export async function newSpareCodes(
  auth: Auth,
  pool: Database,
  me: Person,
  password: string,
  from: Headers,
) {
  const answer = await send(
    auth,
    "/two-factor/generate-backup-codes",
    { password },
    from,
    own(from),
  );
  if (!answer.ok) return refused(answer);
  await record(pool, `person:${me.id}`, "person.spare_codes_made", me.id);
  return { ok: true as const, codes: (answer.said as { backupCodes: string[] }).backupCodes };
}

export async function turnOff(
  auth: Auth,
  pool: Database,
  me: Person,
  password: string,
  from: Headers,
) {
  const answer = await send(auth, "/two-factor/disable", { password }, from, own(from));
  if (!answer.ok) return refused(answer);
  await record(pool, `person:${me.id}`, "person.second_step_off", me.id);
  return { ok: true as const, cookies: answer.cookies };
}

/** How many spare codes are left, or nothing when the second step is off. */
export async function spareCodesLeft(auth: Auth, pool: Database, me: Person) {
  const { rows } = await pool.query<{ on: boolean }>(
    "SELECT second_step AS on FROM person WHERE id = $1",
    [me.id],
  );
  if (!rows[0]?.on) return undefined;
  const { backupCodes } = await auth.api.viewBackupCodes({ body: { userId: me.id } });
  return backupCodes.length;
}
