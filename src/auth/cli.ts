/**
 * For an owner who can't sign in. After a forgotten password, or a lost phone without a spare code:
 *   node src/auth/cli.ts new-password ada@example.com
 *   node src/auth/cli.ts no-second-step ada@example.com
 */
import { appUrl } from "../config.ts";
import { dropSecondStep, personByEmail } from "../db/people.ts";
import { database } from "../db/pool.ts";
import { invite } from "./auth.ts";

const [command, email = ""] = process.argv.slice(2);
try {
  if (command !== "new-password" && command !== "no-second-step")
    throw new Error("use: new-password <email>, or no-second-step <email>");
  const person = await personByEmail(database(), email.trim().toLowerCase());
  if (!person || person.disabled_at) throw new Error("nobody active has that email address");
  if (command === "no-second-step") {
    if (!(await dropSecondStep(database(), person.id, "server")))
      throw new Error("that person has no second step");
    console.log("Off. They are signed out everywhere, and sign in with their password alone.");
  } else {
    const code = await invite(database(), { person: person.id }, "server");
    console.log(`Open this within 3 days. It works once:\n${appUrl()}/join/${code}`);
  }
} catch (error) {
  // The driver's own message can hold an address or a login, so print only messages we wrote.
  const { code, message } = error as { code?: string; message: string };
  console.error(`failed: ${code ?? message}`);
  process.exitCode = 1;
} finally {
  await database().end();
}
