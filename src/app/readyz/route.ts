import { database } from "../../db/pool.ts";
import { workerReady } from "../../worker/worker.ts";

/** Can it do its job? The caller learns yes or no. The reason goes to the log only. */
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await database().query("SELECT 1 FROM payment_now LIMIT 1");
    if (!workerReady()) throw Object.assign(new Error(), { code: "worker_not_ready" });
    return Response.json({ status: "ready" });
  } catch (error) {
    const code = (error as { code?: string }).code ?? "unknown";
    console.error(JSON.stringify({ event: "not_ready", code }));
    return Response.json({ status: "not ready" }, { status: 503 });
  }
}
