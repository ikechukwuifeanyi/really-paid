import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { codeIsNext } from "../../../auth/second-step.ts";
import { codeForm } from "../../actions.ts";
import { Box, Form } from "../../forms.tsx";
import { Door } from "../../ui/door.tsx";

export const metadata = { title: "Your code · Really Paid" };

export default async function Page() {
  if (!codeIsNext(await headers())) redirect("/sign-in");
  return (
    <Door>
      <h1>Your code</h1>
      <Form act={codeForm} button="Continue" busy="Checking…">
        <Box
          label="Code from your phone"
          hint="Open your sign-in code app. Lost your phone? Use one of your spare codes."
          name="code"
          autoComplete="one-time-code"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus
          maxLength={40}
        />
      </Form>
      <p className="soft">
        No spare codes? Ask an owner to turn this step off for you.{" "}
        <Link href="/sign-in">Sign in again</Link>
      </p>
    </Door>
  );
}
