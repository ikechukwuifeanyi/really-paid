import { mayView } from "../../guard.ts";
import { Shell } from "../../shell.tsx";
import { Head } from "../../ui/parts.tsx";
import { Upload } from "../../upload.tsx";

export const metadata = { title: "PDF or photo · Really Paid" };

/** What to say when a file shared from a phone was not kept. */
const NOT_KEPT: Record<string, string> = {
  large: "That file is larger than 7 MB, so it was not saved.",
  file: "We could not open that file as a PDF or a photo, so it was not saved.",
};

export default async function Page({ searchParams }: { searchParams: Promise<{ no?: string }> }) {
  const me = await mayView("order.change");
  const { no } = await searchParams;
  return (
    <Shell person={me} at="/orders">
      <Head
        back={{ href: "/orders", to: "All orders" }}
        title="Send a PDF or a photo"
        about="You will see it beside the order while you type."
      />
      {typeof no === "string" && NOT_KEPT[no] && (
        <p className="notice">
          <span>{NOT_KEPT[no]} Choose it here to see why, or send another.</span>
        </p>
      )}
      <section className="card">
        <Upload
          of="order"
          to="/orders/messages"
          label="What the customer sent"
          hint="A PDF of up to 10 pages, or a photo. Up to 7 MB. It stays with you unless you send it to the AI."
        />
      </section>
    </Shell>
  );
}
