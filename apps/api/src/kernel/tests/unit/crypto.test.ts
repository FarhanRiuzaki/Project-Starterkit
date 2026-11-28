import { createCipheriv, randomBytes } from "node:crypto";
import { describe, expect, it } from "bun:test";
import { encryptionKey } from "../../config";
import { decryptSecret, encryptSecret, hashToken, randomToken, safeEqual } from "../../crypto";

/** A ciphertext as the first release wrote it: `v1:`, no associated data. */
function v1(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", Buffer.from(encryptionKey(), "base64"), iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v1:${iv.toString("base64url")}:${c.getAuthTag().toString("base64url")}:${ct.toString("base64url")}`;
}

describe("crypto", () => {
  it("round-trips a secret bound to where it is stored (v2, AAD)", () => {
    const enc = encryptSecret("JBSWY3DPEHPK3PXP", "totp:u1");
    expect(enc).toMatch(/^v2:[\w-]{16}:[\w-]{22}:[\w-]+$/);
    expect(enc).not.toContain("JBSWY3DPEHPK3PXP");
    expect(encryptSecret("JBSWY3DPEHPK3PXP", "totp:u1")).not.toBe(enc); // fresh IV each time
    expect(decryptSecret(enc, "totp:u1")).toBe("JBSWY3DPEHPK3PXP");
  });

  it("a value moved to another row (another AAD) fails to decrypt", () => {
    const enc = encryptSecret("s3cret", "connector:c1:prod:secrets");
    expect(() => decryptSecret(enc, "connector:c1:dev:secrets")).toThrow();
    expect(() => decryptSecret(enc, "connector:c2:prod:secrets")).toThrow();
  });

  it("a v1 value (written before AAD) still decrypts, whatever the AAD", () => {
    expect(decryptSecret(v1("old"), "totp:u1")).toBe("old");
  });

  it("a tampered ciphertext throws", () => {
    const [v, iv, tag, ct] = encryptSecret("JBSWY3DPEHPK3PXP", "a").split(":") as [string, string, string, string];
    const flipped = Buffer.from(ct, "base64url");
    flipped[0]! ^= 1;
    expect(() => decryptSecret([v, iv, tag, flipped.toString("base64url")].join(":"), "a")).toThrow();
    expect(() => decryptSecret([v, iv, tag.slice(0, 8), ct].join(":"), "a")).toThrow(); // truncated tag
  });

  it("unknown version throws", () => {
    const enc = encryptSecret("x", "a");
    expect(() => decryptSecret(enc.replace(/^v2:/, "v3:"), "a")).toThrow();
    expect(() => decryptSecret("JBSWY3DPEHPK3PXP", "a")).toThrow();
  });

  it("tokens are 32 random bytes, hashed with SHA-256; safeEqual compares", () => {
    const t = randomToken();
    expect(Buffer.from(t, "base64url")).toHaveLength(32);
    expect(randomToken()).not.toBe(t);
    expect(hashToken(t)).toHaveLength(32);
    expect(hashToken(t).equals(hashToken(t))).toBe(true);
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});
