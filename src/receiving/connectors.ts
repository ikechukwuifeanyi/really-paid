import flutterwave from "../../connectors/flutterwave/connector.ts";
import googleSheets from "../../connectors/google-sheets/connector.ts";
import kuda from "../../connectors/kuda/connector.ts";
import moniepoint from "../../connectors/moniepoint/connector.ts";
import monnify from "../../connectors/monnify/connector.ts";
import nomba from "../../connectors/nomba/connector.ts";
import opay from "../../connectors/opay/connector.ts";
import paystack from "../../connectors/paystack/connector.ts";
import squad from "../../connectors/squad/connector.ts";
import whatsapp from "../../connectors/whatsapp-business/connector.ts";
import woocommerce from "../../connectors/woocommerce/connector.ts";
import zohoBooks from "../../connectors/zoho-books/connector.ts";
import { bankAlerts } from "../connections/alerts.ts";
import { anything } from "../connections/anything.ts";
import type { Connector } from "../connections/contract.ts";
import { mailOrders } from "../connections/mail-orders.ts";
import { anyOrders } from "../connections/orders.ts";
import { statement } from "../connections/statement.ts";

/** Every connection this release ships with. Nothing is downloaded while running. */
export const CONNECTORS: ReadonlyMap<string, Connector> = new Map(
  [
    anything,
    anyOrders,
    statement,
    bankAlerts,
    mailOrders,
    moniepoint,
    paystack,
    flutterwave,
    monnify,
    squad,
    nomba,
    opay,
    kuda,
    woocommerce,
    whatsapp,
    googleSheets,
    zohoBooks,
  ].map((connector) => [connector.name, connector]),
);

/** Those that bring orders. What they say is never money. */
export const SHOPS = [...CONNECTORS.values()]
  .filter((c) => c.brings === "orders")
  .map((c) => c.name);
