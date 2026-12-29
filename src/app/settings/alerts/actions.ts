"use server";

import { revalidatePath } from "next/cache";
import { may } from "../../../auth/permissions.ts";
import { appUrl, masterKey } from "../../../config.ts";
import { siteIn } from "../../../connections/client.ts";
import { addWay, endWay } from "../../../db/alerts.ts";
import { database } from "../../../db/pool.ts";
import { isEmail, sendMail } from "../../../telling/mail.ts";
import { phoneIn } from "../../../telling/push.ts";
import { SLACK } from "../../../telling/tell.ts";
import { alertNow } from "../../../worker/worker.ts";
import type { FormState } from "../../actions.ts";
import { text, UUID } from "../../form-data.ts";
import { mayChange } from "../../guard.ts";

const NO_MASTER =
  "Really Paid can't save this safely yet. The person who set it up must add MASTER_KEY, then restart it.";
const canKeep = () => {
  try {
    return !!masterKey();
  } catch {
    return false;
  }
};
const done = (): FormState => {
  alertNow();
  revalidatePath("/settings/alerts");
  return {};
};
const everything = (form: FormData) => form.get("everything") === "yes";

export async function phoneForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("alerts.own");
  if (!canKeep()) return { problem: NO_MASTER };
  const phone = phoneIn(text(form, "phone", 4000));
  if (!phone) return { problem: "This browser's alerts can't be used here. Try another browser." };
  const { endpoint, key: p256dh, auth } = phone;
  const given = {
    kind: "phone" as const,
    label: text(form, "label", 60).trim() || "A browser",
    everything: everything(form),
    address: JSON.stringify({ endpoint, keys: { p256dh, auth } }),
    place: endpoint,
    person: me.id,
  };
  await addWay(database(), masterKey, given, `person:${me.id}`);
  return done();
}

export async function slackForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("alerts.manage");
  if (!canKeep()) return { problem: NO_MASTER };
  const address = text(form, "address", 500).trim();
  if (!SLACK.test(address))
    return { problem: "Paste the whole webhook. It starts with https://hooks.slack.com/services/" };
  const label = text(form, "label", 80).trim() || "Slack";
  const given = { kind: "slack" as const, label, everything: everything(form), address };
  await addWay(database(), masterKey, { ...given, place: address }, `person:${me.id}`);
  return done();
}

export async function emailForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("alerts.manage");
  if (!canKeep()) return { problem: NO_MASTER };
  const [to, login] = [text(form, "to", 254).trim(), text(form, "login", 254).trim()];
  const [host, password] = [siteIn(text(form, "host", 253)), text(form, "password", 500).trim()];
  if (!isEmail(to)) return { problem: "Check the address that gets the alerts." };
  if (!isEmail(login)) return { problem: "Check the address of the mail account." };
  if (!host) return { problem: "Check the mail server. It looks like smtp.example.com." };
  if (!password) return { problem: "Type the password for the mail account." };
  const mailbox = { host, login, password, to };
  // The first alert is this one. Only what surely works is saved.
  const said = await sendMail(
    mailbox,
    "Really Paid: alerts work",
    `Alerts work. We will tell you here when something needs you.\n\n${appUrl()}\n`,
  );
  if (said === "key") return { problem: "The mail server refused that address and password." };
  if (said === "refused")
    return { problem: "The mail server refused to send from that address, or to it." };
  if (said === "down")
    return { problem: "We could not connect safely to the mail server. Check its name." };
  const given = { kind: "email" as const, label: to, everything: everything(form) };
  const address = JSON.stringify(mailbox);
  await addWay(
    database(),
    masterKey,
    { ...given, address, place: to, greeted: true },
    `person:${me.id}`,
  );
  return done();
}

export async function endWayForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("alerts.own");
  const id = text(form, "id");
  const only = may(me.role, "alerts.manage") ? undefined : me.id;
  if (UUID.test(id)) await endWay(database(), id, `person:${me.id}`, only);
  return done();
}
