import { orderFile } from "../../../../../db/messages.ts";
import { database } from "../../../../../db/pool.ts";
import { UUID } from "../../../../form-data.ts";
import { mayView } from "../../../../guard.ts";

/** The file itself, to look at. It was checked when it came, and is only ever shown as what it was then. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  await mayView("order.view");
  const { id } = await params;
  const file = UUID.test(id) ? await orderFile(database(), id) : undefined;
  if (!file) return new Response("Not found", { status: 404 });
  const name = `order.${file.kind.split("/")[1]}`;
  return new Response(new Uint8Array(file.body), {
    headers: {
      ...{ "content-type": file.kind, "content-disposition": `inline; filename="${name}"` },
      ...{ "cache-control": "no-store", "x-content-type-options": "nosniff" },
    },
  });
}
