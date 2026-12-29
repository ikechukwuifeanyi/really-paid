/** Fills a new copy with a made-up shop: node src/demo/cli.ts. deploy/demo runs it. */
import { appUrl, masterKey, setupCode } from "../config.ts";
import { database } from "../db/pool.ts";
import { fillDemo } from "./fill.ts";

try {
  const made = await fillDemo(database(), { setupCode: setupCode(), masterKey: masterKey() });
  if (!made) throw new Error("this copy is in use, so nothing was put in it");
  console.log(`Open:     ${appUrl()}\nEmail:    ${made.email}\nPassword: ${made.password}`);
} catch (error) {
  // The driver's own message can hold an address or a login, so print only messages we wrote.
  const { code, message } = error as { code?: string; message: string };
  console.error(`failed: ${code ?? message}`);
  process.exitCode = 1;
} finally {
  await database().end();
}
