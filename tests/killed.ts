import { openPool } from "../src/db/pool.ts";
import { receive } from "../src/receiving/receive.ts";
import { desk, message } from "./fake.ts";

// Run by receiving.test.ts as its own program. It dies the moment the message has been saved.
const [, , url = "", code = "", body = ""] = process.argv;
const nudge = async () => {
  process.kill(process.pid, "SIGKILL");
  await new Promise(() => {});
};
await receive(desk(openPool(url), { nudge }), code, message(body));
