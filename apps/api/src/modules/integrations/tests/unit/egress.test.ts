// Which addresses a connector may call (SSRF): public only, unless INTEGRATION_ALLOW_PRIVATE (dev labs).
import { describe, expect, it } from "bun:test";
import { allowedPrivate, parseCidrs, privateAddress } from "../../egress";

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
