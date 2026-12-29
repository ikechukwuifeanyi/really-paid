import { UserPlus } from "lucide-react";
import { listPeople } from "../../../db/people.ts";
import { database } from "../../../db/pool.ts";
import { changePersonForm, inviteForm, passwordLinkForm } from "../../actions.ts";
import { AskFirst, Invite, PersonButton } from "../../forms.tsx";
import { mayView } from "../../guard.ts";
import { Modal } from "../../ui/modal.tsx";
import { Settings } from "../frame.tsx";

export const metadata = { title: "People · Really Paid" };

export default async function Page() {
  const me = await mayView("people.manage");
  const people = await listPeople(database());
  return (
    <Settings
      person={me}
      at="/settings/people"
      title="People"
      about="Give each person their own sign-in, so you can see who did what."
      button={
        <Modal
          look="main"
          open={
            <>
              <UserPlus size={18} aria-hidden="true" />
              Invite someone
            </>
          }
          title="Invite someone"
          about="You get a link that works once. The first person to open it joins, so send it only to them."
        >
          <Invite act={inviteForm} />
        </Modal>
      }
    >
      <ul className="rows people">
        {people.map((person) => {
          const off = person.disabled_at !== null;
          return (
            <li key={person.id} className={off ? "over" : undefined}>
              <div className="face" aria-hidden="true">
                {[...person.name][0]?.toUpperCase()}
              </div>
              <div className="what">
                <h2>
                  {person.name} {person.id === me.id && <small>(you)</small>}
                </h2>
                <p className="soft">
                  {person.email} · {person.role === "owner" ? "Owner" : "Staff"}
                  {person.second_step && " · Second step on"}
                  {off && " · Turned off"}
                </p>
              </div>
              <div className="do wide">
                {off ? (
                  <PersonButton
                    act={changePersonForm}
                    id={person.id}
                    change="turn on"
                    said={`${person.name} can sign in again`}
                    ask={{
                      title: `Let ${person.name} back in?`,
                      about: `They can sign in again, as ${person.role === "owner" ? "an owner" : "staff"}.`,
                    }}
                  >
                    Turn back on
                  </PersonButton>
                ) : (
                  <details>
                    <summary aria-label={`Manage ${person.name}`}>Manage</summary>
                    <PersonButton
                      act={passwordLinkForm}
                      id={person.id}
                      change="password"
                      ask={{
                        title: `Make a password link for ${person.name}?`,
                        about:
                          "Anyone who opens this link can set a new password and sign in as them. Send it only to them.",
                        sure: "Make the link",
                      }}
                    >
                      New password link
                    </PersonButton>
                    <AskFirst
                      act={changePersonForm}
                      id={person.id}
                      change="sign out"
                      said={`${person.name} is signed out everywhere`}
                      title={`Sign ${person.id === me.id ? "yourself" : person.name} out everywhere?`}
                      about="They must sign in again on every phone and computer. Use this when a phone is lost."
                    >
                      Sign out everywhere
                    </AskFirst>
                    {person.second_step && person.id !== me.id && (
                      <AskFirst
                        act={changePersonForm}
                        id={person.id}
                        change="no second step"
                        said={`${person.name} signs in with only a password`}
                        title={`Turn off the second step for ${person.name}?`}
                        about="Use this when their phone is lost. We sign them out everywhere, and they then need only their password. First make sure it is really them asking."
                      >
                        Turn off their second step
                      </AskFirst>
                    )}
                    <AskFirst
                      act={changePersonForm}
                      id={person.id}
                      change="turn off"
                      said={`${person.name} is turned off`}
                      title={`Turn ${person.id === me.id ? "yourself" : person.name} off?`}
                      about="We sign them out now, and they can't sign in. Their history stays, and you can turn them back on."
                    >
                      Turn off
                    </AskFirst>
                  </details>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </Settings>
  );
}
