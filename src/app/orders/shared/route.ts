import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { LARGEST_ORDER_FILE } from "../../../core/files.ts";
import { keepMessage } from "../../../db/messages.ts";
import { database } from "../../../db/pool.ts";
import { readBody } from "../../../receiving/receive.ts";
import { text } from "../../form-data.ts";
import { mayView } from "../../guard.ts";
import { keepSent } from "../keep-sent.ts";
import { wordsOf } from "../words-of.ts";

const go = (to: string) => new Response(null, { status: 303, headers: { location: to } });

/** A message, a PDF or a photo shared from another app on the phone. It waits, as a pasted one does, until a person makes an order of it. */
export async function POST(request: Request) {
  const me = await mayView("order.change");
  // The phone's own share menu is no website, and the browser says so. A form on another site can't.
  if (request.headers.get("sec-fetch-site") !== "none") return go("/not-allowed");
  const body = await readBody(request, 60_000, LARGEST_ORDER_FILE + 100_000);
  if (body === "too large") return go("/orders/file?no=large");
  if (!body?.length) return go("/orders/paste");
  const form = await new Response(new Uint8Array(body), {
    headers: { "content-type": request.headers.get("content-type") ?? "" },
  })
    .formData()
    .catch(() => new FormData());
  const file = form.get("file");
  if (file instanceof File && file.size) {
    const kept = await keepSent(Buffer.from(await file.arrayBuffer()), `person:${me.id}`);
    if ("problem" in kept) return go("/orders/file?no=file");
    revalidatePath("/", "layout");
    return go(`/orders/messages/${kept.id}`);
  }
  const [shared, link] = [text(form, "text", 25_000), text(form, "url")];
  const given = wordsOf(shared.includes(link) ? shared : `${shared}\n${link}`);
  if ("problem" in given) return go("/orders/paste");
  const id = randomUUID();
  await keepMessage(database(), id, given.words, `person:${me.id}`);
  revalidatePath("/", "layout");
  return go(`/orders/messages/${id}`);
}
