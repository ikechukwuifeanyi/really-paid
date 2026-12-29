import type { Standing } from "../../core/matching.ts";
import type { Approval } from "../../db/orders.ts";
import { Way } from "../ui/way.tsx";

/** How far an order has come. A step is done only when it is true now, so it can also go back. */
export const Journey = ({
  approval,
  paid,
  sent,
  places,
}: {
  approval: Approval;
  paid: Standing["state"];
  sent: boolean;
  /** It also goes to another program by itself. */
  places: boolean;
}) => (
  <Way
    label="How far it has come"
    steps={[
      ["Written down", true],
      ["Approved", approval === "approved", "To approve"],
      ["Paid", paid === "paid", "To be paid"],
      places ? ["Sent on", sent, "To send on"] : ["In Excel", sent, "To Excel"],
    ]}
  />
);
