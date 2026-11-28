// Where a connector may send a call (SSRF guard, DEC-053): the provider's address must resolve to public addresses
// only, so a connector's settings can't make this server call itself, the private network or the cloud metadata
// service. INTEGRATION_ALLOW_PRIVATE=true lifts it for a dev lab (refused in production, kernel/config.ts).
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
  const bad = ips.find(privateAddress);
  return bad ? `The address ${host} points to a private or internal network (${bad}). Calls go to public addresses only.` : null;
}

/** What a call says of a redirect: never followed (it could lead anywhere, the metadata service included). */
export const redirected = (status: number) => `The provider answered with a redirect (HTTP ${status}). Calls never follow one: enter the address it points to, if it is the provider's.`;
