import { lookup as resolve } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { isPublic } from "./addresses.ts";
import { type Call, type Operation, SITE } from "./contract.ts";

/** Codes only. A provider's own words can hold a key or a customer, so they never travel in an error. */
export class CallRefused extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = "CallRefused";
    this.code = code;
  }
}
const refuse = (code: string): never => {
  throw new CallRefused(code);
};

const SECONDS = 1000;
const LONGEST = 15 * SECONDS;
const LARGEST = 5 * 1024 * 1024;

/** Replaced in tests only. Nothing in connectors/ can reach it. */
export type Wiring = {
  resolve: (host: string) => Promise<{ address: string; family: number }[]>;
  isPublic: (address: string) => boolean;
  request: typeof httpsRequest;
  longest: number;
};
const REAL: Wiring = {
  resolve: (host) => resolve(host, { all: true }),
  isPublic,
  request: httpsRequest,
  longest: LONGEST,
};

/** Is this operation safe to have in a list at all? Returns what is wrong, or nothing. */
export function operationProblem(operation: Operation): string | undefined {
  const {
    name,
    method,
    url,
    effect,
    query = [],
    headers = [],
    fixed = {},
    seconds = 15,
  } = operation;
  const parsed = URL.parse(url.replaceAll(/\{[a-z-]+\}/g, "x"));
  if (!/^[a-z][a-z-]*$/.test(name)) return "needs a simple name";
  if (parsed?.protocol !== "https:") return "must use https";
  if (parsed.username || parsed.password || parsed.port) return "must not hold a login or a port";
  if (parsed.search || parsed.hash) return "must list its query names instead";
  if (/[{}]/.test(new URL(url).host) || isIP(parsed.hostname.replace(/^\[|\]$/g, "")))
    return "must name one fixed host";
  if (!["GET", "POST"].includes(method)) return "must be GET or POST";
  if (!["read", "draft", "alert"].includes(effect)) return "must only read, draft or alert";
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 60)
    return "must answer within a minute";
  if (operation.bytes && (method !== "POST" || effect !== "alert" || Object.keys(fixed).length))
    return "only an alert sends bytes";
  if (operation.form && (method !== "POST" || operation.bytes)) return "only a POST sends a form";
  if (method === "GET" && (effect !== "read" || Object.keys(fixed).length))
    return "a GET only reads, and has no body";
  // A proxy or a framework may obey these instead of the method and address we checked.
  if (
    [...headers, ...query].some((h) => /method|override|original|rewrite|forwarded|^host$/i.test(h))
  )
    return "must not be able to change the method or address";
  return undefined;
}

