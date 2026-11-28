import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { encryptionKey } from "./config";

const key = () => Buffer.from(encryptionKey(), "base64");
const b64u = (b: Buffer) => b.toString("base64url");

/** 32 random bytes, base64url: session, challenge, reset and OAuth state tokens. */
export const randomToken = (): string => b64u(randomBytes(32));

/** What the database stores in place of a token. */
export const hashToken = (t: string): Buffer => createHash("sha256").update(t).digest();

/**
 * AES-256-GCM with DATA_ENCRYPTION_KEY: `v2:<iv>:<tag>:<ciphertext>` (base64url, 12-byte IV, 16-byte tag), with `aad`
 * (where the value is stored: "totp:<user id>", "connector:<id>:<env>:secrets") as associated data, so a value copied
 * to another row or column fails to decrypt there.
 */
export function encryptSecret(plain: string, aad: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  c.setAAD(Buffer.from(aad, "utf8"));
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v2:${b64u(iv)}:${b64u(c.getAuthTag())}:${b64u(ct)}`;
}

/**
 * The plain text of `encryptSecret` stored under `aad`; throws on another format or version, a wrong key, another
 * `aad` or any change. `v1:` (written before associated data) decrypts without it; it is rewritten as `v2:` when its
 * owner next writes the value.
 */
export function decryptSecret(enc: string, aad: string): string {
  const parts = enc.split(":");
  if (parts.length !== 4 || (parts[0] !== "v1" && parts[0] !== "v2")) throw new Error("unknown secret format");
  const [iv, tag, ct] = parts.slice(1).map((p) => Buffer.from(p, "base64url")) as [Buffer, Buffer, Buffer];
  const d = createDecipheriv("aes-256-gcm", key(), iv, { authTagLength: 16 });
  if (parts[0] === "v2") d.setAAD(Buffer.from(aad, "utf8"));
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString("utf8");
}

/** Where a user's TOTP secret (and the pending one that becomes it) is stored: the AAD of its ciphertext. */
export const totpAad = (userId: string) => `totp:${userId}`;

/** Constant-time string equality (compared as SHA-256 digests, so lengths may differ). */
export const safeEqual = (a: string, b: string): boolean => timingSafeEqual(hashToken(a), hashToken(b));
