import { validDate } from "@starterkit/ui/lib/calendar";
import type { Transform } from "./contracts/mappings";
import type { DataField, DataValue } from "./data-fields";

const decimal = /^(-?)(\d+)(?:\.(\d+))?$/;
function checkScale(n: number) {
  if (!Number.isInteger(n) || n < 0 || n > 4) throw Error("Choose a currency exponent or decimal count from 0 to 4.");
}

/** Scale the absolute magnitude, rounding an exact half away from zero. */
function scale(magnitude: bigint, from: number, to: number) {
  if (from <= to) return magnitude * 10n ** BigInt(to - from);
  const divisor = 10n ** BigInt(from - to);
  return (magnitude + divisor / 2n) / divisor;
}

export function major(minor: string, exponent: number, decimals: number): string {
  checkScale(exponent);
  checkScale(decimals);
  if (!/^-?\d+$/.test(minor)) throw Error("Supply minor units as an integer string.");
  const negative = minor.startsWith("-");
  const absolute = scale(BigInt(negative ? minor.slice(1) : minor), exponent, decimals);
  const digits = absolute.toString().padStart(decimals + 1, "0");
  const sign = negative && absolute !== 0n ? "-" : "";
  return sign + (decimals ? digits.slice(0, -decimals) + "." + digits.slice(-decimals) : digits);
}

function money(value: DataValue, transform: Extract<Transform, { kind: "moneyMinor" | "moneyMajor" }>, meta?: DataField) {
  if (!meta?.money || !/^[A-Z]{3}$/.test(meta.money.currency)) throw Error("Choose a source with declared currency and exponent.");
  const { exponent } = meta.money;
  checkScale(exponent);
  if (value === null) return null;
  if (typeof value !== "string") throw Error("Supply exact money as a decimal or integer string.");
  if (transform.kind === "moneyMajor") return major(value, exponent, transform.decimals);
  const m = decimal.exec(value);
  if (!m) throw Error("Supply major units as a decimal string.");
  const frac = m[3] ?? "";
  // Only the first discarded digit affects half-up rounding.
  let magnitude = BigInt(m[2]! + frac.slice(0, exponent).padEnd(exponent, "0"));
  if ((frac[exponent] ?? "0") >= "5") magnitude++;
  return (m[1] && magnitude !== 0n ? "-" : "") + magnitude.toString();
}

const instant = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
function formatDate(value: string, t: Extract<Transform, { kind: "date" }>): string {
  const day = value.length === 10;
  if (!validDate(value.slice(0, 10)) || (!day && !instant.test(value))) {
    throw Error("Supply a calendar date or an ISO timestamp with a time zone.");
  }
  const formatter = new Intl.DateTimeFormat("en-GB", { timeZone: day ? "UTC" : t.timeZone, day: "2-digit", month: "2-digit", year: "numeric" });
  const timestamp = new Date(day ? value + "T00:00:00Z" : value);
  const parts = Object.fromEntries(formatter.formatToParts(timestamp).map(p => [p.type, p.value]));
  const month = t.pattern.includes("MMM")
    ? new Intl.DateTimeFormat("en-GB", { timeZone: day ? "UTC" : t.timeZone, month: "short" }).format(timestamp).slice(0, 3) : parts.month!;
  return t.pattern.replace("yyyy", parts.year!.padStart(4, "0")).replace(/MMM?/, month).replace("dd", parts.day!);
}

export function applyTransform(value: DataValue, transform: Transform, meta?: DataField): DataValue {
  if (transform.kind === "default") return value === null || typeof value === "string" && !value.trim() ? transform.value : value;
  if (transform.kind === "moneyMinor" || transform.kind === "moneyMajor") return money(value, transform, meta);
  if (value === null) return null;
  if (transform.kind === "abs") {
    if (typeof value === "number" && Number.isFinite(value)) return Math.abs(value);
    if (typeof value === "string" && decimal.test(value)) return value.replace(/^-/, "");
    throw Error("Absolute value requires a number or a decimal string.");
  }
  if (typeof value !== "string") throw Error("This transform requires a text value.");
  switch (transform.kind) {
    case "trim": return value.trim();
    case "upper": return value.toUpperCase();
    case "lower": return value.toLowerCase();
    case "date": return formatDate(value, transform);
    case "pad": {
      const fill = transform.fill.repeat(Math.max(0, transform.width - [...value].length));
      return transform.side === "left" ? fill + value : value + fill;
    }
    case "truncate": {
      const chars = [...value];
      return (transform.side === "left" ? chars.slice(-transform.width) : chars.slice(0, transform.width)).join("");
    }
  }
}
