import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import {
  type Auth,
  access,
  claimCopy,
  invite,
  join,
  makeAuth,
  readNewPerson,
  signIn,
  signOut,
  whoIs,
} from "../src/auth/auth.ts";
import { ACTIONS, type Action } from "../src/auth/permissions.ts";
import { addressHeader, appUrl, secret } from "../src/config.ts";
import {
  createFirstOwner,
  disablePerson,
  enablePerson,
  endSessions,
  listPeople,
  type Role,
} from "../src/db/people.ts";
import { migratedDatabase } from "./database.ts";

const URL_ = "http://localhost:3000";
const CODE = "a-made-up-setup-code";
const PASSWORD = "four made up words";
const ada = { name: "Ada Obi", email: "ada@example.com", password: PASSWORD };
const musa = { name: "Musa Bello", email: "musa@example.com", password: PASSWORD };

let db: Awaited<ReturnType<typeof migratedDatabase>>;
let auth: Auth;
beforeAll(async () => {
  db = await migratedDatabase();
  auth = makeAuth(db.pool, { url: URL_, secret: "made-up-secret-made-up-secret-made-up" });
});
afterAll(() => db?.drop());
beforeEach(() => db.pool.query("DELETE FROM rate_limit"));

const from = (cookies: string[] = [], origin: string | null = URL_) => {
  const headers = new Headers(origin ? { origin } : {});
  headers.set("cookie", cookies.map((c) => c.split(";")[0]).join("; "));
  return headers;
};
async function enter(person: { email: string; password: string }, auth_ = auth) {
  const answer = await signIn(auth_, person, from());
  return answer.ok ? from(answer.cookies) : answer.why;
}
const idOf = async (email: string) =>
  (await listPeople(db.pool)).find((p) => p.email === email)?.id as string;

test("a stranger can't claim a new copy, and only one of two people at once can", async () => {
  expect(await claimCopy(db.pool, "a-guessed-setup-code", ada, CODE)).toBe("wrong code");
  expect(await claimCopy(db.pool, "", ada, CODE)).toBe("wrong code");
  expect(await listPeople(db.pool)).toEqual([]);
  const both = await Promise.all([
    claimCopy(db.pool, CODE, ada, CODE),
    claimCopy(db.pool, ` ${CODE} `, { ...musa, email: "other@example.com" }, CODE),
  ]);
  expect(both.sort()).toEqual(["already claimed", "done"]);
  const people = await listPeople(db.pool);
  expect(people).toMatchObject([{ role: "owner" }]);
  // Whoever won, make them Ada, so the other tests can sign in.
  await db.pool.query("UPDATE person SET name = $1, email = $2", [ada.name, ada.email]);
  expect(await claimCopy(db.pool, CODE, musa, CODE)).toBe("already claimed");
});

test("an invited person joins once, with the role they were invited for", async () => {
  const code = await invite(db.pool, { role: "staff" }, "person:test");
  expect(await join(db.pool, "wrong", musa)).toBe("link no longer works");
  expect(await join(db.pool, code, { ...musa, email: ada.email })).toBe("email in use");
  const twice = await Promise.all([
    join(db.pool, code, musa),
    join(db.pool, code, { ...musa, email: "second@example.com" }),
  ]);
  expect(twice.sort()).toEqual(["done", "link no longer works"]);
  expect((await listPeople(db.pool)).filter((p) => p.role === "staff")).toHaveLength(1);
  await db.pool.query("UPDATE person SET name = $1, email = $2 WHERE role = 'staff'", [
    musa.name,
    musa.email,
  ]);
  expect(JSON.stringify((await db.pool.query("SELECT * FROM invite")).rows)).not.toContain(code);
});

test("a link that is too old no longer works", async () => {
  const code = await invite(db.pool, { role: "staff" }, "person:test");
  const owner = new (await import("pg")).Client({ connectionString: db.owner });
  await owner.connect();
  await owner.query("UPDATE invite SET expires_at = now() WHERE used_at IS NULL");
  await owner.end();
  expect(await join(db.pool, code, { ...musa, email: "late@example.com" })).toBe(
    "link no longer works",
  );
});

