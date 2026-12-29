import pg from "pg";
import { type Order, readOrder } from "../src/core/order.ts";
import type { Seen } from "../src/db/approvals.ts";
import { approveOrder } from "../src/db/approvals.ts";
import { addImport, keepFile, type NewImport, undoImport } from "../src/db/lists.ts";
import { keepMessage } from "../src/db/messages.ts";
import { addOrder, cancelOrder, changeOrder } from "../src/db/orders.ts";
import { openPool } from "../src/db/pool.ts";
import { makeFile } from "../src/db/sent.ts";
import { ME } from "./shop.ts";

type Pool = ReturnType<typeof openPool>;
const typed = (price: string): Order => {
  const read = readOrder({
    customer: "Ada",
    note: "",
    lines: [{ what: "Rice", quantity: "2", price }],
  });
  if ("problem" in read) throw new Error(read.problem);
  return read.order;
};

/** Everything that import, approve and write save, as a person's one press does it. */
export const PRESSES = {
  "keep a list file": (pool: Pool, g: { body: string }) =>
    keepFile(pool, "products", Buffer.from(g.body), ME),
  "use a list": (pool: Pool, g: { file: string; seen?: string }) => {
    const lines = ["Rice", "Beans", "Garri"].map((name) => ({ name, amount: 100n }));
    const given: NewImport = { kind: "products", file: g.file, columns: [], lines, seen: g.seen };
    return addImport(pool, given, ME);
  },
  "undo a list": (pool: Pool, g: { list: string }) => undoImport(pool, "products", g.list, ME),
  "keep a message": (pool: Pool, g: { id: string }) => keepMessage(pool, g.id, "2 rice", ME),
  "make an order of it": (pool: Pool, g: { id: string; message: string }) =>
    addOrder(pool, g.id, typed("100"), ME, g.message),
  "change an order": (pool: Pool, g: { id: string }) =>
    changeOrder(pool, g.id, 1, typed("200"), ME),
  "cancel an order": (pool: Pool, g: { id: string }) => cancelOrder(pool, g.id, 1, true, ME),
  "approve an order": (pool: Pool, g: { id: string; seen: Seen }) =>
    approveOrder(pool, g.id, g.seen, ME),
  "put orders in a file": (pool: Pool, g: { id: string }) => makeFile(pool, g.id, ME),
};
export type Press = keyof typeof PRESSES;

// Run by crash.test.ts as its own program. It dies before step `at`, or once everything is saved but
// before anyone was told. What it says is the step that it was about to take.
const [, program, url = "", press = "", given = "", at = ""] = process.argv;
if (program === import.meta.filename) {
  const die = (step: string) => {
    process.stdout.write(step, () => process.kill(process.pid, "SIGKILL"));
    return new Promise<never>(() => {});
  };
  let step = 0;
  const query = pg.Client.prototype.query as (...given: unknown[]) => unknown;
  pg.Client.prototype.query = function (this: pg.Client, ...all: unknown[]) {
    if (++step !== Number(at)) return query.apply(this, all);
    return die(String(all[0]).trim().split(/\s+/).slice(0, 3).join(" "));
  } as typeof pg.Client.prototype.query;
  await (PRESSES[press as Press] as (pool: Pool, given: unknown) => Promise<unknown>)(
    openPool(url),
    JSON.parse(given),
  );
  await die("saved");
}
