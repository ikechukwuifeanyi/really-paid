import { howBackupsAre } from "../../../db/care.ts";
import { database } from "../../../db/pool.ts";
import { mayView } from "../../guard.ts";
import { Settings } from "../frame.tsx";
import { findCustomerForm, removeCustomerForm } from "./actions.ts";
import { FindCustomer } from "./find.tsx";

export const metadata = { title: "Customer data · Really Paid" };

export default async function Page() {
  const me = await mayView("customer.data");
  const { plan } = await howBackupsAre(database());
  return (
    <Settings
      person={me}
      at="/settings/customers"
      title="Customer data"
      about="Use this when a customer asks to see their data, or asks to be removed."
    >
      <FindCustomer find={findCustomerForm} save={removeCustomerForm} backups={plan.keep} />
    </Settings>
  );
}
