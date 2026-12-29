import { redirect } from "next/navigation";
import { hasPeople } from "../../db/people.ts";
import { database } from "../../db/pool.ts";
import { setUp } from "../actions.ts";
import { SetUp } from "../forms.tsx";
import { Along, Door } from "../ui/door.tsx";

export const metadata = { title: "Set up · Really Paid" };

export default async function Page() {
  if (await hasPeople(database())) redirect("/sign-in");
  return (
    <Door>
      <Along at={1} />
      <h1>Set up Really Paid</h1>
      <p>
        You will be the owner. You connect your accounts and invite your staff. Only one person can
        do this first step.
      </p>
      <SetUp act={setUp} />
    </Door>
  );
}
