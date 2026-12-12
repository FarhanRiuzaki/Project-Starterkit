// Which addresses a connector may call (SSRF): public only, unless INTEGRATION_ALLOW_PRIVATE (dev labs).
import { describe, expect, it } from "bun:test";
import { egressConfig } from "../../../../kernel/config";
import { allowedPrivate, egressCheck, parseCidrs, pinned, privateAddress } from "../../egress";

describe("privateAddress", () => {
  it.each([
    "127.0.0.1", "127.255.0.9", "10.0.0.8", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255",
    "::", "::1", "fe80::1", "fd00::1", "fc00::1", "fd00:ec2::254", "ff02::1", "::ffff:127.0.0.1", "::ffff:a9fe:a9fe", "64:ff9b::a9fe:a9fe",
  ])("%s is private or internal", (ip) => {
    expect(privateAddress(ip)).toBe(true);
  });

  it.each(["93.184.216.34", "8.8.8.8", "172.32.0.1", "100.128.0.1", "2606:4700::1111", "2001:4860:4860::8888", "::ffff:8.8.8.8"])("%s is public", (ip) => {
    expect(privateAddress(ip)).toBe(false);
  });

  it("what isn't an address counts as private (refused)", () => {
    expect(privateAddress("not-an-ip")).toBe(true);
  });
});

describe("INTEGRATION_PRIVATE_CIDRS: internal providers allowed by an explicit list (a bank's Open API on its own network)", () => {
  it("parses IPv4 CIDRs and refuses anything else", () => {
    expect(parseCidrs("10.20.0.0/16, 192.168.5.10/32")).toEqual([["10.20.0.0", 16], ["192.168.5.10", 32]]);
    expect(parseCidrs("")).toEqual([]);
    expect(() => parseCidrs("10.0.0.0")).toThrow();
    expect(() => parseCidrs("10.0.0.0/33")).toThrow();
    expect(() => parseCidrs("example.com/8")).toThrow();
  });
  it("lets a listed private address through; the loopback and the metadata range never", () => {
    const list = parseCidrs("10.20.0.0/16,169.254.0.0/16,127.0.0.0/8");
    expect(allowedPrivate("10.20.3.4", list)).toBe(true);
    expect(allowedPrivate("10.21.3.4", list)).toBe(false);
    expect(allowedPrivate("169.254.169.254", list)).toBe(false);
    expect(allowedPrivate("127.0.0.1", list)).toBe(false);
    expect(allowedPrivate("fd00::1", list)).toBe(false);
  });
});

describe("pinned: the call goes to the address that was checked (DNS rebinding)", () => {
  it("sends to the IP, keeps the name in Host, the TLS server name and the certificate check", () => {
    const [url, init] = pinned("https://api.example.com:8443/v1/x?a=1", "93.184.216.34", { method: "POST", headers: { "Content-Type": "application/json" }, tls: { ca: ["CA"] } });
    expect(url).toBe("https://93.184.216.34:8443/v1/x?a=1");
    expect(new Headers(init.headers).get("host")).toBe("api.example.com:8443");
    expect(init.tls).toMatchObject({ ca: ["CA"], serverName: "api.example.com" });
    // a certificate for another name is refused, one for the provider's name passes
    const cert = (cn: string) => ({ subject: { CN: cn }, subjectaltname: `DNS:${cn}` }) as never;
    expect(init.tls!.checkServerIdentity!("93.184.216.34", cert("evil.test"))).toBeInstanceOf(Error);
    expect(init.tls!.checkServerIdentity!("93.184.216.34", cert("api.example.com"))).toBeUndefined();
  });
  it("keeps a Host the environment sets, brackets an IPv6 address, and leaves the call alone without an address", () => {
    const [url, init] = pinned("https://api.example.com/x", "2606:4700::1111", { headers: { Host: "gateway.bank.test" } });
    expect(url).toBe("https://[2606:4700::1111]/x");
    expect(new Headers(init.headers).get("host")).toBe("gateway.bank.test");
    const plain = { method: "GET" };
    expect(pinned("https://1.1.1.1/x", null, plain)).toEqual(["https://1.1.1.1/x", plain]);
  });
});

describe("egressCheck", () => {
  const withPrivate = async (on: boolean, fn: () => Promise<void>) => {
    const c = egressConfig();
    const was = c.INTEGRATION_ALLOW_PRIVATE;
    c.INTEGRATION_ALLOW_PRIVATE = on;
    try { await fn(); } finally { c.INTEGRATION_ALLOW_PRIVATE = was; }
  };
  it("refuses a private address, before or after DNS, and pins nothing for one given as an IP", () => withPrivate(false, async () => {
    expect((await egressCheck("https://169.254.169.254")).problem).toContain("private or internal network");
    expect((await egressCheck("https://localhost:1")).problem).toContain("private or internal network");
    expect(await egressCheck("https://8.8.8.8")).toEqual({ problem: null, ip: null });
  }));
  it("returns the resolved address the call is pinned to", () => withPrivate(true, async () => {
    expect((await egressCheck("https://localhost:1")).ip).toMatch(/^(127\.0\.0\.1|::1)$/);
  }));
});

it("enforces the explicit CIDR allow-list before any literal-address transport", async () => {
  const c = egressConfig(),
    before = { ...c };
  try {
    c.INTEGRATION_ALLOW_PRIVATE = false;
    c.INTEGRATION_PRIVATE_CIDRS = "";
    expect((await egressCheck("https://10.20.3.4")).problem).toBeTruthy();
    c.INTEGRATION_PRIVATE_CIDRS = "10.20.0.0/16,127.0.0.0/8,169.254.0.0/16";
    expect((await egressCheck("https://10.20.3.4")).problem).toBeNull();
    for (const host of ["127.0.0.1", "169.254.169.254"])
      expect((await egressCheck("https://" + host)).problem).toContain(
        "private or internal network",
      );
  } finally {
    Object.assign(c, before);
  }
});
