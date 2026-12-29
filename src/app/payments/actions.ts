"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Said, sayOf } from "../../db/attention.ts";
import { findReports } from "../../db/ledger.ts";
import { type Answer, answer, bringBack, setAside, undoJoin } from "../../db/payments.ts";
import { database } from "../../db/pool.ts";
import type { FormState } from "../actions.ts";
import { text, UUID } from "../form-data.ts";
import { mayChange } from "../guard.ts";

const CHANGED = {
  problem: "This just changed, so nothing was done. The page now shows the latest. Check it again.",
};

async function say(form: FormData, given: Answer, actor: string): Promise<FormState> {
  const report = text(form, "report");
  if (!UUID.test(report) || !(await answer(database(), report, given, actor))) return CHANGED;
  revalidatePath("/", "layout");
  const [now] = await findReports(database(), [report]);
  redirect(now?.payment ? `/payments/${now.payment}` : "/");
}

export async function sameMoneyForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("payment.answer");
  const payment = text(form, "payment");
  return UUID.test(payment) ? say(form, { same: payment }, `person:${me.id}`) : CHANGED;
}

export async function otherMoneyForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("payment.answer");
  return say(form, "other money", `person:${me.id}`);
}

async function change(form: FormData, work: typeof setAside, actor: string): Promise<FormState> {
  const report = text(form, "report");
  if (!UUID.test(report) || !(await work(database(), report, actor))) return CHANGED;
  revalidatePath("/", "layout");
  redirect(`/reports/${report}`);
}

async function word(form: FormData, said: Said, actor: string): Promise<FormState> {
  const payment = text(form, "id");
  if (!UUID.test(payment) || !(await sayOf(database(), payment, said, actor))) return CHANGED;
  revalidatePath("/", "layout");
  return {};
}

export async function forOrderForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("payment.match");
  const said = text(form, "change") === "no order" ? "payment.no_order" : "payment.for_order";
  return word(form, said, `person:${me.id}`);
}

export async function notLumpForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("payment.answer");
  return word(form, "payment.not_a_lump", `person:${me.id}`);
}

export async function stayedForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("payment.answer");
  return word(form, "payment.stayed", `person:${me.id}`);
}

export async function undoForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("payment.undo");
  return change(form, undoJoin, `person:${me.id}`);
}

export async function setAsideForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("payment.set_aside");
  return change(form, setAside, `person:${me.id}`);
}

export async function bringBackForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("payment.set_aside");
  return change(form, bringBack, `person:${me.id}`);
}
