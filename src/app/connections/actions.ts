"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { appUrl, masterKey } from "../../config.ts";
import {
  ALERT_ROLES,
  alertFields,
  alertFormat,
  checkAlertFormat,
  readAlert,
} from "../../connections/alerts.ts";
import { checkFormat, fieldsOf, formatFrom, readWith } from "../../connections/anything.ts";
import { guardedClient, operationsOf, siteIn } from "../../connections/client.ts";
import { type Connector, canLookUp, type Secrets } from "../../connections/contract.ts";
import {
  checkOrderFormat,
  ORDER_ROLES,
  type OrderFormat,
  orderFormatFrom,
  readOrdersWith,
} from "../../connections/orders.ts";
import { checkStatementFormat, headerOf, statementFormat } from "../../connections/statement.ts";
import { asOrder } from "../../core/arriving.ts";
import { showMoney } from "../../core/money.ts";
import { showQuantity } from "../../core/order.ts";
import { openTable } from "../../core/table.ts";
import { showWhen } from "../../core/when.ts";
import { talkIsOrder } from "../../db/chats.ts";
import {
  addConnection,
  noticeOf,
  openConnection,
  replaceAddress,
  saveFormat,
  setTrusted,
  turnOffConnection,
} from "../../db/connections.ts";
import { openFile } from "../../db/files.ts";
import { openKeys, removeKey, saveKeys } from "../../db/keys.ts";
import { forgetPlace } from "../../db/mailboxes.ts";
import { tryNow } from "../../db/out.ts";
import { database } from "../../db/pool.ts";
import { CONNECTORS } from "../../receiving/connectors.ts";
import { acceptFile } from "../../receiving/files.ts";
import { tryMailbox } from "../../receiving/mailbox.ts";
import { codeHash } from "../../receiving/receive.ts";
import { isEmail } from "../../telling/mail.ts";
import { lookNow, readWaiting, sendNow } from "../../worker/worker.ts";
import type { FormState } from "../actions.ts";
import { text, UUID } from "../form-data.ts";
import { mayChange } from "../guard.ts";
import { type FileState, stateOfFile } from "./preview.ts";

const newCode = () => randomBytes(32).toString("base64url");
const GONE = { problem: "We can't find that connection, or it is off." };
const shownOnce = (code: string) => ({
  shown: {
    note: "Paste this address into your tool. Keep it private, because anyone who has it can send messages here. You will not see it again.",
    text: `${appUrl()}/in/${code}`,
  },
});

export async function addToolForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("connection.manage");
  const label = text(form, "label").trim();
  if (!label || label.length > 80) return { problem: "Give it a name of up to 80 letters." };
  const kind = text(form, "kind");
  const given = CONNECTORS.get(kind)?.keys
    ? {
        ...{ connector: kind, label, needsFormat: CONNECTORS.get(kind)?.needsFormat ?? false },
        takesOrders: !!CONNECTORS.get(kind)?.takes,
      }
    : kind === "statement"
      ? { connector: "statement", label, needsFormat: true, needsApproval: true }
      : { connector: kind === "orders" ? kind : "anything", label, needsFormat: true };
  // No address yet: it is made on the connection's own page, where it can be shown once.
  const id = await addConnection(database(), given, `person:${me.id}`);
  redirect(`/connections/${id}`);
}

export async function addressForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("connection.manage");
  const id = text(form, "id");
  const code = newCode();
  const row = UUID.test(id) ? await openConnection(database(), id) : undefined;
  if (
    !row ||
    CONNECTORS.get(row.connector)?.mail ||
    row.takes_orders ||
    !(await replaceAddress(database(), id, codeHash(code), `person:${me.id}`))
  )
    return GONE;
  revalidatePath(`/connections/${id}`);
  return shownOnce(code);
}

/** Undefined: too large. A key file is about 2 KB. */
async function smallFile(form: FormData, name: string): Promise<string | undefined> {
  const file = form.get(name);
  if (!(file instanceof File)) return "";
  return file.size > 10_000 ? undefined : (await file.text()).trim();
}

