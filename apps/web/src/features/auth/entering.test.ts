import { describe, expect, it } from "vitest";
import { entersApp } from "./entering";

describe("entersApp", () => {
  it("is a document load into the app, and a client step within sign-in", () => {
    for (const next of ["/", "/users", "/users?status=active", "/login-history", "/me/security"]) expect(entersApp(next)).toBe(true);
    for (const next of ["/login", "/login/2fa", "/login/2fa?next=%2Fusers", "/login?next=%2F", "/login#x"]) expect(entersApp(next)).toBe(false);
  });
});
