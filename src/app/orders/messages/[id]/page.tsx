import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { draftFrom, hideNumbers } from "../../../../core/reading.ts";
import { customerIn, readByRules } from "../../../../core/rules.ts";
import { showWhen } from "../../../../core/when.ts";
import { allLists } from "../../../../db/lists.ts";
import { openMessage } from "../../../../db/messages.ts";
import { database } from "../../../../db/pool.ts";
import { aiInUse, readingOf } from "../../../../db/readings.ts";
import { cantSee, modelOf } from "../../../../reader/ask.ts";
import { UUID } from "../../../form-data.ts";
import { PersonButton as SayButton } from "../../../forms.tsx";
import { mayView } from "../../../guard.ts";
import { Shell } from "../../../shell.tsx";
import { Head } from "../../../ui/parts.tsx";
import { addOrderForm, messageForm } from "../../actions.ts";
import { Beside } from "../../message.tsx";
import { offered } from "../../offered.ts";
import { OrderForm } from "../../order-form.tsx";
import { Reading } from "../../reading.tsx";

export const metadata = { title: "Message · Really Paid" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const me = await mayView("order.change");
  const { id } = await params;
  const message = UUID.test(id) ? await openMessage(database(), id) : undefined;
  if (!message) notFound();
  const { order, aside, before } = message;
  const [ai, reading, lists] = await Promise.all([
    aiInUse(database()),
    readingOf(database(), id),
    allLists(database()),
  ]);
  // Worked out again each time, so a new price list counts at once. Without AI, by our own rules.
  // What an AI saw in a picture takes the place of the words, but never of the picture beside it.
  const seen = reading?.answer?.text;
  const written = seen ?? message.body;
  const words = hideNumbers(written);
  const { products = [], customers = [] } = lists;
  const draft = draftFrom(words, reading?.answer ?? readByRules(words, products), products);
  const customer = customerIn(`${written}\n${message.sender ?? ""}`, customers);
  const model = modelOf(ai?.model);
  return (
    <Shell person={me} at="/orders">
      <Head
        back={{ href: "/orders", to: "All orders" }}
        title={order ? "This message is an order" : "Make an order from this message"}
      />
      {before && !order && (
        <p className="notice">
          <span>
            The same {message.file ? "file" : "words"} came before,{" "}
            {showWhen({ from: before.at.getTime(), to: before.at.getTime() })}.{" "}
            <Link
              href={before.order ? `/orders/${before.order.id}` : `/orders/messages/${before.id}`}
            >
              {before.order ? `See order ${before.order.number}` : "See that message"}
            </Link>
          </span>
        </p>
      )}
      <Beside message={message}>
        {order ? (
          <Link className="button" href={`/orders/${order.id}`}>
            Open order {order.number}
          </Link>
        ) : aside ? (
          <>
            <p>Someone said this is not an order. We kept the message.</p>
            <SayButton
              act={messageForm}
              id={id}
              change="order"
              ask={{
                title: "Is it an order after all?",
                about: "It goes back to the messages that may be orders.",
                sure: "Yes, it is",
              }}
            >
              It is an order after all
            </SayButton>
          </>
        ) : (
          <>
            <Reading
              id={id}
              whose={ai?.company}
              reading={reading?.answer ? reading : undefined}
              draft={draft}
              customer={customer}
              priced={products.length > 0}
              file={message.file}
              cant={message.file?.bare && model ? cantSee(model, message.file.kind) : undefined}
            />
            <OrderForm
              key={reading?.id ?? "typed"}
              start={{
                customer: customer?.name ?? message.sender ?? "",
                note: "",
                lines: draft.lines,
              }}
              act={addOrderForm}
              id={randomUUID()}
              message={id}
              offer={await offered()}
              button="Save this order"
              said="Order saved"
            />
            <SayButton
              act={messageForm}
              id={id}
              change="not an order"
              look="bare"
              said="We kept it, and it is not waiting any more"
              ask={{
                title: "Not an order?",
                about: "It leaves your list. We keep it, and you can bring it back.",
                sure: "It is not an order",
              }}
            >
              This is not an order
            </SayButton>
          </>
        )}
      </Beside>
    </Shell>
  );
}
