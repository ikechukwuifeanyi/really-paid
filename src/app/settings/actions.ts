"use server";

import { revalidatePath } from "next/cache";
import { KEEPS } from "../../core/care.ts";
import { askBackup, planBackups, turn } from "../../db/care.ts";
import { database } from "../../db/pool.ts";
import { checkRelease } from "../../receiving/release.ts";
import type { FormState } from "../actions.ts";
import { text } from "../form-data.ts";
import { mayChange } from "../guard.ts";

const done = (): FormState => {
  revalidatePath("/", "layout");
  return {};
};

export async function matchingForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("matching.manage");
  await turn(database(), "matching", text(form, "on") === "yes", `person:${me.id}`);
  return done();
}

export async function updatesForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("care.manage");
  await turn(database(), "updates", text(form, "on") === "yes", `person:${me.id}`);
  return done();
}

export async function lookForUpdateForm(_: FormState, _form: FormData): Promise<FormState> {
  await mayChange("care.manage");
  await checkRelease(database());
  return done();
}

export async function planBackupsForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("care.manage");
  const keep = Number(text(form, "keep"));
  if (!KEEPS.includes(keep)) return { problem: "Choose how many to keep." };
  const plan = { everyNight: form.get("night") === "yes", keep };
  await planBackups(database(), plan, `person:${me.id}`);
  return done();
}

export async function backUpNowForm(_: FormState, _form: FormData): Promise<FormState> {
  const me = await mayChange("care.manage");
  if (!(await askBackup(database(), `person:${me.id}`)))
    return { problem: "A backup is already being made." };
  return done();
}
