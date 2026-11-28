// Where a connector may send a call (SSRF guard, DEC-053): the provider's address must resolve to public addresses
// only, so a connector's settings can't make this server call itself, the private network or the cloud metadata
// service. INTEGRATION_ALLOW_PRIVATE=true lifts it for a dev lab (refused in production, kernel/config.ts);
// INTEGRATION_PRIVATE_CIDRS lets listed private IPv4 ranges through, production included (a provider on the
// organisation's own network), never loopback or link-local.
import { lookup } from "node:dns/promises";
import { isIPv4, isIPv6 } from "node:net";
import { config } from "../../kernel/config";

/** IPv4 ranges that are not the public internet: [first address, prefix length]. */
const V4: [string, number][] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24],
  ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
];
const v4int = (ip: string) => ip.split(".").reduce((n, p) => n * 256 + Number(p), 0);
const inV4 = (n: number, [base, bits]: [string, number]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(v4int(base) / 2 ** (32 - bits));

/** `INTEGRATION_PRIVATE_CIDRS` as [base, prefix] pairs; throws on anything but IPv4 CIDRs. */
export function parseCidrs(raw: string): [string, number][] {
  return raw.split(",").map((x) => x.trim()).filter(Boolean).map((c) => {
    const [ip, bits] = c.split("/");
    const n = Number(bits);
    if (!ip || !isIPv4(ip) || bits === undefined || !/^\d{1,2}$/.test(bits) || n > 32) throw new Error(`Not an IPv4 CIDR: ${c}`);
    return [ip, n] as [string, number];
  });
}
/** Loopback and link-local (the cloud metadata service): never callable, whatever the allow-list says. */
const NEVER: [string, number][] = [["127.0.0.0", 8], ["169.254.0.0", 16], ["0.0.0.0", 8]];
/** Whether a private `ip` is inside an allowed range (IPv4 only) and outside loopback/link-local. */
export function allowedPrivate(ip: string, allowed: readonly [string, number][]): boolean {
  if (!isIPv4(ip)) return false;
  const n = v4int(ip);
  return !NEVER.some((r) => inV4(n, r)) && allowed.some((r) => inV4(n, r));
}

/** The 8 hextets of an IPv6 address (an embedded dotted IPv4 tail included). */
function hextets(ip: string): number[] {
  let s = ip.toLowerCase().split("%")[0]!;
  const dotted = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) { const n = v4int(dotted[1]!); s = `${s.slice(0, -dotted[1]!.length)}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`; }
  const [head, tail] = s.split("::") as [string, string | undefined];
  const h = head ? head.split(":") : [], t = tail ? tail.split(":") : [];
  const all = tail === undefined ? h : [...h, ...Array(8 - h.length - t.length).fill("0"), ...t];
  return all.map((x) => parseInt(x, 16));
}

/** Whether `ip` is loopback, private, link-local, CGNAT, metadata, multicast, reserved or unspecified (not an address: true). */
export function privateAddress(ip: string): boolean {
  if (isIPv4(ip)) return V4.some((r) => inV4(v4int(ip), r));
  if (!isIPv6(ip)) return true;
  const x = hextets(ip);
  const v4tail = () => `${x[6]! >> 8}.${x[6]! & 255}.${x[7]! >> 8}.${x[7]! & 255}`;
  if (x.slice(0, 5).every((n) => n === 0) && x[5] === 0xffff) return privateAddress(v4tail()); // ::ffff:a.b.c.d
  if (x[0] === 0x64 && x[1] === 0xff9b && x.slice(2, 6).every((n) => n === 0)) return privateAddress(v4tail()); // NAT64
  if (x.slice(0, 7).every((n) => n === 0)) return x[7]! <= 1; // :: and ::1
  return (x[0]! & 0xfe00) === 0xfc00 || (x[0]! & 0xffc0) === 0xfe80 || (x[0]! & 0xff00) === 0xff00; // ULA, link-local, multicast
}

/**
 * Why `baseUrl` may not be called, in words, or null. Every address its host resolves to must be public.
 * ponytail: fetch resolves the name again, so a name that changes its answer between the two (DNS rebinding) can
 * slip past; pinning the resolved address needs a fetch that takes one (Bun's doesn't take a lookup).
 */
export async function egressProblem(baseUrl: string): Promise<string | null> {
  if (config().INTEGRATION_ALLOW_PRIVATE) return null;
  let host: string;
  try { host = new URL(baseUrl).hostname.replace(/^\[|\]$/g, ""); } catch { return "This environment's address isn't a URL. Enter an https:// address."; }
  const ips = isIPv4(host) || isIPv6(host) ? [host] : await lookup(host, { all: true, verbatim: true }).then((a) => a.map((x) => x.address), () => []);
  // a name that doesn't resolve is left to the fetch, which fails with its own words
  const allowed = parseCidrs(config().INTEGRATION_PRIVATE_CIDRS);
  const bad = ips.find((ip) => privateAddress(ip) && !allowedPrivate(ip, allowed));
  return bad ? `The address ${host} points to a private or internal network (${bad}). Calls go to public addresses only, or to the private ranges listed in INTEGRATION_PRIVATE_CIDRS.` : null;
}

/** What a call says of a redirect: never followed (it could lead anywhere, the metadata service included). */
export const redirected = (status: number) => `The provider answered with a redirect (HTTP ${status}). Calls never follow one: enter the address it points to, if it is the provider's.`;
