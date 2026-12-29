import { notFound, redirect } from "next/navigation";
import { showMoney } from "../../../../core/money.ts";
import { showQuantity } from "../../../../core/order.ts";
import { messageOf } from "../../../../db/messages.ts";
import { openOrder } from "../../../../db/orders.ts";
import { database } from "../../../../db/pool.ts";
import { UUID } from "../../../form-data.ts";
import { mayView } from "../../../guard.ts";
import { Shell } from "../../../shell.tsx";
import { Head } from "../../../ui/parts.tsx";
import { changeOrderForm } from "../../actions.ts";
import { Beside } from "../../message.tsx";
import { offered } from "../../offered.ts";
import { OrderForm } from "../../order-form.tsx";

export const metadata = { title: "Change an order · Really Paid" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const me = await mayView("order.change");
  const { id } = await params;
  const order = UUID.test(id) ? await openOrder(database(), id) : undefined;
  if (!order) notFound();
  if (order.now.cancelled) redirect(`/orders/${id}`);
  const { now } = order;
  const message = await messageOf(database(), id);
  const start = {
    customer: now.customer,
    note: now.note ?? "",
    lines: now.lines.map(({ what, quantity, price }) => ({
      what,
      quantity: showQuantity(quantity),
      // Without the ₦, so it is quick to type over.
      price: showMoney({ minor: price, currency: now.currency }).replace("₦", ""),
    })),
  };
  return (
    <Shell person={me} at="/orders">
      <Head
        back={{ href: `/orders/${id}`, to: "Back without saving" }}
        title={`Change order ${order.number}`}
        about="The old version stays in the history."
      />
      <Beside message={message}>
        <OrderForm
          act={changeOrderForm}
          id={id}
          seen={now.version}
          start={start}
          offer={await offered()}
          button="Save the change"
          said="Change saved"
        />
      </Beside>
    </Shell>
  );
}
