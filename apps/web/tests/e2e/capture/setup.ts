import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { sealData } from "iron-session";
import { AUTH_STATE, SCRATCH } from "../global-setup";

/** A real API session, with no sign-in mutation of the product fixture's dates or audit counts. */
export default async function setup() {
  mkdirSync(SCRATCH, { recursive: true });
  const tokenFile = path.join(SCRATCH, "capture-session.json");
  const { token } = JSON.parse(readFileSync(tokenFile, "utf8")) as { token: string };
  const value = await sealData({ token, csrf: "capture-csrf" }, { password: process.env.E2E_CAPTURE_SESSION_SECRET!, ttl: 0 });
  writeFileSync(AUTH_STATE, JSON.stringify({ cookies: [
    { name: "sk_session", value, domain: "localhost", path: "/", expires: -1, httpOnly: true, secure: false, sameSite: "Strict" },
  ], origins: [] }));
  rmSync(tokenFile);
}
