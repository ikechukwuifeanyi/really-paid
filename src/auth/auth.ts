import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { betterAuth } from "better-auth";
import { parseSetCookieHeader } from "better-auth/cookies";
import { hashPassword } from "better-auth/crypto";
import { twoFactor } from "better-auth/plugins/two-factor";
import { addressHeader, appUrl, authSecret, setupCode } from "../config.ts";
import {
  addInvite,
  createFirstOwner,
  findInvite,
  type InviteFor,
  isActive,
  type Role,
  takeInvite,
} from "../db/people.ts";
import { database } from "../db/pool.ts";
import { newCode } from "./codes.ts";
import { type Action, may } from "./permissions.ts";

type Database = ReturnType<typeof database>;
export type Settings = { url: string; secret: string; addressHeader?: string | undefined };
export type Person = { id: string; name: string; email: string; role: Role };

export const SHORTEST_PASSWORD = 12;
export const SPARE_CODES = 10;
const DAYS = 24 * 60 * 60;

/**
 * Better Auth checks passwords and keeps sessions. Its web addresses are never opened to the
 * internet: our forms call it from the server, so there is nothing else to protect.
 */
export function makeAuth(pool: Database, settings: Settings) {
  return betterAuth({
    appName: "Really Paid",
    baseURL: settings.url,
    secret: settings.secret,
    database: pool,
    telemetry: { enabled: false },
    // Its messages can hold an email address, so only the level is kept.
    logger: {
      level: "error",
      log: (level) => console.error(JSON.stringify({ event: "auth", level })),
    },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true, // people join by setup code or invitation only
      minPasswordLength: SHORTEST_PASSWORD,
      maxPasswordLength: 128,
    },
    user: {
      modelName: "person",
      fields: { emailVerified: "email_verified", createdAt: "created_at", updatedAt: "updated_at" },
      additionalFields: {
        role: { type: "string", required: true, input: false },
        disabledAt: { type: "date", required: false, input: false, fieldName: "disabled_at" },
      },
    },
    account: {
      modelName: "sign_in",
      fields: {
        userId: "person_id",
        accountId: "account_id",
        providerId: "provider_id",
        accessToken: "access_token",
        refreshToken: "refresh_token",
        idToken: "id_token",
        accessTokenExpiresAt: "access_token_expires_at",
        refreshTokenExpiresAt: "refresh_token_expires_at",
        createdAt: "created_at",
        updatedAt: "updated_at",
      },
    },
    session: {
      modelName: "session",
      fields: {
        userId: "person_id",
        expiresAt: "expires_at",
        ipAddress: "ip_address",
        userAgent: "user_agent",
        createdAt: "created_at",
        updatedAt: "updated_at",
      },
      expiresIn: 3 * DAYS,
      disableSessionRefresh: true, // three days, however much it is used
    },
    verification: {
      modelName: "verification",
      fields: { expiresAt: "expires_at", createdAt: "created_at", updatedAt: "updated_at" },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      modelName: "rate_limit",
      fields: { lastRequest: "last_request" },
      customRules: {
        "/sign-in/email": { window: 60, max: 10 },
        "/two-factor/*": { window: 60, max: 10 },
      },
    },
    advanced: {
      database: { generateId: "uuid" },
      // Callers can invent this header. Without one the host's proxy sets, everyone shares one limit.
      ipAddress: { ipAddressHeaders: settings.addressHeader ? [settings.addressHeader] : [] },
    },
    plugins: [
      // Five tries for each password given, and ten in a row lock the second step for 15 minutes.
      twoFactor({
        issuer: "Really Paid",
        backupCodeOptions: {
          customBackupCodesGenerate: () => Array.from({ length: SPARE_CODES }, newCode),
        },
        schema: {
          user: { fields: { twoFactorEnabled: "second_step" } },
          twoFactor: {
            modelName: "second_step",
            fields: {
              userId: "person_id",
              backupCodes: "codes",
              verified: "proven",
              failedVerificationCount: "wrong",
              lockedUntil: "locked_until",
            },
          },
        },
      }),
    ],
    databaseHooks: {
      session: {
        create: { before: async (session) => (await isActive(pool, session.userId)) && undefined },
      },
    },
  });
}
export type Auth = ReturnType<typeof makeAuth>;

let auth: Auth | undefined;
export function theAuth(): Auth {
  auth ??= makeAuth(database(), {
    url: appUrl(),
    secret: authSecret(),
    addressHeader: addressHeader(),
  });
  return auth;
}

