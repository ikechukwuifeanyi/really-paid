import { masterKey } from "../../../config.ts";
import { openKeys } from "../../../db/keys.ts";
import { database } from "../../../db/pool.ts";
import { CONNECTORS } from "../../../receiving/connectors.ts";
import { greet, receive } from "../../../receiving/receive.ts";
import { nudge } from "../../../worker/worker.ts";

/** Messages from other tools arrive here. The private code in the address says from which one. */
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const pool = database();
  const secrets = (connection: string) => openKeys(pool, masterKey, connection);
  return receive({ pool, connectors: CONNECTORS, secrets, nudge }, code, request);
}

/** Some providers first open the address, to see whether it is ours. */
export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return greet({ pool: database(), connectors: CONNECTORS }, code, request.url);
}