/** The host in an address as a person pastes it, or nothing when it can't be a public website. */
export function siteIn(pasted: string): string | undefined {
  const text = pasted.trim();
  const url = URL.parse(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  if (!url || url.username || url.password || url.port) return undefined;
  const host = url.hostname.toLowerCase();
  const usable =
    /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
  return usable.test(host) && !/\.(invalid|local|localhost|internal)$/.test(host)
    ? host
    : undefined;
}

/** The same operations at the owner's own site. A connection names the paths, and the owner the site. */
export function atSite(operations: Operation[], pasted: string): Operation[] {
  const host = siteIn(pasted) ?? refuse("bad_site");
  return operations.map((one) =>
    one.url.startsWith(`${SITE}/`)
      ? { ...one, url: `https://${host}${one.url.slice(SITE.length)}` }
      : one,
  );
}

/** Its operations, where they lead for this owner. */
export const operationsOf = (
  { operations, site }: { operations: Operation[]; site?: string },
  secrets: Readonly<Record<string, string>>,
) => (site ? atSite(operations, secrets[site] ?? "") : operations);

/** The only way out. It allows named operations, not addresses (docs/adr/0009). */
export function guardedClient(operations: Operation[], wiring: Partial<Wiring> = {}): Call {
  const allowed = new Map(operations.map((operation) => [operation.name, operation]));
  for (const operation of operations) {
    const problem = operationProblem(operation);
    if (problem) throw new Error(`operation ${operation.name}: ${problem}`);
  }
  if (allowed.size !== operations.length) throw new Error("two operations share a name");

  return async (name, given = {}) => {
    const operation = allowed.get(name) ?? refuse("not_listed");
    const url = address(operation, given.path ?? {}, given.query ?? {});
    const body = operation.bytes
      ? (given.bytes ?? refuse("no_bytes"))
      : given.bytes
        ? refuse("bytes_not_allowed")
        : payload(operation, given.body);
    const headers = heading(operation, given.headers ?? {});
    if (body)
      headers["content-type"] = operation.bytes
        ? "application/octet-stream"
        : operation.form
          ? "application/x-www-form-urlencoded"
          : "application/json";
    const longest = operation.seconds ? operation.seconds * SECONDS : LONGEST;
    return send(url, operation.method, headers, body, { ...REAL, longest, ...wiring });
  };
}

function address(
  operation: Operation,
  path: Record<string, string>,
  query: Record<string, string>,
) {
  const used = new Set<string>();
  const filled = operation.url.replaceAll(/\{([a-z-]+)\}/g, (_, part: string) => {
    used.add(part);
    const value = path[part] ?? "";
    // No dots or slashes: "../transfer" must not lead somewhere else.
    return /^[A-Za-z0-9_-]{1,200}$/.test(value) ? value : refuse("bad_path");
  });
  if (Object.keys(path).some((part) => !used.has(part))) refuse("bad_path");
  const url = new URL(filled);
  for (const [name, value] of Object.entries(query)) {
    if (!operation.query?.includes(name)) refuse("query_not_listed");
    url.searchParams.set(name, value);
  }
  return url;
}

function payload(operation: Operation, body: Record<string, unknown> | undefined) {
  const fixed = operation.fixed ?? {};
  if (operation.method === "GET") return body ? refuse("body_not_allowed") : undefined;
  // Some servers ignore capitals, so "ServiceType" must not slip past "serviceType".
  const taken = new Set(Object.keys(fixed).map((key) => key.toLowerCase()));
  for (const key of Object.keys(body ?? {}))
    if (taken.has(key.toLowerCase())) refuse("fixed_field");
  if (operation.form)
    return new URLSearchParams(
      Object.entries({ ...body, ...fixed }).map(([name, value]) => [name, String(value)]),
    ).toString();
  return JSON.stringify({ ...body, ...fixed });
}

function heading(operation: Operation, given: Record<string, string>) {
  const listed = ["authorization", ...(operation.headers ?? []).map((name) => name.toLowerCase())];
  const headers: Record<string, string> = {
    accept: "application/json",
    "user-agent": "really-paid",
  };
  for (const [name, value] of Object.entries(given)) {
    if (!listed.includes(name.toLowerCase())) refuse("header_not_listed");
    headers[name.toLowerCase()] = value;
  }
  return headers;
}

/** Where a name leads, when every answer is on the public internet. The caller connects to exactly this one. */
export async function publicAddress(
  host: string,
  wires: Pick<Wiring, "resolve" | "isPublic"> = REAL,
) {
  const found = await wires.resolve(host).catch(() => refuse("not_found"));
  const [first] = found;
  if (!first) return refuse("not_found");
  if (!found.every(({ address }) => wires.isPublic(address))) return refuse("private_address");
  return first;
}

async function send(
  url: URL,
  method: string,
  headers: Record<string, string>,
  body: string | Uint8Array | undefined,
  wires: Wiring,
): Promise<{ status: number; body: Uint8Array }> {
  const stop = AbortSignal.timeout(wires.longest);
  const late = new Promise<never>((_, reject) =>
    stop.addEventListener("abort", () => reject(new CallRefused("too_slow")), { once: true }),
  );
  late.catch(() => {});
  const first = await Promise.race([publicAddress(url.hostname, wires), late]);
  // Connect to the address we checked. Asking again could give a different answer.
  const pinned: LookupFunction = (_host, options, done) =>
    options.all ? done(null, [first]) : done(null, first.address, first.family);

  return new Promise<{ status: number; body: Uint8Array }>((done, fail) => {
    const request = wires.request(
      url,
      { method, headers, lookup: pinned, agent: false, signal: stop },
      (response) => {
        const status = response.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          // Following it would leave the list, so a listed address that moved must be updated here.
          request.destroy();
          return fail(new CallRefused("redirected"));
        }
        const parts: Buffer[] = [];
        let size = 0;
        response.on("data", (part: Buffer) => {
          size += part.length;
          if (size > LARGEST) {
            request.destroy();
            fail(new CallRefused("too_large"));
          } else parts.push(part);
        });
        response.on("end", () => done({ status, body: Buffer.concat(parts) }));
        response.on("error", () => fail(new CallRefused("broken_off")));
      },
    );
    request.on("error", () => fail(new CallRefused(stop.aborted ? "too_slow" : "unreachable")));
    request.end(body);
  });
}
