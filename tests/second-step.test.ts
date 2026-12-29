import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { type Auth, claimCopy, invite, join, makeAuth, signIn, whoIs } from "../src/auth/auth.ts";
import { newCode, readCode } from "../src/auth/codes.ts";
import {
  beginSetUp,
  codeIsNext,
  finishSetUp,
  giveCode,
  newSpareCodes,
  spareCodesLeft,
  turnOff,
} from "../src/auth/second-step.ts";
import { dropSecondStep, listPeople } from "../src/db/people.ts";
import { migratedDatabase } from "./database.ts";
import { phoneCode } from "./phone.ts";

const URL_ = "http://localhost:3000";
const SETUP = "a-made-up-setup-code";
const ada = { name: "Ada Obi", email: "ada@example.com", password: "four made up words" };
const musa = { name: "Musa Bello", email: "musa@example.com", password: "five other made words" };

let db: Awaited<ReturnType<typeof migratedDatabase>>;
let auth: Auth;
beforeAll(async () => {
  db = await migratedDatabase();
  auth = makeAuth(db.pool, { url: URL_, secret: "made-up-secret-made-up-secret-made-up" });
  await claimCopy(db.pool, SETUP, ada, SETUP);
  await join(db.pool, await invite(db.pool, { role: "staff" }, "person:test"), musa);
});
afterAll(() => db?.drop());
beforeEach(async () => {
  await db.pool.query("DELETE FROM rate_limit");
  for (const { id } of await listPeople(db.pool)) await dropSecondStep(db.pool, id, "server");
  await db.pool.query("DELETE FROM second_step_used");
});
afterEach(() => vi.useRealTimers());

test("the phone in these tests is a true one: the standard's own examples", () => {
  const key = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  expect(phoneCode(key, 59_000, 8)).toBe("94287082");
  expect(phoneCode(key, 1111111109_000, 8)).toBe("07081804");
  expect(phoneCode(key, 20000000000_000, 8)).toBe("65353130");
});

/** Keeps cookies as a browser does: a later one replaces an earlier one, and an ended one goes. */
class Browser {
  jar = new Map<string, string>();
  take(cookies: string[]) {
    for (const cookie of cookies) {
      const [pair = "", ...rest] = cookie.split(";");
      const [name = "", ...value] = pair.split("=");
      if (rest.some((one) => /^\s*max-age=0$/i.test(one))) this.jar.delete(name);
      else this.jar.set(name, value.join("="));
    }
  }
  get headers() {
    const cookie = [...this.jar].map(([name, value]) => `${name}=${value}`).join("; ");
    return new Headers({ origin: URL_, cookie });
  }
  async password(person: { email: string; password: string }) {
    const answer = await signIn(auth, person, this.headers);
    if (!answer.ok) return answer.why;
    this.take(answer.cookies);
    return answer.second ? "code" : "in";
  }
  async code(typed: string) {
    const answer = await giveCode(auth, db.pool, typed, this.headers);
    if (!answer.ok) return answer.why;
    this.take(answer.cookies);
    return "in";
  }
  who = async () => (await whoIs(auth, this.headers))?.name;
}

const keyIn = (uri: string) => new URL(uri).searchParams.get("secret") as string;
async function withSecondStep(person = ada) {
  const browser = new Browser();
  expect(await browser.password(person)).toBe("in");
  const me = (await whoIs(auth, browser.headers)) as NonNullable<Awaited<ReturnType<typeof whoIs>>>;
  const begun = await beginSetUp(auth, person.password, browser.headers);
  if (!begun.ok) throw new Error(begun.why);
  const key = keyIn(begun.uri);
  const done = await finishSetUp(auth, db.pool, me, phoneCode(key), browser.headers);
  if (!done.ok) throw new Error(done.why);
  browser.take(done.cookies);
  return { browser, me, key, codes: begun.codes, uri: begun.uri };
}
/** Half a minute passes, and the phone shows another code. */
const later = (ms = 60_000) => {
  const at = Date.now() + ms;
  if (!vi.isFakeTimers()) vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at);
};