/** Goes through the library's own request path, so its rate limit and origin check both apply. */
export async function send(auth: Auth, path: string, body: object, from: Headers, cookies = "") {
  const { baseURL, advanced } = auth.options;
  const headers = new Headers({ "content-type": "application/json", cookie: cookies });
  for (const name of ["origin", "user-agent", ...(advanced.ipAddress.ipAddressHeaders ?? [])]) {
    const value = from.get(name);
    if (value) headers.set(name, value);
  }
  const answer = await auth.handler(
    new Request(`${baseURL}/api/auth${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    }),
  );
  const said = (await answer.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: answer.ok, status: answer.status, said, cookies: answer.headers.getSetCookie() };
}

/** With `second`, the password was right but nobody is signed in yet: a code from the phone is next. */
export async function signIn(
  auth: Auth,
  given: { email: string; password: string },
  from: Headers,
) {
  const { email, password } = given;
  const { ok, status, said, cookies } = await send(
    auth,
    "/sign-in/email",
    { email, password },
    from,
  );
  if (ok) return { ok: true as const, cookies, second: said.twoFactorRedirect === true };
  return { ok: false as const, why: status === 429 ? ("wait" as const) : ("wrong" as const) };
}

export async function signOut(auth: Auth, headers: Headers) {
  const answer = await auth.api.signOut({ headers, returnHeaders: true });
  return answer.headers.getSetCookie();
}

/** The library writes cookies as headers. Our actions set them one by one. */
export const readCookies = (headers: string[]) =>
  headers.flatMap((header) =>
    [...parseSetCookieHeader(header)].map(([name, cookie]) => ({
      name,
      value: cookie.value,
      httpOnly: true,
      sameSite: "lax" as const,
      path: "/",
      secure: name.startsWith("__Secure-"),
      maxAge: Number(cookie["max-age"] ?? 0),
    })),
  );

export async function whoIs(auth: Auth, headers: Headers): Promise<Person | undefined> {
  const found = await auth.api.getSession({ headers });
  if (!found || found.user.disabledAt) return undefined;
  const { id, name, email, role } = found.user;
  return role === "owner" || role === "staff" ? { id, name, email, role } : undefined;
}

export type Access = { person: Person } | { refused: "nobody" | "role" | "origin" };

/** The one gate. Every page and every action passes through it. */
export async function access(
  auth: Auth,
  headers: Headers,
  action: Action,
  change: boolean,
): Promise<Access> {
  if (change && !fromOurPages(auth, headers)) return { refused: "origin" };
  const person = await whoIs(auth, headers);
  if (!person) return { refused: "nobody" };
  return may(person.role, action) ? { person } : { refused: "role" };
}

/** A change must come from our own pages. A request that doesn't say where it is from is refused. */
export const fromOurPages = (auth: Auth, headers: Headers) =>
  headers.get("origin") === auth.options.baseURL;

export const fingerprint = (code: string) => createHash("sha256").update(code).digest();

export function readNewPerson(form: { name: string; email: string; password: string }) {
  const name = form.name.trim();
  const email = form.email.trim().toLowerCase();
  const { password } = form;
  if (!name || name.length > 80) return { problem: "Enter your name." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)
    return { problem: "Enter an email address, such as ada@example.com." };
  return passwordProblem(password) ?? { name, email, password };
}
export const passwordProblem = (password: string) =>
  password.length < SHORTEST_PASSWORD || password.length > 128 || new Set(password).size < 5
    ? { problem: `Use at least ${SHORTEST_PASSWORD} characters. Three or four words work well.` }
    : undefined;

type Ready = { name: string; email: string; password: string };

/** The first person to open a new copy must know the code from its settings (T7). */
export async function claimCopy(
  pool: Database,
  code: string,
  given: Ready,
  expected = setupCode(),
  demo = false,
) {
  if (!timingSafeEqual(fingerprint(code.trim()), fingerprint(expected)))
    return "wrong code" as const;
  const { name, email, password } = given;
  const passwordHash = await hashPassword(password);
  const id = await createFirstOwner(pool, { name, email, passwordHash }, demo);
  return id ? ("done" as const) : ("already claimed" as const);
}

/** Returns the code once. Only its fingerprint is stored. */
export async function invite(pool: Database, given: InviteFor, actor: string): Promise<string> {
  const code = randomBytes(24).toString("base64url");
  await addInvite(pool, given, fingerprint(code), 72, actor);
  return code;
}

export async function join(
  pool: Database,
  code: string,
  given: { name?: string; email?: string; password: string },
): Promise<"done" | "link no longer works" | "email in use"> {
  // Hashing is slow on purpose, so a made-up link must not be able to ask for it.
  if (!(await findInvite(pool, fingerprint(code)))) return "link no longer works";
  const { password, ...rest } = given;
  try {
    const id = await takeInvite(pool, fingerprint(code), {
      ...rest,
      passwordHash: await hashPassword(password),
    });
    return id ? "done" : "link no longer works";
  } catch (error) {
    if ((error as { code?: string }).code === "23505") return "email in use";
    throw error;
  }
}
