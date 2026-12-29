import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { access, fromOurPages, type Person, readCookies, theAuth } from "../auth/auth.ts";
import type { Action } from "../auth/permissions.ts";

async function pass(action: Action, change: boolean): Promise<Person> {
  const from = new Headers(await headers());
  // An action may just have changed them, and the screen that is drawn after it still gets the old header.
  from.set("cookie", (await cookies()).toString());
  const answer = await access(theAuth(), from, action, change);
  if ("person" in answer) return answer.person;
  redirect(answer.refused === "nobody" ? "/sign-in" : "/not-allowed");
}

/** First line of every page. */
export const mayView = (action: Action) => pass(action, false);

/** First line of every action that changes something. */
export const mayChange = (action: Action) => pass(action, true);

/** First line of an action used before signing in. The form must still be ours. */
export async function ourForm(): Promise<void> {
  if (!fromOurPages(theAuth(), await headers())) redirect("/not-allowed");
}

export async function setCookies(raw: string[]): Promise<void> {
  const jar = await cookies();
  for (const cookie of readCookies(raw)) jar.set(cookie);
}