test("the password alone opens nothing, and a code from the phone does", async () => {
  const { browser, key, uri } = await withSecondStep();
  expect(await browser.who()).toBe("Ada Obi");
  expect(uri).toMatch(
    /^otpauth:\/\/totp\/Really%20Paid:ada%40example\.com\?secret=[A-Z2-7]+&issuer=/,
  );
  later();
  const other = new Browser();
  expect(await other.password({ ...ada, password: "four wrong made words" })).toBe("wrong");
  expect(codeIsNext(other.headers)).toBe(false);
  expect(await other.password(ada)).toBe("code");
  expect(codeIsNext(other.headers)).toBe(true);
  expect(await other.who()).toBeUndefined();
  expect(await other.code("000000")).toBe("wrong");
  expect(await other.code("")).toBe("wrong");
  const code = phoneCode(key);
  expect(await other.code(`${code.slice(0, 3)} ${code.slice(3)}`)).toBe("in");
  expect(await other.who()).toBe("Ada Obi");
  expect(codeIsNext(other.headers)).toBe(false);
});

test("not even a session made and taken back in the same breath is left behind", async () => {
  await withSecondStep();
  await db.pool.query("DELETE FROM session");
  const answer = await signIn(auth, ada, new Browser().headers);
  expect(answer).toMatchObject({ ok: true, second: true });
  expect((await db.pool.query("SELECT 1 FROM session")).rowCount).toBe(0);
  // Every cookie of that answer, even the ones that are ended at once, opens nothing.
  const all = answer.ok ? answer.cookies.map((c) => c.split(";")[0]).join("; ") : "";
  expect(await whoIs(auth, new Headers({ origin: URL_, cookie: all }))).toBeUndefined();
});

test("a code works once, also when it is sent twice at the same moment", async () => {
  const { key } = await withSecondStep();
  later();
  const code = phoneCode(key);
  const both = [new Browser(), new Browser()];
  for (const one of both) expect(await one.password(ada)).toBe("code");
  const got = await Promise.all(both.map((one) => one.code(code)));
  expect(got.sort()).toEqual(["in", "over"]);
  expect((await Promise.all(both.map((one) => one.who()))).filter(Boolean)).toHaveLength(1);
  const third = new Browser();
  await third.password(ada);
  expect(await third.code(code)).toBe("over");
  expect(await third.who()).toBeUndefined();
});

test("a code from long ago, or from someone else's phone, is wrong", async () => {
  const his = await withSecondStep(musa);
  const { key } = await withSecondStep();
  const old = phoneCode(key);
  later(5 * 60_000);
  const other = new Browser();
  await other.password(ada);
  expect(await other.code(old)).toBe("wrong");
  expect(await other.code(phoneCode(his.key))).toBe("wrong");
  expect(await other.code(his.codes[0] as string)).toBe("wrong");
  // Musa is signed in on this computer. Ada's password there still asks for Ada's code.
  await his.browser.password(ada);
  expect(await his.browser.code(phoneCode(his.key))).toBe("wrong");
  expect(await his.browser.code(phoneCode(key))).toBe("in");
  expect(await his.browser.who()).toBe("Ada Obi");
});

test("guessing codes ends quickly: five for a password, then ten in a row lock it", async () => {
  const { key } = await withSecondStep();
  later();
  const guess = async (times: number) => {
    const one = new Browser();
    await one.password(ada);
    const said: string[] = [];
    for (let i = 0; i < times; i++) {
      await db.pool.query("DELETE FROM rate_limit");
      said.push(await one.code("000000"));
    }
    return { one, said };
  };
  const first = await guess(6);
  expect(first.said).toEqual(["wrong", "wrong", "wrong", "wrong", "wrong", "over"]);
  expect(await first.one.code(phoneCode(key))).toBe("over");
  await guess(5);
  const { one } = await guess(0);
  expect(await one.code(phoneCode(key))).toBe("wait");
  later(16 * 60_000);
  const after = new Browser();
  await after.password(ada);
  expect(await after.code(phoneCode(key))).toBe("in");
});

test("too many tries in a minute are refused, whatever they are", async () => {
  await withSecondStep();
  const said: string[] = [];
  for (let i = 0; i < 3; i++) {
    const one = new Browser();
    await one.password(ada);
    for (let j = 0; j < 4; j++) said.push(await one.code("000000"));
  }
  expect(said.at(-1)).toBe("wait");
});

test("a lost phone: each spare code works once, however it is typed", async () => {
  const { codes, me } = await withSecondStep();
  expect(new Set(codes).size).toBe(10);
  for (const code of codes) expect(code).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);
  const [first = "", second = ""] = codes;
  const one = new Browser();
  await one.password(ada);
  expect(await one.code(` ${first.toUpperCase().replace("-", " ")} `)).toBe("in");
  expect(await spareCodesLeft(auth, db.pool, me)).toBe(9);
  const again = new Browser();
  await again.password(ada);
  expect(await again.code(first)).toBe("wrong");
  const twice = [new Browser(), new Browser()];
  for (const each of twice) await each.password(ada);
  const got = await Promise.all(twice.map((each) => each.code(second)));
  expect(got.filter((one) => one === "in")).toHaveLength(1);
  expect(await spareCodesLeft(auth, db.pool, me)).toBe(8);
});

