import type { ReactNode } from "react";
import { Mark } from "./brand.tsx";
import { Coin } from "./coin.tsx";
import { Way } from "./way.tsx";

/** Where someone is in setting up. The last step is the guide on the first screen. */
export const Along = ({ at }: { at: 1 | 2 }) => (
  <Way
    label="Setting up"
    steps={[
      ["You", at > 1],
      ["Your app", false],
      ["Your money", false],
    ]}
  />
);

/** What the product does, as the slip it would print. The words beside it say the same. */
const Slip = () => (
  <div className="slip" aria-hidden="true">
    <p>One payment, seen in three places</p>
    {["Your POS", "Bank alert", "Statement"].map((from) => (
      <p key={from} className="line">
        <span>{from}</span>
        <span>₦50,000.00</span>
      </p>
    ))}
    <p className="line total">
      <span>
        <Coin fill="full" tone="confirmed" />
        Counted once
      </span>
      <strong>₦50,000.00</strong>
    </p>
  </div>
);

/** Around a screen for someone who has not signed in. */
export const Door = ({ children }: { children: ReactNode }) => (
  <div className="door">
    <div className="pitch">
      <span className="logo">
        <Mark />
        Really Paid
      </span>
      <div>
        <p className="big">See which orders are really paid.</p>
        <p>It checks your bank and payment tools against each order.</p>
      </div>
      <Slip />
    </div>
    <main id="main">{children}</main>
  </div>
);
