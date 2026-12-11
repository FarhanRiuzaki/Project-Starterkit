import { describe, expect, it } from "vitest";
import { DEFAULT_COLUMN_FORMATS, formatColumnValue } from "./column-format";

describe("column formatting", () => {
  it("formats decimal punctuation, affixes and negative notation together", () => {
    expect(formatColumnValue(-1234.5, {
      kind: "number", decimals: 2, thousands: ".", negative: "paren", prefix: "USD ", suffix: " total",
    })).toBe("(USD 1.234,50 total)");
  });

  it("handles finite numeric strings without treating booleans, blanks or hex as numbers", () => {
    const format = { ...DEFAULT_COLUMN_FORMATS.number, decimals: 2 };
    expect(formatColumnValue("1200", format)).toBe("1,200.00");
    expect(formatColumnValue(true, format)).toBe("true");
    expect(formatColumnValue("", format)).toBe("");
    expect(formatColumnValue("  ", format)).toBe("  ");
    expect(formatColumnValue("0x12", format)).toBe("0x12");
    expect(formatColumnValue(null, format)).toBe("");
  });

  it("uses the default when a caller supplies a non-finite decimal count", () => {
    expect(formatColumnValue(1234.5, { ...DEFAULT_COLUMN_FORMATS.number, decimals: NaN })).toBe("1,235");
  });

  it("does not show a sign for a value that rounds to zero", () => {
    expect(formatColumnValue(-0.004, { ...DEFAULT_COLUMN_FORMATS.number, decimals: 2, negative: "trailing" })).toBe("0.00");
  });

  it("formats a date-only value and a timestamp in the application zone", () => {
    expect(formatColumnValue("2026-09-05", DEFAULT_COLUMN_FORMATS.date)).toBe("05 Sep 2026");
    expect(formatColumnValue("2026-11-05T19:00:00Z", DEFAULT_COLUMN_FORMATS.date)).toBe("06 Nov 2026");
  });

  it("retains invalid dates as entered, including timestamps", () => {
    expect(formatColumnValue("2026-02-30", DEFAULT_COLUMN_FORMATS.date)).toBe("2026-02-30");
    expect(formatColumnValue("2026-02-30T00:00:00Z", DEFAULT_COLUMN_FORMATS.date)).toBe("2026-02-30T00:00:00Z");
  });
});
