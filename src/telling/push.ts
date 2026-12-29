import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  hkdfSync,
  randomBytes,
  sign,
} from "node:crypto";
import type { Operation } from "../connections/contract.ts";
import { fields, parse } from "../core/fields.ts";

/** A phone or browser that agreed to show our alerts, as its browser describes it. */
export type Phone = { endpoint: string; key: string; auth: string };

/** The browser makers' own services. An address anywhere else is refused, so nobody can point us elsewhere. */
const SERVICES =
  /^(fcm\.googleapis\.com|([a-z0-9-]+\.)+(push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com))$/;
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");

/** What a browser gave us, checked, or nothing. */
export function phoneIn(given: string): Phone | undefined {
  const { endpoint, keys } = fields(parse(Buffer.from(given)));
  const { p256dh, auth } = fields(keys);
  if (typeof endpoint !== "string" || typeof p256dh !== "string" || typeof auth !== "string")
    return undefined;
  const url = URL.parse(endpoint);
  if (url?.protocol !== "https:" || url.port || url.username || url.hash) return undefined;
  if (!SERVICES.test(url.hostname) || endpoint.length > 1500) return undefined;
  const [point, secret] = [Buffer.from(p256dh, "base64url"), Buffer.from(auth, "base64url")];
  if (point.length !== 65 || point[0] !== 4 || secret.length !== 16) return undefined;
  return { endpoint, key: b64(point), auth: b64(secret) };
}

/**
 * Closes the words so that only that phone can read them, not the company that carries them.
 * RFC 8291: https://www.rfc-editor.org/rfc/rfc8291. `mine` and `salt` are given in tests only.
 */
export function close(
  words: string,
  { key, auth }: Phone,
  mine = createECDH("prime256v1"),
  salt = randomBytes(16),
): Buffer {
  const theirs = Buffer.from(key, "base64url");
  if (!hasKey(mine)) mine.generateKeys();
  const ours = mine.getPublicKey();
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), theirs, ours]);
  const shared = Buffer.from(
    hkdfSync("sha256", mine.computeSecret(theirs), Buffer.from(auth, "base64url"), info, 32),
  );
  const part = (name: string, size: number) =>
    Buffer.from(hkdfSync("sha256", shared, salt, `Content-Encoding: ${name}\0`, size));
  const cipher = createCipheriv("aes-128-gcm", part("aes128gcm", 16), part("nonce", 12));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(4096);
  return Buffer.concat([
    ...[salt, size, Buffer.of(ours.length), ours],
    // The 2 says that this is the last and only piece.
    ...[cipher.update(words, "utf8"), cipher.update(Buffer.of(2)), cipher.final()],
    cipher.getAuthTag(),
  ]);
}
const hasKey = (one: ReturnType<typeof createECDH>) => {
  try {
    return one.getPrivateKey().length > 0;
  } catch {
    return false;
  }
};

/** Which copy an alert is from. Made from the master key, so there is nothing more to keep. */
function identity(master: string) {
  const own = createECDH("prime256v1");
  own.setPrivateKey(Buffer.from(hkdfSync("sha256", master, "", "really-paid alerts 1", 32)));
  return own;
}
/** The browser asks for this before it agrees, and then takes alerts from nobody else. */
export const publicKey = (master: string) => b64(identity(master).getPublicKey());

/**
 * RFC 8292: https://www.rfc-editor.org/rfc/rfc8292. Apple refuses one that is renewed more than once an
 * hour, so each is used for six: https://developer.apple.com/documentation/usernotifications
 */
export function proof(master: string, endpoint: string, contact: string, now = Date.now()): string {
  const name = [master, new URL(endpoint).origin, contact].join(" ");
  const kept = proofs.get(name);
  if (kept && now < kept.until) return kept.proof;
  const made = makeProof(master, endpoint, contact, now);
  proofs.set(name, { proof: made, until: now + 6 * 3_600_000 });
  return made;
}
const proofs = new Map<string, { proof: string; until: number }>();

function makeProof(master: string, endpoint: string, contact: string, now: number): string {
  const own = identity(master);
  const point = own.getPublicKey();
  const key = createPrivateKey({
    format: "jwk",
    key: {
      ...{ kty: "EC", crv: "P-256", d: b64(own.getPrivateKey()) },
      ...{ x: b64(point.subarray(1, 33)), y: b64(point.subarray(33)) },
    },
  });
  const claims = {
    aud: new URL(endpoint).origin,
    exp: Math.floor(now / 1000) + 12 * 3600,
    sub: contact,
  };
  const said = [{ typ: "JWT", alg: "ES256" }, claims]
    .map((one) => b64(Buffer.from(JSON.stringify(one))))
    .join(".");
  const signed = sign("sha256", Buffer.from(said), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${said}.${b64(signed)}, k=${b64(point)}`;
}

/** Its address as an operation, with its question part apart, as Microsoft's has. */
export function pushTo({ endpoint }: Phone): {
  operation: Operation;
  query: Record<string, string>;
} {
  const url = new URL(endpoint);
  const query = Object.fromEntries(url.searchParams);
  return {
    operation: {
      name: "push",
      method: "POST",
      url: `${url.origin}${url.pathname}`,
      query: Object.keys(query),
      headers: ["ttl", "content-encoding", "urgency"],
      bytes: true,
      effect: "alert",
    },
    query,
  };
}