/** Tries what was pasted, and takes out what is kept. After a problem nothing is saved. */
async function join(
  brand: Connector,
  given: Secrets,
  open: () => Promise<Secrets>,
): Promise<{ keep: Secrets } | { problem: string }> {
  const { title, joins, keys = [] } = brand;
  if (!joins) return { keep: given };
  const all = keys.every(({ name, optional }) => optional || given[name]);
  try {
    const saved = all ? {} : await open();
    const both = { ...saved, ...given };
    return await joins(guardedClient(operationsOf(brand, both)), given, saved);
  } catch (error) {
    const { code } = error as { code?: string };
    if (code === "key_not_opened")
      return { problem: "We can't open what you saved before. Fill in everything again." };
    if (code === "key")
      return {
        problem: `${title} did not accept that, so nothing was saved. Check each box again. If a code works only once, make a new one.`,
      };
    if (code === "refused")
      return {
        problem: `${title} did not let us in, so nothing was saved. Check that your plan there allows other apps to connect.`,
      };
    return {
      problem: `${title} could not be reached, so nothing was saved. Try again in a minute.`,
    };
  }
}

export async function keysForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("connection.manage");
  const id = text(form, "id");
  const row = UUID.test(id) ? await openConnection(database(), id) : undefined;
  const brand = row && CONNECTORS.get(row.connector);
  const asked = brand?.keys;
  if (!row || !asked || row.disabled_at) return GONE;
  let given: Record<string, string> = {};
  for (const { name, label, starts = "", opens, optional, choices, file } of asked) {
    const key = file
      ? await smallFile(form, `key-${name}`)
      : text(form, `key-${name}`, 2001).trim();
    if (key === undefined) return { problem: `${label}: that file is too large to be a key.` };
    if (!key && !opens && !optional && !row.keys.includes(name))
      return { problem: `${label} is missing.` };
    if (key && choices && !choices.some(({ value }) => value === key))
      return { problem: `${label} Choose one from the list.` };
    if (!file && (/\s/.test(key) || Buffer.byteLength(key) > 2000))
      return {
        problem: `${label} doesn't look right. Copy it again, with no spaces or extra text.`,
      };
    if (key && !key.startsWith(starts))
      return {
        problem: `${label} always starts with “${starts}”. This is a different key, so it was not saved.`,
      };
    if (key && name === brand.site && !siteIn(key))
      return {
        problem: `${label} must be ${brand.mail ? "a public mail server, such as imap.gmail.com" : "a public website, such as myshop.com"}. Nothing was saved.`,
      };
    if (key) given[name] = name === brand.site ? (siteIn(key) as string) : key;
  }
  if (!Object.keys(given).length) return { problem: "Nothing was changed." };
  let master: string;
  try {
    master = masterKey();
  } catch {
    return {
      problem:
        "Really Paid can't save a key safely yet. The person who set it up must add MASTER_KEY, then restart it.",
    };
  }
  if (brand.joins) {
    const joined = await join(brand, given, () => openKeys(database(), () => master, id));
    if ("problem" in joined) return joined;
    given = joined.keep;
  }
  if (brand.mail) {
    if (given.bank && !isEmail(given.bank))
      return { problem: "Your bank's address must be a full email address, with an @." };
    const code = await openKeys(database(), () => master, id)
      .catch(() => ({}))
      .then((saved) => tryMailbox({ ...saved, ...given }))
      .then(() => undefined)
      .catch((error: { code?: string }) => error.code ?? "unknown");
    if (code === "key")
      return {
        problem:
          "The mailbox did not accept that address and password, so nothing was saved. Gmail needs an app password.",
      };
    if (code)
      return {
        problem: "We could not reach that mail server, so nothing was saved. Check its name.",
      };
  }
  const lookup = asked.some(({ name, opens }) => opens && given[name]);
  if (lookup && brand.check) {
    const { check } = brand;
    // Keys work together, so one that is replaced is tried with those that are saved.
    const all = async () => ({ ...(await openKeys(database(), () => master, id)), ...given });
    const code = await all()
      .catch(() => given)
      .then((keys) =>
        canLookUp(brand, Object.keys(keys))
          ? check(guardedClient(operationsOf(brand, keys)), keys)
          : undefined,
      )
      .then(() => undefined)
      .catch((error: { code?: string }) => error.code ?? "unknown");
    // Only a clear "no" stops it. A provider that is down for a moment is asked again later.
    if (code === "key")
      return { problem: `${brand.title} did not accept that key, so nothing was saved.` };
  }
  if (!(await saveKeys(database(), master, id, given, `person:${me.id}`))) return GONE;
  if (brand.mail && (given.host || given.login)) await forgetPlace(database(), id);
  if (lookup || brand.mail) lookNow(id);
  if (brand.takes) {
    await tryNow(database(), id);
    sendNow();
  }
  revalidatePath(`/connections/${id}`);
  redirect(`/connections/${id}`);
}

