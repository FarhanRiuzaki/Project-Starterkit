import { describe, expect, it } from "bun:test";
import { retryAt, smtpFailure, nextAllowedAt } from "../../rules";

describe("notification delivery rules", () => {
  it("never retries an ambiguous SMTP DATA failure blindly", () => {
    expect(smtpFailure({ code: "ETIMEDOUT", command: "DATA" })).toBe("unknown");
    expect(smtpFailure({ code: "ECONNECTION", command: "CONN" })).toBe("retry");
    expect(smtpFailure({ responseCode: 450 })).toBe("retry");
    expect(smtpFailure({ responseCode: 550 })).toBe("failed");
    expect(smtpFailure(new Error("private provider text"))).toBe("unknown");
  });
  it("bounds exponential jitter and exhausts the actual outbound attempt budget", () => {
    const now = new Date("2026-12-06T00:00:00Z");
    expect(retryAt(1, now, () => 0.5)?.getTime()).toBe(now.getTime() + 15000);
    expect(retryAt(7, now, () => 1)?.getTime()).toBeLessThanOrEqual(now.getTime() + 1800000);
    expect(retryAt(8, now)).toBeNull();
  });
  it("quiet hours cross midnight in the recipient's timezone", () => {
    const p = { quietStart: "22:00", quietEnd: "07:00", timeZone: "Asia/Jakarta" };
    expect(nextAllowedAt(p, new Date("2026-12-06T16:00:00Z")).toISOString()).toBe("2026-12-07T00:00:00.000Z");
    expect(nextAllowedAt(p, new Date("2026-12-06T01:00:00Z")).toISOString()).toBe("2026-12-06T01:00:00.000Z");
  });
  it("quiet hours follow daylight saving rather than adding a fixed UTC offset", () => {
    expect(nextAllowedAt({ quietStart: "22:00", quietEnd: "07:00", timeZone: "America/New_York" }, new Date("2026-03-08T06:30:00Z")).toISOString()).toBe("2026-03-08T11:00:00.000Z");
  });
});
