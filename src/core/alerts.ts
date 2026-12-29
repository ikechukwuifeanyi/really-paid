/** What an alert can be about. The first ones are wrong. The others are new, and only wait. */
const WRONG = {
  connection: ["A connection has a problem", "connections have a problem"],
  backups: ["Your backups have a problem", "backup problems"],
  lost: ["Money for an order is gone", "orders whose money is gone"],
  back: ["A payment may be going back", "payments that may be going back"],
  cancelled: ["A cancelled order was paid", "cancelled orders were paid"],
  apart: ["An order was changed in two places", "orders were changed in two places"],
  twice: ["Money may be counted twice", "payments that may be counted twice"],
  claimed: ["Someone says they paid, but there is no proof yet", "payments with no proof yet"],
} as const;
const NEW = {
  waiting: ["We need to know if a payment is new", "payments that may be new"],
  arrived: ["A new order to approve", "new orders to approve"],
  messages: ["A message that may be an order", "messages that may be orders"],
  over: ["An order was paid too much", "orders were paid too much"],
  part: ["An order was paid too little", "orders were paid too little"],
  loose: ["A payment has no order yet", "payments have no order yet"],
} as const;
export type AlertKind = keyof typeof WRONG | keyof typeof NEW;
export type Waits = { kind: AlertKind; what: string };

const SAID: Record<AlertKind, readonly [one: string, many: string]> = { ...WRONG, ...NEW };
export const isWrong = (kind: AlertKind) => kind in WRONG;

/**
 * One alert for all that is new, worst first. Never a name, an amount or a number: it is read on a locked
 * phone and passes through other companies. The order here is the order of SAID.
 */
export function alertWords(fresh: Waits[], everything: boolean): string | undefined {
  const lines = (Object.keys(SAID) as AlertKind[]).flatMap((kind) => {
    const many = fresh.filter((one) => one.kind === kind).length;
    if (!many || !(everything || isWrong(kind))) return [];
    return many === 1 ? `${SAID[kind][0]}.` : `${many} ${SAID[kind][1]}.`;
  });
  return lines.length ? lines.join("\n") : undefined;
}

export type Way = "phone" | "slack" | "email";
/** Tried again after this many minutes, longer each time. After a day an alert is old news. */
export const waitAfter = (tries: number) => Math.min(2 ** Math.max(0, tries - 1), 60);