export async function changeToolForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("connection.manage");
  const [id, change] = [text(form, "id"), text(form, "change")];
  if (!UUID.test(id)) return GONE;
  const actor = `person:${me.id}`;
  if (change === "turn off") await turnOffConnection(database(), id, actor);
  else if (change === "look now") lookNow(id);
  else if (change.startsWith("order ")) {
    const line = change.slice(6);
    const made = UUID.test(line) && (await talkIsOrder(database(), id, line, actor));
    if (!made) return { problem: "That message was deleted, or it is already an order." };
    redirect(`/orders/messages/${made}`);
  } else if (change === "remove lookup key") {
    const row = await openConnection(database(), id);
    for (const { name, opens } of (row && CONNECTORS.get(row.connector)?.keys) ?? [])
      if (opens) await removeKey(database(), id, name, actor);
  } else if (change === "trust" || change === "stop trusting")
    await setTrusted(database(), id, change === "trust", actor);
  revalidatePath(`/connections/${id}`);
  return {};
}

export type FieldState = {
  problem?: string;
  roles?: string[];
  /** What the sample says with these choices, and the choices themselves, ready to save. */
  preview?: { rows: [string, string][]; format: string };
};

export async function previewForm(_: FieldState, form: FormData): Promise<FieldState> {
  await mayChange("connection.manage");
  const [id, notice] = [text(form, "id"), text(form, "notice")];
  const body = UUID.test(id) && UUID.test(notice) && (await noticeOf(database(), id, notice));
  if (!body)
    return {
      problem: "That message is gone. Go back to your connections, and open this one again.",
    };
  const connector = (await openConnection(database(), id))?.connector;
  const ofOrders = connector === "orders";
  if (connector === "bank-alerts") return previewAlert(body, form);
  const fields = fieldsOf(body, ofOrders);
  const roles = fields.map((_, i) => text(form, `role${i}`));
  if (ofOrders) return previewOrder(body, roles, orderFormatFrom(fields, roles));
  const format = formatFrom(fields, roles);
  if ("problem" in format) return { roles, problem: format.problem };
  const { reports, problems } = readWith(body, format);
  const [report] = reports;
  if (!report)
    return { roles, problem: `With these choices, ${problems[0]?.why ?? "nothing is read"}.` };
  const money = (minor: bigint) => showMoney({ minor, currency: report.currency });
  const rows: [string, string | undefined][] = [
    ["Amount", money(report.amount)],
    ["Fee", report.fee === undefined ? undefined : money(report.fee)],
    ["When", showWhen(report)],
    ["From", report.payer],
    ["Into account", report.account],
    ["Payment number", report.record],
    ["Bank session number", report.references[0]?.value],
    ["Counted only when the status is", format.status?.value],
  ];
  return {
    roles,
    preview: {
      rows: rows.filter((row): row is [string, string] => Boolean(row[1])),
      format: JSON.stringify(format),
    },
  };
}

function previewAlert(body: Buffer, form: FormData): FieldState {
  const roles = alertFields(body).map((_, i) => text(form, `role${i}`));
  const format = alertFormat(body, roles);
  if ("problem" in format) return { roles, problem: format.problem };
  const { reports, problems } = readAlert(body, format);
  const [report] = reports;
  if (!report)
    return {
      roles,
      problem: problems[0]
        ? `With these choices, ${problems[0].why}.`
        : "This alert is for money that went out. Wait for one about money that came in.",
    };
  const rows: [string, string | undefined][] = [
    ["Money that came in", showMoney({ minor: report.amount, currency: report.currency })],
    ["When", showWhen(report)],
    ["Into account", report.account],
    ["From", report.payer],
    ["It says", report.words],
    [ALERT_ROLES.number, format.number && report.record],
    ["Bank session number", report.references[0]?.value],
  ];
  return {
    roles,
    preview: {
      rows: rows.filter((row): row is [string, string] => Boolean(row[1])),
      format: JSON.stringify(format),
    },
  };
}

