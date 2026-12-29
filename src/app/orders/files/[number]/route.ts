import { isDemo } from "../../../../db/people.ts";
import { database } from "../../../../db/pool.ts";
import { openFile } from "../../../../db/sent.ts";
import { mayView } from "../../../guard.ts";
import { sheetOf } from "../sheet.ts";

/** The same file every time, so a download that was cut off can simply be asked for again. */
export async function GET(_: Request, { params }: { params: Promise<{ number: string }> }) {
  await mayView("order.send");
  const { number } = await params;
  const lines = /^\d{1,9}$/.test(number) ? await openFile(database(), Number(number)) : [];
  if (!lines.length) return new Response("That file was not found.", { status: 404 });
  const demo = (await isDemo(database())) ? "demo-" : "";
  return new Response(new Uint8Array(sheetOf(lines)), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${demo}orders-${number}.xlsx"`,
      "cache-control": "no-store",
    },
  });
}
