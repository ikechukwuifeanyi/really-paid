import { createHmac } from "node:crypto";

/** The phone's side, written from RFC 6238 and not with the library that checks it. */
export function phoneCode(key: string, at = Date.now(), digits = 6): string {
  const bits = [...key]
    .map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0"))
    .join("");
  const secret = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
  const count = Buffer.alloc(8);
  count.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac("sha1", secret).update(count).digest();
  const from = (mac.at(-1) as number) & 15;
  return String((mac.readUInt32BE(from) & 0x7fffffff) % 10 ** digits).padStart(digits, "0");
}