test("sign in, be known, sign out", async () => {
  expect(await enter({ ...ada, password: "four other made words" })).toBe("wrong");
  expect(await enter({ ...ada, email: "nobody@example.com" })).toBe("wrong");
  const headers = (await enter({ ...ada, email: "ADA@example.com" })) as Headers;
  expect(await whoIs(auth, headers)).toMatchObject({ name: "Ada Obi", role: "owner" });
  expect(await whoIs(auth, from())).toBeUndefined();
  expect(await whoIs(auth, from(["better-auth.session_token=made.up"]))).toBeUndefined();
  await signOut(auth, headers);
  expect(await whoIs(auth, headers)).toBeUndefined();
});

test("cookies can't be read by scripts, and are secure on a real address", async () => {
  const real = makeAuth(db.pool, {
    url: "https://paid.example.com",
    secret: "made-up-secret-made-up-secret-made-up",
  });
  const answer = await signIn(real, ada, from([], "https://paid.example.com"));
  expect(answer.ok && answer.cookies.join()).toMatch(/__Secure-.*HttpOnly.*SameSite=Lax/i);
  expect(answer.ok && answer.cookies.join()).toMatch(/;\s*Secure/i);
});

test("nobody can sign up by themselves", async () => {
  const answer = await auth.handler(
    new Request(`${URL_}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: URL_ },
      body: JSON.stringify({ ...ada, email: "new@example.com", role: "owner" }),
    }),
  );
  expect(await answer.json()).toMatchObject({ code: "EMAIL_PASSWORD_SIGN_UP_DISABLED" });
  expect(await idOf("new@example.com")).toBeUndefined();
});

/** The whole table, written out: a change to who may do what must be made here too. */
const EXPECTED: Record<Action, Role[]> = {
  "payment.view": ["owner", "staff"],
  "payment.answer": ["owner", "staff"],
  "payment.undo": ["owner", "staff"],
  "payment.match": ["owner", "staff"],
  "payment.set_aside": ["owner"],
  "settings.view": ["owner", "staff"],
  "account.own": ["owner", "staff"],
  "customer.data": ["owner"],
  "care.manage": ["owner"],
  "alerts.own": ["owner", "staff"],
  "alerts.manage": ["owner"],
  "matching.manage": ["owner"],
  "statement.import": ["owner"],
  "connection.manage": ["owner"],
  "ai.manage": ["owner"],
  "people.manage": ["owner"],
  "order.send": ["owner", "staff"],
  "order.approve": ["owner", "staff"],
  "list.view": ["owner", "staff"],
  "list.import": ["owner"],
  "order.view": ["owner", "staff"],
  "order.change": ["owner", "staff"],
};
test("every action, tried by each role, by nobody and from another site", async () => {
  expect(ACTIONS.sort()).toEqual(Object.keys(EXPECTED).sort());
  const signedIn = { owner: await enter(ada), staff: await enter(musa) } as Record<Role, Headers>;
  for (const action of ACTIONS)
    for (const change of [false, true]) {
      for (const role of ["owner", "staff"] as const) {
        const got = await access(auth, signedIn[role], action, change);
        const want = EXPECTED[action].includes(role) ? { person: { role } } : { refused: "role" };
        expect(got, `${role} ${action}`).toMatchObject(want);
      }
      expect(await access(auth, from(), action, change)).toEqual({ refused: "nobody" });
    }
  for (const origin of ["https://evil.example.com", "null", null]) {
    const headers = new Headers(signedIn.owner);
    if (origin) headers.set("origin", origin);
    else headers.delete("origin");
    expect(await access(auth, headers, "people.manage", true)).toEqual({ refused: "origin" });
  }
  const made_up = "people.erase" as Action;
  expect(await access(auth, signedIn.owner, made_up, false)).toEqual({ refused: "role" });
});

test("turning someone off ends their access at once, and the last owner can't be turned off", async () => {
  const headers = (await enter(musa)) as Headers;
  const id = await idOf(musa.email);
  const link = await invite(db.pool, { person: id }, "person:test");
  expect(await disablePerson(db.pool, id, "person:test")).toBe(true);
  expect(await whoIs(auth, headers)).toBeUndefined();
  expect(await enter(musa)).toBe("wrong");
  expect(await join(db.pool, link, { password: "words they made up" })).toBe(
    "link no longer works",
  );
  expect(await disablePerson(db.pool, await idOf(ada.email), "person:test")).toBe(false);
  await enablePerson(db.pool, id, "person:test");
  expect(await enter(musa)).toBeInstanceOf(Headers);
});

test("a link made by someone who was turned off lets nobody in", async () => {
  const bola = { name: "Bola Ade", email: "bola@example.com", password: PASSWORD };
  await join(db.pool, await invite(db.pool, { role: "owner" }, "person:test"), bola);
  const id = await idOf(bola.email);
  const links = [
    await invite(db.pool, { role: "owner" }, `person:${id}`),
    await invite(db.pool, { person: await idOf(ada.email) }, `person:${id}`),
  ];
  const kept = await invite(db.pool, { role: "staff" }, "person:test");
  const back = { ...bola, email: "bola-again@example.com" };
  const used = () => Promise.all(links.map((link) => join(db.pool, link, back)));
  await disablePerson(db.pool, id, "person:test");
  links.push(await invite(db.pool, { role: "owner" }, `person:${id}`)); // a request already on its way
  expect(new Set(await used())).toEqual(new Set(["link no longer works"]));
  await enablePerson(db.pool, id, "person:test");
  links.pop();
  expect(new Set(await used())).toEqual(new Set(["link no longer works"]));
  expect(await join(db.pool, kept, { ...bola, email: "other-staff@example.com" })).toBe("done");
});

test("a session that outlives its person opens nothing", async () => {
  const headers = (await enter(musa)) as Headers;
  const off = "UPDATE person SET disabled_at = now() WHERE email = $1";
  await db.pool.query(off, [musa.email]);
  expect(await whoIs(auth, headers)).toBeUndefined();
  await db.pool.query("UPDATE person SET disabled_at = NULL WHERE email = $1", [musa.email]);
  expect(await whoIs(auth, headers)).toBeDefined();
});

test("many people claiming a copy at the same moment make one owner", async () => {
  const fresh = await migratedDatabase();
  try {
    const claims = Array.from({ length: 5 }, (_, i) =>
      createFirstOwner(fresh.pool, { name: "Ada", email: `a${i}@example.com`, passwordHash: "x" }),
    );
    expect((await Promise.all(claims)).filter(Boolean)).toHaveLength(1);
    expect(await listPeople(fresh.pool)).toHaveLength(1);
  } finally {
    await fresh.drop();
  }
});

test("a new password signs out old sessions and cancels older links", async () => {
  const old = (await enter(musa)) as Headers;
  const id = await idOf(musa.email);
  const [first, second] = [
    await invite(db.pool, { person: id }, "server"),
    await invite(db.pool, { person: id }, "server"),
  ];
  const changed = { ...musa, password: "quite different words now" };
  expect(await join(db.pool, second, { password: changed.password })).toBe("done");
  expect(await whoIs(auth, old)).toBeUndefined();
  expect(await enter(musa)).toBe("wrong");
  expect(await enter(changed)).toBeInstanceOf(Headers);
  expect(await join(db.pool, first, { password: PASSWORD })).toBe("link no longer works");
  const again = (await enter(changed)) as Headers;
  await endSessions(db.pool, id, "person:test");
  expect(await whoIs(auth, again)).toBeUndefined();
});

test("a session ends after three days, however much it is used", async () => {
  const headers = (await enter(ada)) as Headers;
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(Date.now() + 2.9 * 86_400_000);
    expect(await whoIs(auth, headers)).toBeDefined();
    vi.setSystemTime(Date.now() + 0.2 * 86_400_000);
    expect(await whoIs(auth, headers)).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});

test("guessing is slowed down, and a made-up address doesn't avoid it", async () => {
  const guess = (auth_: Auth, extra: Record<string, string>) => {
    const headers = from();
    for (const [name, value] of Object.entries(extra)) headers.set(name, value);
    return signIn(auth_, { ...ada, password: "a wrong password" }, headers);
  };
  for (let i = 0; i < 10; i++)
    expect(await guess(auth, { "x-forwarded-for": `198.51.100.${i}` })).toMatchObject({
      why: "wrong",
    });
  expect(await guess(auth, { "x-forwarded-for": "198.51.100.99" })).toMatchObject({ why: "wait" });

  await db.pool.query("DELETE FROM rate_limit");
  const behind = makeAuth(db.pool, {
    url: URL_,
    secret: "made-up-secret-made-up-secret-made-up",
    addressHeader: "x-proxy-address",
  });
  for (let i = 0; i < 11; i++) await guess(behind, { "x-proxy-address": "198.51.100.1" });
  expect(await guess(behind, { "x-proxy-address": "198.51.100.1" })).toMatchObject({ why: "wait" });
  expect(await guess(behind, { "x-proxy-address": "198.51.100.2" })).toMatchObject({
    why: "wrong",
  });
});

test("the history says who did what, without a name or address", async () => {
  const { rows } = await db.pool.query("SELECT * FROM event");
  const actions = new Set(rows.map((r) => r.action));
  for (const action of [
    "copy.claimed",
    "person.joined",
    "person.turned_off",
    "person.password_set",
  ])
    expect(actions).toContain(action);
  // Ids are random and can spell "ada", so they are left out.
  const words = JSON.stringify(rows).replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "id");
  expect(words).not.toMatch(/ada|musa|@/i);
});

test("the app can't delete a person or change an invitation", async () => {
  for (const sql of [
    "DELETE FROM person",
    "DELETE FROM sign_in",
    "DELETE FROM invite",
    "UPDATE invite SET role = 'owner'",
    "UPDATE invite SET expires_at = now() + interval '1 year'",
  ])
    await expect(db.pool.query(sql), sql).rejects.toMatchObject({ code: "42501" });
});

test("weak or unusable details are refused in plain words", () => {
  expect(readNewPerson({ ...ada, email: " ADA@Example.com " })).toMatchObject({ email: ada.email });
  for (const bad of [
    { name: " " },
    { name: "x".repeat(81) },
    { email: "ada" },
    { email: "a b@example.com" },
    { password: "short" },
    { password: "aaaaaaaaaaaaaaaa" },
    { password: "abcde".repeat(26) },
  ])
    expect(readNewPerson({ ...ada, ...bad }), JSON.stringify(bad)).toHaveProperty("problem");
});

test("settings that would be unsafe stop the program", () => {
  expect(appUrl({ APP_URL: "https://paid.example.com/" } as never)).toBe(
    "https://paid.example.com",
  );
  for (const url of [
    "http://paid.example.com",
    "paid.example.com",
    "https://a.example/x",
    "ftp://a.b",
  ])
    expect(() => appUrl({ APP_URL: url } as never), url).toThrow("APP_URL");
  const example = { S: "local-only-secret-that-is-long-enough" };
  const here = { ...example, APP_URL: "http://localhost:3000" };
  expect(secret("S", 32, here as never)).toBe(example.S);
  const real = { ...example, APP_URL: "https://paid.example.com" };
  expect(() => secret("S", 32, real as never)).toThrow("example value");
  expect(() => secret("S", 99, here as never)).toThrow("at least 99");
  expect(addressHeader({ CLIENT_ADDRESS_HEADER: " CF-Connecting-IP " } as never)).toBe(
    "cf-connecting-ip",
  );
  expect(addressHeader({ CLIENT_ADDRESS_HEADER: "" } as never)).toBeUndefined();
});
