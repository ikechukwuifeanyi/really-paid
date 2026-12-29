/** Next.js calls this once when the server starts. The worker lives in the same program (decision 2). */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { masterKey, settingsOrStop } = await import("./config.ts");
    const { databaseUrl } = settingsOrStop();
    const { keepStarting } = await import("./worker/worker.ts");
    void keepStarting(databaseUrl, masterKey); // not awaited: until it works, pages still answer
  }
}
