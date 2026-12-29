import type { Role } from "../db/people.ts";

/**
 * Who may do what. Nothing is allowed unless it is listed here.
 * A statement can mark money as confirmed, and a connection can invent it, so both are the owner's.
 * So is setting a report aside, because that could hide money that really came.
 */
const ALLOWED = {
  "payment.view": ["owner", "staff"],
  "payment.answer": ["owner", "staff"],
  "payment.undo": ["owner", "staff"],
  "payment.match": ["owner", "staff"],
  "payment.set_aside": ["owner"],
  // From then on the program itself says what an order was paid with.
  // Everyone chooses their own look. What is about the whole copy is asked for by its own name.
  "settings.view": ["owner", "staff"],
  // One's own way to sign in. Another person's is for "people.manage".
  "account.own": ["owner", "staff"],
  // It gathers all that is known of one person, and can remove it for good.
  "customer.data": ["owner"],
  // Backups, updates, and what the copy says of itself.
  "care.manage": ["owner"],
  // On one's own phone. Slack and email are for the whole business.
  "alerts.own": ["owner", "staff"],
  "alerts.manage": ["owner"],
  "matching.manage": ["owner"],
  "order.view": ["owner", "staff"],
  // Staff may cancel too. It is never erased, and the order says who did it.
  "order.change": ["owner", "staff"],
  // A person must approve, and the history says who. It need not be the owner.
  "order.approve": ["owner", "staff"],
  // The file holds customers' names and prices, and takes them out of the app.
  "order.send": ["owner", "staff"],
  "list.view": ["owner", "staff"],
  // The lists decide which prices and customers are questioned.
  "list.import": ["owner"],
  "statement.import": ["owner"],
  "connection.manage": ["owner"],
  // It sends customers' words abroad and spends money.
  "ai.manage": ["owner"],
  "people.manage": ["owner"],
} as const satisfies Record<string, readonly Role[]>;

export type Action = keyof typeof ALLOWED;
export const ACTIONS = Object.keys(ALLOWED) as Action[];

export const may = (role: Role, action: Action): boolean =>
  (ALLOWED[action] as readonly Role[] | undefined)?.includes(role) ?? false;
