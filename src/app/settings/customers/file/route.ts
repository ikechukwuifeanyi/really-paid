import { copyOfCustomer } from "../../../../db/customers.ts";
import { record } from "../../../../db/people.ts";
import { database } from "../../../../db/pool.ts";
import { mayChange } from "../../../guard.ts";
import { chosen } from "../chosen.ts";
import { copyFile } from "./copy.ts";

/** Asked for with a form and not an address, so that no name ends up in the browser's history. */
export async function POST(request: Request) {
  const me = await mayChange("customer.data");
  const { picks, sought } = chosen(await request.formData());
  if (!picks.length) return new Response("Tick something first.", { status: 400 });
  const kept = await copyOfCustomer(database(), picks, sought);
  if (kept === "large")
    return new Response("That is too much for one file. Tick fewer, and make more than one file.", {
      status: 413,
    });
  await record(database(), `person:${me.id}`, "customer.copied");
  const { body, type, name } = copyFile(kept);
  return new Response(new Uint8Array(body), {
    headers: {
      ...{ "content-type": type, "content-disposition": `attachment; filename="${name}"` },
      ...{ "cache-control": "no-store", "x-content-type-options": "nosniff" },
    },
  });
}
