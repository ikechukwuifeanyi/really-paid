import { randomUUID } from "node:crypto";
import { Form } from "../../forms.tsx";
import { mayView } from "../../guard.ts";
import { Shell } from "../../shell.tsx";
import { Head } from "../../ui/parts.tsx";
import { pasteForm } from "../actions.ts";
import { PasteBox } from "../paste-box.tsx";

export const metadata = { title: "Paste a message · Really Paid" };

export default async function Page() {
  const me = await mayView("order.change");
  return (
    <Shell person={me} at="/orders">
      <Head
        back={{ href: "/orders", to: "All orders" }}
        title="Paste a message"
        about="Paste what the customer wrote. Next, you make an order from it."
      />
      <Form act={pasteForm} button="Save this message" busy="Saving…">
        <input type="hidden" name="id" value={randomUUID()} />
        <PasteBox />
      </Form>
    </Shell>
  );
}
