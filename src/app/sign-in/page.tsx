import { redirect } from "next/navigation";
import { hasPeople } from "../../db/people.ts";
import { database } from "../../db/pool.ts";
import { signInForm } from "../actions.ts";
import { SignIn } from "../forms.tsx";
import { Door } from "../ui/door.tsx";

export const metadata = { title: "Sign in · Really Paid" };

export default async function Page() {
  if (!(await hasPeople(database()))) redirect("/setup");
  return (
    <Door>
      <h1>Sign in</h1>
      <SignIn act={signInForm} />
      <p className="soft">Forgot your password? Ask an owner for a new link.</p>
    </Door>
  );
}
