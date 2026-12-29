"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  claimCopy,
  fingerprint,
  invite,
  join,
  passwordProblem,
  readNewPerson,
  signIn,
  signOut,
  theAuth,
} from "../auth/auth.ts";
import { codeIsNext, giveCode } from "../auth/second-step.ts";
import { appUrl } from "../config.ts";
import {
  disablePerson,
  dropSecondStep,
  enablePerson,
  endSessions,
  findInvite,
} from "../db/people.ts";
import { database } from "../db/pool.ts";
import { text, UUID } from "./form-data.ts";
import { mayChange, ourForm, setCookies } from "./guard.ts";

export type FormState = {
  problem?: string;
  wrongCode?: true;
  shown?: { note: string; text: string };
  email?: string;
  name?: string;
};

const ONCE =
  "Copy this link and send it yourself. It works once, for 3 days. You will not see it again.";

async function enter(email: string, password: string, to = "/"): Promise<FormState> {
  const answer = await signIn(theAuth(), { email, password }, await headers());
  if (!answer.ok)
    return {
      email,
      problem:
        answer.why === "wait"
          ? "Too many tries. Wait a minute, then try again."
          : "That email and password don't match. Check both and try again.",
    };
  await setCookies(answer.cookies);
  redirect(answer.second ? "/sign-in/code" : to);
}

export async function setUp(_: FormState, form: FormData): Promise<FormState> {
  await ourForm();
  const typed = { name: text(form, "name"), email: text(form, "email") };
  const given = readNewPerson({ ...typed, password: text(form, "password") });
  if ("problem" in given) return { ...typed, ...given };
  const result = await claimCopy(database(), text(form, "code"), given);
  if (result === "wrong code")
    return {
      ...typed,
      wrongCode: true,
      problem: "That setup code is not right. The installer showed it to you.",
    };
  if (result === "already claimed") redirect("/sign-in");
  return enter(given.email, given.password, "/welcome");
}

export async function signInForm(_: FormState, form: FormData): Promise<FormState> {
  await ourForm();
  return enter(text(form, "email").trim().toLowerCase(), text(form, "password"));
}

/** The second half of signing in, for someone who turned the second step on. */
export async function codeForm(_: FormState, form: FormData): Promise<FormState> {
  await ourForm();
  const from = await headers();
  if (!codeIsNext(from)) redirect("/sign-in");
  const answer = await giveCode(theAuth(), database(), text(form, "code", 40), from);
  if (!answer.ok)
    return {
      problem: {
        wrong: "That code is not right. It changes every 30 seconds, so type the newest one.",
        wait: "Too many wrong codes. Wait 15 minutes, then sign in again.",
        over: "That code can’t be used any more. Sign in with your password again.",
      }[answer.why],
    };
  await setCookies(answer.cookies);
  redirect("/");
}

export async function signOutForm(_: FormState, _form: FormData): Promise<FormState> {
  await ourForm();
  await setCookies(await signOut(theAuth(), await headers()));
  redirect("/sign-in");
}

export async function joinForm(_: FormState, form: FormData): Promise<FormState> {
  await ourForm();
  const code = text(form, "code");
  const gone = { problem: "This link no longer works. Ask the owner for a new one." };
  const found = await findInvite(database(), fingerprint(code));
  if (!found) return gone;
  const password = text(form, "password");
  const typed = { name: text(form, "name"), email: text(form, "email") };
  const given = found.email
    ? (passwordProblem(password) ?? { email: found.email, password })
    : readNewPerson({ ...typed, password });
  if ("problem" in given) return { ...typed, ...given };
  const result = await join(database(), code, given);
  if (result === "link no longer works") return gone;
  if (result === "email in use")
    return { ...typed, problem: "Someone already signs in with that email address." };
  return enter(given.email, given.password);
}

export async function inviteForm(_: FormState, form: FormData): Promise<FormState> {
  const person = await mayChange("people.manage");
  const role = text(form, "role");
  if (role !== "owner" && role !== "staff") return { problem: "Choose what this person may do." };
  const code = await invite(database(), { role }, `person:${person.id}`);
  return { shown: { note: ONCE, text: `${appUrl()}/join/${code}` } };
}

export async function passwordLinkForm(_: FormState, form: FormData): Promise<FormState> {
  const person = await mayChange("people.manage");
  const id = text(form, "id");
  if (!UUID.test(id)) return { problem: "That person was not found." };
  const code = await invite(database(), { person: id }, `person:${person.id}`);
  return { shown: { note: ONCE, text: `${appUrl()}/join/${code}` } };
}

export async function changePersonForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("people.manage");
  const [id, change] = [text(form, "id"), text(form, "change")];
  if (!UUID.test(id)) return { problem: "That person was not found." };
  const actor = `person:${me.id}`;
  if (change === "sign out") await endSessions(database(), id, actor);
  else if (change === "no second step") await dropSecondStep(database(), id, actor);
  else if (change === "turn on") await enablePerson(database(), id, actor);
  else if (change === "turn off" && !(await disablePerson(database(), id, actor)))
    return { problem: "You need at least one owner. Invite another owner first." };
  revalidatePath("/settings/people");
  return {};
}
