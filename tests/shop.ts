import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { Report } from "../src/connections/contract.ts";
import { readOrder } from "../src/core/order.ts";
import { freeOf, matchPayment } from "../src/db/matches.ts";
import { addOrder } from "../src/db/orders.ts";
import { receive, sweep } from "../src/receiving/receive.ts";
import { connect, desk, message, NOON, report, sign, write } from "./fake.ts";

export const ME = "person:00000000-0000-7000-8000-000000000001";
let days = 0;

/** A made-up shop: payments that arrive, orders, and matches between them. */
export function shop(pool: Pool) {
  /** One payment, days away from any other, so that nothing here is about the same money. */
  async function pay(naira: number, given: Partial<Report> = {}, kind = "fake-signed") {
    const source = await connect(pool, kind);
    const from = NOON - ++days * 10 * 86_400_000;
    const made = report({ amount: BigInt(naira) * 100n, from, to: from, ...given });
    const tell = async (...reports: Report[]) => {
      const body = write(...reports);
      await receive(desk(pool), source.code, message(body, { "x-signature": sign(body) }));
      await sweep(desk(pool));
    };
    await tell(made);
    const { rows } = await pool.query(
      `SELECT pe.payment_id, e.id FROM evidence e JOIN payment_evidence pe ON pe.evidence_id = e.id
       WHERE e.record_id = $1`,
      [made.record],
    );
    return {
      id: rows[0].payment_id as string,
      report: rows[0].id as string,
      sendBack: (n: number, part: string) =>
        tell({ ...made, kind: "reversal", amount: BigInt(n) * 100n, part }),
      /** The provider's own record of it. */
      confirm: async () => {
        await pool.query(
          "INSERT INTO notice (connection_id, body, trust) VALUES ($1, $2, 'confirmed')",
          [source.id, Buffer.from(write(made))],
        );
        await sweep(desk(pool));
      },
    };
  }
  async function order(customer: string, naira: number) {
    const id = randomUUID();
    const lines = [{ what: "Rice", quantity: "1", price: String(naira) }];
    const read = readOrder({ customer, note: "", lines });
    if ("problem" in read) throw new Error(read.problem);
    await addOrder(pool, id, read.order, ME);
    return id;
  }
  const match = async (orderId: string, payment: string, naira?: number) =>
    matchPayment(
      pool,
      {
        order: { id: orderId },
        payment,
        amount: naira === undefined ? undefined : BigInt(naira) * 100n,
        seenFree: await freeOf(pool, payment),
      },
      ME,
    );
  return { pay, order, match };
}
