import Link from "next/link";
import type { ReactNode } from "react";
import type { Trust } from "../../core/joining.ts";
import { showMoney } from "../../core/money.ts";
import { showClock, showWhen } from "../../core/when.ts";
import type { PaymentLine, Report } from "../../db/ledger.ts";
import type { Act } from "../forms.tsx";
import { type Ask, Form } from "../forms.tsx";
import { Coin, type Fill } from "../ui/coin.tsx";
import { Going } from "../ui/going.tsx";

export const money = (minor: bigint, currency: string) => showMoney({ minor, currency });

/** Each state has a word and a shape, because colour alone says nothing to many people. */
const SURE: Record<Trust, [fill: Fill, words: string, means: string]> = {
  confirmed: ["full", "Confirmed", "Your bank statement or payment company shows it."],
  reported: [
    "half",
    "Reported",
    "Your payment company says so. It is not on your bank statement yet.",
  ],
  claimed: ["open", "Not proven", "Someone says they paid, but we have no proof yet."],
};
export const SHAPE = {
  confirmed: SURE.confirmed[0],
  reported: SURE.reported[0],
  claimed: SURE.claimed[0],
};
export const SAYS = {
  confirmed: SURE.confirmed[1],
  reported: SURE.reported[1],
  claimed: SURE.claimed[1],
};
export const SURE_WORDS = Object.entries(SURE).map(([trust, [, words]]): [string, string] => [
  trust,
  words,
]);

export function Sureness({ trust, explain }: { trust: Trust; explain?: boolean }) {
  const [fill, words, means] = SURE[trust];
  return explain ? (
    <div className={`sure large ${trust}`}>
      <Coin fill={fill} tone={trust} large />
      <p>
        <strong>{words}</strong>
        <span>{means}</span>
      </p>
    </div>
  ) : (
    <p className={`sure ${trust}`}>
      <Coin fill={fill} tone={trust} />
      <strong>{words}</strong>
    </p>
  );
}

const some = (count: number) => (count === 1 ? "seen in 1 place" : `seen in ${count} places`);

/** What it is on the left, what it is worth on the right. A press anywhere opens it. */
const Row = ({
  href,
  name,
  about,
  trust,
  amount,
  children,
}: {
  href: string;
  name: string;
  about: ReactNode;
  /** Nothing when it is not counted: then it is not said to be sure either. */
  trust: Trust | undefined;
  amount: string;
  children?: ReactNode;
}) => (
  <li>
    <Coin fill={trust ? SURE[trust][0] : "open"} tone={trust ?? "soft"} large />
    <div className="what">
      <Link className="cover" href={href}>
        {name}
        <Going />
      </Link>
      <p className="soft">{about}</p>
    </div>
    <div className="worth">
      <strong>{amount}</strong>
      <span className={`word ${trust ?? ""}`}>{trust ? SURE[trust][1] : "Not counted"}</span>
    </div>
    {children}
  </li>
);

/** `day` is already said above it, so only the hour is left to say. */
export const PaymentRow = ({
  payment,
  day,
  children,
}: {
  payment: PaymentLine;
  day?: boolean;
  children?: ReactNode;
}) => {
  const { from, to } = payment.when;
  const at = !day ? showWhen(payment.when) : from === to && showClock(from);
  return (
    <Row
      href={`/payments/${payment.id}`}
      name={payment.payer ?? payment.words ?? "No name given"}
      about={
        <>
          {at && `${at} · `}
          {some(payment.reports)}
        </>
      }
      trust={payment.trust}
      amount={money(payment.amount, payment.currency)}
    >
      <SentBack payment={payment} />
      {children}
    </Row>
  );
};

export const SentBack = ({ payment }: { payment: PaymentLine }) =>
  payment.sentBack > 0n && (
    <p className="problem more">{money(payment.sentBack, payment.currency)} was sent back</p>
  );

export const ReportRow = ({ report, children }: { report: Report; children?: ReactNode }) => (
  <Row
    href={`/reports/${report.id}`}
    name={report.payer ?? report.words ?? "No name given"}
    about={`${showWhen(report.when)} · from ${report.connection}`}
    trust={report.state === "counted" ? report.trust : undefined}
    amount={money(report.amount, report.currency)}
  >
    {children}
  </Row>
);

/** Everything one source said, in its own words where it gave any. */
export function Facts({ report }: { report: Report }) {
  const arrived = report.arrived.getTime();
  const rows: [string, string | null | undefined][] = [
    ["Amount", money(report.amount, report.currency)],
    ["Fee", report.fee === undefined ? null : money(report.fee, report.currency)],
    ["Paid", showWhen(report.when)],
    ["From", report.payer],
    ["It says", report.words],
    ["To account", report.account],
    ["Number", report.references.join(", ")],
    ["We got it", showWhen({ from: arrived, to: arrived })],
  ];
  return (
    <dl>
      {rows.map(
        ([name, value]) =>
          value && (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ),
      )}
    </dl>
  );
}

export const ReportButton = ({
  act,
  report,
  payment,
  children,
  main,
  said,
  ask,
}: {
  act: Act;
  report: string;
  payment?: string;
  children: string;
  main?: boolean;
  said?: string;
  ask: Ask;
}) => (
  <Form
    act={act}
    button={children}
    busy="Saving…"
    look={main ? "main" : "quiet"}
    ask={ask}
    {...(said && { said })}
  >
    <input type="hidden" name="report" value={report} />
    {payment && <input type="hidden" name="payment" value={payment} />}
  </Form>
);
