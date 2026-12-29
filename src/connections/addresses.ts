import { BlockList, isIP } from "node:net";

/** Addresses that are not on the public internet. https://www.iana.org/assignments/iana-ipv4-special-registry */
const closed = new BlockList();
for (const range of [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16", // where hosts keep their own keys
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.0.2.0/24",
  "192.88.99.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "198.51.100.0/24",
  "203.0.113.0/24",
  "224.0.0.0/4",
  "240.0.0.0/4",
]) {
  const [address = "", bits] = range.split("/");
  closed.addSubnet(address, Number(bits), "ipv4");
}

/** For IPv6 the public range is small enough to name, so everything outside it is closed. */
const open6 = new BlockList();
open6.addSubnet("2000::", 3, "ipv6");
const closed6 = new BlockList();
for (const [address, bits] of [
  ["2001::", 23], // tunnels and tests
  ["2001:db8::", 32],
  ["2002::", 16], // carries an IPv4 address inside
  ["3fff::", 20],
] as const)
  closed6.addSubnet(address, bits, "ipv6");

export function isPublic(address: string): boolean {
  if (isIP(address) === 4) return !closed.check(address, "ipv4");
  if (isIP(address) === 6) return open6.check(address, "ipv6") && !closed6.check(address, "ipv6");
  return false;
}
