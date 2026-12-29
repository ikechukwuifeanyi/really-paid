import { randomUUID } from "node:crypto";
import { mayView } from "../../guard.ts";
import { Shell } from "../../shell.tsx";
import { Head } from "../../ui/parts.tsx";
import { addOrderForm } from "../actions.ts";
import { offered } from "../offered.ts";
import { OrderForm } from "../order-form.tsx";

export const metadata = { title: "New order · Really Paid" };

export default async function Page() {
  const me = await mayView("order.change");
  return (
    <Shell person={me} at="/orders">
      <Head back={{ href: "/orders", to: "All orders" }} title="New order" />
      <OrderForm
        act={addOrderForm}
        id={randomUUID()}
        offer={await offered()}
        button="Save this order"
        said="Order saved"
      />
    </Shell>
  );
}
