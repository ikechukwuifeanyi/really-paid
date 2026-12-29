import { ReceiptText } from "lucide-react";
import Link from "next/link";
import type { Trust } from "../core/joining.ts";
import type { Money } from "../db/week.ts";
import { money, SHAPE } from "./payments/parts.tsx";
import { Coin } from "./ui/coin.tsx";

const naira = (minor: bigint) => money(minor, "NGN");
const DAY = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "Africa/Lagos" });
const TALL = 56;

/** The number to trust, first: money with proof. What is only said stands beside it, never in it. */
export function WeekSoFar({ sums, now = Date.now() }: { sums: Money; now?: number }) {
  const { confirmed, reported, claimed, days, owed, orders } = sums;
  if (!(confirmed + reported + claimed + owed)) return null;
  // What is not sure stands under the number, never in it, and only when there is some.
  const rest: [sure: Trust, minor: bigint, words: string][] = [
    ["reported", reported, "reported, not confirmed yet"],
    ["claimed", claimed, "not proven"],
  ];
  const most = [...days, 1n].sort((a, b) => (a < b ? 1 : -1))[0] as bigint;
  return (
    <section aria-labelledby="week" className="week">
      <div className="sum">
        <h2 id="week">Really paid, last 7 days</h2>
        <p className="amount">{naira(confirmed)}</p>
        <ul>
          {rest.map(
            ([sure, minor, words]) =>
              minor > 0n && (
                <li key={sure}>
                  <Coin fill={SHAPE[sure]} tone={sure} />
                  <Link href={`/payments?sure=${sure}`}>
                    {naira(minor)} {words}
                  </Link>
                </li>
              ),
          )}
          <li>
            <ReceiptText size={20} aria-hidden="true" />
            <Link href="/orders?show=owed">
              {orders === 0
                ? "No order is waiting for money"
                : `${naira(owed)} still to come from ${orders === 1 ? "1 order" : `${orders} orders`}`}
            </Link>
          </li>
        </ul>
      </div>
      <svg
        viewBox={`0 0 210 ${TALL + 18}`}
        className="days"
        role="img"
        aria-label="Confirmed each day"
      >
        {days.map((minor, i) => {
          const at = now - (6 - i) * 86_400_000;
          const tall = minor > 0n ? Math.max(3, Number((minor * BigInt(TALL)) / most)) : 1;
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: always these seven days
            <g key={i}>
              <title>{`${DAY.format(at)}: ${naira(minor)}`}</title>
              <rect
                {...{
                  x: i * 30 + 4,
                  y: TALL - tall,
                  width: 22,
                  height: tall,
                  rx: Math.min(4, tall / 2),
                }}
                className={i === 6 ? "today" : undefined}
              />
              <text x={i * 30 + 15} y={TALL + 15}>
                {i === 6 ? "Today" : DAY.format(at)}
              </text>
            </g>
          );
        })}
      </svg>
    </section>
  );
}
