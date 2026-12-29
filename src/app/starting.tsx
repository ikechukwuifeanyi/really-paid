import Link from "next/link";
import { EXTRA_STEPS, FIRST_STEPS, type Step, type starting } from "../core/starting.ts";

type Words = { title: string; how: string; href: string; go: string };
const WORDS: Record<Step, Words> = {
  connected: {
    title: "Connect where your money comes in",
    how: "Add your bank account and send its statement, or add your POS or payment company.",
    href: "/connections",
    go: "Add your first one",
  },
  paid: {
    title: "See your first payment",
    how: "Send a bank statement, or finish the setup and wait for your next payment.",
    href: "/connections",
    go: "Open connections",
  },
  ordered: {
    title: "Add your first order",
    how: "Pick an order that a customer has already paid for, so you can match the two.",
    href: "/orders/new",
    go: "Add an order",
  },
  matched: {
    title: "Match the payment to the order",
    how: "Open the order. We suggest the payment that fits.",
    href: "/orders",
    go: "Open orders",
  },
  priced: {
    title: "Send your price list",
    how: "We check each order against your prices.",
    href: "/lists/products",
    go: "Send your price list",
  },
  invited: {
    title: "Invite your staff",
    how: "Each person gets their own sign-in. You choose what they can do.",
    href: "/settings/people",
    go: "Invite someone",
  },
};

/** What a new owner should do next. It goes away by itself, once one order has met its payment. */
export function Starting({
  at: { next, done, extras },
  onlyHere,
}: {
  at: NonNullable<ReturnType<typeof starting>>;
  onlyHere: boolean;
}) {
  return (
    <section aria-labelledby="starting" className="starting">
      <div className="lead">
        <h2 id="starting">
          Getting started: {done.length} of {FIRST_STEPS.length} done
        </h2>
      </div>
      <ol>
        {FIRST_STEPS.map((step) => {
          const { title, how, href, go } = WORDS[step];
          const isDone = done.includes(step);
          return (
            <li key={step} aria-current={step === next ? "step" : undefined}>
              <h3>{title}</h3>
              {isDone && <p className="done">Done</p>}
              {step === next && (
                <div>
                  <p>{how}</p>
                  {step === "connected" && onlyHere && (
                    <p className="soft">
                      Really Paid opens only on this computer for now, so a payment company can't
                      send it messages. You can still use a bank statement.
                    </p>
                  )}
                  <Link className="button" href={href}>
                    {go}
                  </Link>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {extras.length > 0 && (
        <div className="extras">
          <h3>When you have time</h3>
          <ul>
            {EXTRA_STEPS.filter((step) => extras.includes(step)).map((step) => (
              <li key={step}>
                <Link href={WORDS[step].href}>{WORDS[step].go}</Link>
                <small>{WORDS[step].how}</small>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
