import { CONNECTORS } from "../../receiving/connectors.ts";

/** What a connection is for, which is also the tab it stands in. */
export type Purpose = "money" | "orders" | "out" | "tools";
export const purposeOf = (connector: string): Purpose => {
  const { brings, takes } = CONNECTORS.get(connector) ?? {};
  if (connector === "anything") return "tools";
  return takes ? "out" : brings ? "orders" : "money";
};
