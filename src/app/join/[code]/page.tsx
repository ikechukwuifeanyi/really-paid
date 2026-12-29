import { fingerprint } from "../../../auth/auth.ts";
import { findInvite } from "../../../db/people.ts";
import { database } from "../../../db/pool.ts";
import { joinForm } from "../../actions.ts";
import { Join } from "../../forms.tsx";
import { Door } from "../../ui/door.tsx";

export const metadata = { title: "Join · Really Paid" };

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const found = await findInvite(database(), fingerprint(code));
  return (
    <Door>
      <h1>{found?.email ? "Choose a new password" : "Join Really Paid"}</h1>
      {found ? (
        <Join act={joinForm} code={code} email={found.email} />
      ) : (
        <p>This link no longer works. Ask the owner for a new one.</p>
      )}
    </Door>
  );
}