test("new spare codes end the old ones, and need the password", async () => {
  const { browser, codes, me } = await withSecondStep();
  const make = (password: string) => newSpareCodes(auth, db.pool, me, password, browser.headers);
  expect(await make("not her password")).toEqual({ ok: false, why: "wrong" });
  const made = await make(ada.password);
  if (!made.ok) throw new Error(made.why);
  const one = new Browser();
  await one.password(ada);
  expect(await one.code(codes[0] as string)).toBe("wrong");
  expect(await one.code(made.codes[0] as string)).toBe("in");
});

test("turning it on needs the password and a first code, and signs out every other place", async () => {
  const [here, there] = [new Browser(), new Browser()];
  await here.password(ada);
  await there.password(ada);
  const me = (await whoIs(auth, here.headers)) as NonNullable<Awaited<ReturnType<typeof whoIs>>>;
  expect(await beginSetUp(auth, "not her password", here.headers)).toMatchObject({ why: "wrong" });
  const first = await beginSetUp(auth, ada.password, here.headers);
  // Closed half-way: the password alone still works, and starting again makes a new secret.
  expect(await new Browser().password(ada)).toBe("in");
  expect(await spareCodesLeft(auth, db.pool, me)).toBeUndefined();
  const next = await beginSetUp(auth, ada.password, here.headers);
  if (!first.ok || !next.ok) throw new Error("not begun");
  const finish = (code: string) => finishSetUp(auth, db.pool, me, code, here.headers);
  expect(await finish(phoneCode(keyIn(first.uri)))).toMatchObject({ why: "wrong" });
  expect(await finish("not a code")).toMatchObject({ why: "wrong" });
  const done = await finish(phoneCode(keyIn(next.uri)));
  if (!done.ok) throw new Error(done.why);
  here.take(done.cookies);
  expect(await here.who()).toBe("Ada Obi");
  expect(await there.who()).toBeUndefined();
  // Nobody who is signed in can change the phone without turning it off first.
  expect(await beginSetUp(auth, ada.password, here.headers)).toMatchObject({ ok: false });
});

test("turning it off needs the password", async () => {
  const { browser, me } = await withSecondStep();
  const off = (password: string) => turnOff(auth, db.pool, me, password, browser.headers);
  expect(await off("not her password")).toEqual({ ok: false, why: "wrong" });
  expect(await new Browser().password(ada)).toBe("code");
  expect(await off(ada.password)).toMatchObject({ ok: true });
  expect(await new Browser().password(ada)).toBe("in");
});

test("an owner or the server can turn it off for a lost phone, which is signed out", async () => {
  const { browser, me } = await withSecondStep(musa);
  expect(await dropSecondStep(db.pool, me.id, "person:test")).toBe(true);
  expect(await dropSecondStep(db.pool, me.id, "person:test")).toBe(false);
  expect(await browser.who()).toBeUndefined();
  expect(await new Browser().password(musa)).toBe("in");
});

test("a link for a new password doesn't go around the phone", async () => {
  const { me } = await withSecondStep(musa);
  const link = await invite(db.pool, { person: me.id }, "person:test");
  expect(await join(db.pool, link, { password: musa.password })).toBe("done");
  expect(await new Browser().password(musa)).toBe("code");
});

test("nothing that opens the second step is kept in plain words", async () => {
  const { key, codes } = await withSecondStep();
  const { rows } = await db.pool.query("SELECT * FROM second_step");
  const kept = JSON.stringify(rows);
  for (const secret of [key, ...codes]) expect(kept).not.toContain(secret);
  const history = await db.pool.query<{ action: string }>("SELECT action FROM event");
  const actions = history.rows.map(({ action }) => action);
  for (const action of ["on", "off"]) expect(actions).toContain(`person.second_step_${action}`);
  expect(actions).toContain("person.spare_code_used");
});

test("what is typed is read as one of the two codes, or as neither", () => {
  expect(readCode("123 456")).toEqual({ phone: "123456" });
  expect(readCode("K7MFQ 2XHPD")).toEqual({ spare: "k7mfq-2xhpd" });
  for (const text of ["", "12345", "1234567", "k7mfq-2xhp", "k7mfq-2xhp1", "k7mfq-2xhpdd"])
    expect(readCode(text)).toBeUndefined();
  expect(readCode(newCode())).toHaveProperty("spare");
});
