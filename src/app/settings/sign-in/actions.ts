"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { encode } from "uqr";
import { theAuth } from "../../../auth/auth.ts";
import {
  beginSetUp,
  finishSetUp,
  newSpareCodes,
  type Refused,
  turnOff,
} from "../../../auth/second-step.ts";
import { database } from "../../../db/pool.ts";
import type { FormState } from "../../actions.ts";
import { text } from "../../form-data.ts";
import { mayChange, setCookies } from "../../guard.ts";

/** What the phone needs, once: a square to scan, the same as words, and the spare codes. */
export type Begun = {
  problem?: string;
  square?: { size: number; path: string };
  key?: string;
  codes?: string[];
};

const said = (why: Refused["why"], wrong: string) =>
  ({
    wrong,
    wait: "Too many tries. Wait a minute, then try again.",
    over: "This was changed on another screen. Close this and try again.",
  })[why];
const PASSWORD = "That is not your password. Try again.";

/** Drawn here, because the square holds the secret and no other company may see it. */
function draw(uri: string) {
  const { size, data } = encode(uri, { ecc: "M", border: 0 });
  const path = data
    .flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : [])))
    .join("");
  return { size, path };
}

export async function beginStepForm(_: Begun, form: FormData): Promise<Begun> {
  await mayChange("account.own");
  const begun = await beginSetUp(theAuth(), text(form, "password"), await headers());
  if (!begun.ok) return { problem: said(begun.why, PASSWORD) };
  const secret = new URL(begun.uri).searchParams.get("secret") ?? "";
  return {
    square: draw(begun.uri),
    key: secret.match(/.{1,4}/g)?.join(" ") ?? "",
    codes: begun.codes,
  };
}

export async function finishStepForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("account.own");
  const code = text(form, "code", 40);
  const done = await finishSetUp(theAuth(), database(), me, code, await headers());
  if (!done.ok)
    return {
      problem: said(
        done.why,
        "That code is not right. Type the newest one, and check that the time on your phone is set automatically.",
      ),
    };
  await setCookies(done.cookies);
  revalidatePath("/settings", "layout");
  return {};
}

export async function spareCodesForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("account.own");
  const password = text(form, "password");
  const made = await newSpareCodes(theAuth(), database(), me, password, await headers());
  if (!made.ok) return { problem: said(made.why, PASSWORD) };
  revalidatePath("/settings/sign-in");
  return {
    shown: {
      note: "Keep these on paper or in a password manager, not on your phone. Each works once. You will not see them again. Your old codes no longer work.",
      text: made.codes.join("\n"),
    },
  };
}

export async function stepOffForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("account.own");
  const off = await turnOff(theAuth(), database(), me, text(form, "password"), await headers());
  if (!off.ok) return { problem: said(off.why, PASSWORD) };
  await setCookies(off.cookies);
  revalidatePath("/settings", "layout");
  return {};
}