function previewOrder(
  body: Buffer,
  roles: string[],
  format: OrderFormat | { problem: string },
): FieldState {
  if ("problem" in format) return { roles, problem: format.problem };
  const { orders, problems } = readOrdersWith(body, format, Date.now());
  const [one] = orders;
  if (!one)
    return { roles, problem: `With these choices, ${problems[0]?.why ?? "nothing is read"}.` };
  const made = asOrder(one);
  if ("problem" in made && !one.words)
    return { roles, problem: `With these choices, it can't become an order. ${made.problem}` };
  const money = (minor: bigint) => showMoney({ minor, currency: one.currency });
  const rows: [string, string | undefined][] = [
    ["Order number", one.number],
    ["Customer", one.typed.customer],
    ...("order" in made
      ? made.order.lines.map(({ what, quantity, price }, i): [string, string] => [
          `Line ${i + 1}`,
          `${showQuantity(quantity)} × ${what} at ${money(price)}`,
        ])
      : []),
    ["Total", "order" in made ? money(made.order.total) : undefined],
    ["They wrote", one.words],
    ["Note", one.typed.note],
    ["Ordered", one.placed && showWhen({ from: one.placed, to: one.placed })],
    [ORDER_ROLES.status, format.status?.value],
  ].map(([name, value]) => [name as string, value ? String(value) : undefined]);
  return {
    roles,
    preview: {
      rows: rows.filter((row): row is [string, string] => Boolean(row[1])),
      format: JSON.stringify(format),
    },
  };
}

const CHECKS: Record<string, (given: unknown) => object | undefined> = {
  orders: checkOrderFormat,
  "bank-alerts": checkAlertFormat,
  anything: checkFormat,
};

export async function saveFieldsForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("connection.manage");
  const [id, tests, shown] = [text(form, "id"), text(form, "tests"), text(form, "notice")];
  const connector = UUID.test(id) && (await openConnection(database(), id))?.connector;
  let format: object | undefined;
  try {
    const given = JSON.parse(text(form, "format", 5000));
    format = connector ? CHECKS[connector]?.(given) : undefined;
  } catch {
    format = undefined;
  }
  if (!format || !UUID.test(id))
    return { problem: "Something was missing. Check the fields again." };
  if (tests !== "yes" && tests !== "no")
    return { problem: "Say whether the messages so far were real." };
  if (!UUID.test(shown) || !(await noticeOf(database(), id, shown)))
    return {
      problem: "That message is gone. Go back to your connections, and open this one again.",
    };
  await saveFormat(database(), id, format, tests === "yes" ? shown : undefined, `person:${me.id}`);
  readWaiting();
  revalidatePath(`/connections/${id}`);
  redirect(`/connections/${id}`);
}

const wordsIn = (form: FormData, name: string) =>
  text(form, name, 3000)
    .split(/[\n,]/)
    .map((word) => word.trim())
    .filter(Boolean)
    .slice(0, 50);

export async function previewFileForm(_: FileState, form: FormData): Promise<FileState> {
  await mayChange("statement.import");
  const [id, notice] = [text(form, "id"), text(form, "notice")];
  const file = UUID.test(id) && UUID.test(notice) && (await openFile(database(), id, notice));
  if (!file) return { problem: "That file was not found. Go back and send it again." };
  const table = openTable(file.body);
  if ("problem" in table) return { problem: table.problem };
  const header = table.rows[headerOf(table.rows) ?? -1];
  if (!header) return { problem: "We could not find the column names." };
  const roles = header.map((_, i) => text(form, `role${i}`));
  const format = statementFormat(header, roles, {
    dates: text(form, "dates") === "month first" ? "month first" : "day first",
    lumps: wordsIn(form, "lumps"),
    skip: wordsIn(form, "skip"),
  });
  if ("problem" in format) return { roles, problem: format.problem };
  return { roles, ...(await stateOfFile(id, file.body, format)) };
}

export async function acceptFileForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("statement.import");
  const [id, notice] = [text(form, "id"), text(form, "notice")];
  let format: ReturnType<typeof checkStatementFormat>;
  try {
    format = checkStatementFormat(JSON.parse(text(form, "format", 20_000)));
  } catch {
    format = undefined;
  }
  if (!format || !UUID.test(id) || !UUID.test(notice))
    return { problem: "Something was missing. Check the columns again." };
  const sure = form.get("sure") === "yes";
  const answer = await acceptFile(database(), id, notice, format, sure, `person:${me.id}`);
  if (answer === "not sure")
    return { problem: "Read the warnings, then tick the box if you are sure." };
  if (answer === "gone") return GONE;
  if (answer === "nothing") return { problem: "This file has no money coming in." };
  readWaiting();
  revalidatePath(`/connections/${id}`);
  redirect(`/connections/${id}`);
}
