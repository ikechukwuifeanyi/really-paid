import { type Received, standing } from "./matching.ts";

/** What can be wrong with an order that a payment was matched to. */
export type OrderTrouble = "lost" | "cancelled" | "over" | "part";

/**
 * `lost` means money went from under one of its matches: it was sent back, or a report was taken off.
 * An order that nobody has paid for yet is not here: until it can be marked delivered, that is normal.
 */
export function orderTrouble(
  total: bigint,
  received: Received,
  { cancelled, lost }: { cancelled: boolean; lost: boolean },
): OrderTrouble | undefined {
  if (cancelled) return received.reported + received.confirmed > 0n ? "cancelled" : undefined;
  const { state, owed, over } = standing(total, received);
  if (lost && owed) return "lost";
  if (over) return "over";
  return state === "part" ? "part" : undefined;
}
