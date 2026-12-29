import { revalidatePath } from "next/cache";
import { LARGEST_ORDER_FILE } from "../../../core/files.ts";
import { readBody } from "../../../receiving/receive.ts";
import { mayChange } from "../../guard.ts";
import { keepSent } from "../keep-sent.ts";

const no = (status: number, problem: string) => Response.json({ problem }, { status });

/** Keeps a PDF or a photo that a customer sent. It waits, as any message does, until a person makes an order of it. */
export async function POST(request: Request) {
  const me = await mayChange("order.change");
  const body = await readBody(request, 60_000, LARGEST_ORDER_FILE);
  if (body === "too large") return no(413, "The file is larger than 7 MB. Send only the order.");
  if (!body?.length) return no(400, "The file is empty, or part of it is missing. Try again.");
  const kept = await keepSent(body, `person:${me.id}`);
  if ("problem" in kept) return no(422, kept.problem);
  revalidatePath("/", "layout");
  return Response.json({ saved: kept.id });
}
