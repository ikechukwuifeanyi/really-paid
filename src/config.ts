import about from "../package.json" with { type: "json" };

/** Which version this is. The number is written in one place only. */
export const VERSION: string = about.version;

type Env = NodeJS.ProcessEnv;

/** Settings come from the environment. A missing one stops the program with its name, never its value. */
export function setting(name: string, env: Env = process.env): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is not set. See .env.example`);
  return value;
}

/** Where people open the app. Anything but this computer must use HTTPS, or passwords travel openly. */
export function appUrl(env: Env = process.env): string {
  const url = URL.parse(setting("APP_URL", env));
  if (url?.pathname !== "/" || url.search || url.hash)
    throw new Error("APP_URL must be a plain address, such as https://paid.example.com");
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocal(url)))
    throw new Error("APP_URL must start with https://");
  return url.origin;
}
/** True for a copy that nobody else can reach, so no payment company can send it anything. */
export const onlyHere = (env?: Env) => isLocal(new URL(appUrl(env)));
const isLocal = (url: URL) => ["localhost", "127.0.0.1"].includes(url.hostname);

/** A secret must be long, and never the example one on a real address. */
export function secret(name: string, shortest: number, env: Env = process.env): string {
  const value = setting(name, env);
  if (value.length < shortest) throw new Error(`${name} must have at least ${shortest} characters`);
  if (value.startsWith("local-only") && !isLocal(new URL(appUrl(env))))
    throw new Error(`${name} still has the example value. Make a new random one`);
  return value;
}

export const authSecret = (env?: Env) => secret("AUTH_SECRET", 32, env);
export const setupCode = (env?: Env) => secret("SETUP_CODE", 20, env);
/** Opens the providers' keys. It must never be stored with the database or its backups. */
export const masterKey = (env?: Env) => secret("MASTER_KEY", 32, env);

/**
 * Checks every setting when the program starts, not at the first sign-in. A bad one is named and
 * ends the program. Next.js would go on, and answer everything with an error no host can act on.
 */
export function settingsOrStop(env: Env = process.env): { databaseUrl: string } {
  try {
    const databaseUrl = setting("DATABASE_URL", env);
    appUrl(env);
    authSecret(env);
    setupCode(env);
    // Needed only once a provider's key is stored, but a bad one is better heard about now.
    if (env.MASTER_KEY) masterKey(env);
    return { databaseUrl };
  } catch (error) {
    console.error(`not started: ${(error as Error).message}`);
    process.exit(1);
  }
}

/** The header in which the host's own proxy puts the caller's address. Empty means: trust none. */
export const addressHeader = (env: Env = process.env) =>
  env.CLIENT_ADDRESS_HEADER?.trim().toLowerCase() || undefined;
