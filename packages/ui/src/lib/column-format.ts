import { appDate, appDayStart, formatDate, formatDecimal } from "./format";

export const DATE_PATTERNS = ["dd MMM yyyy", "yyyy-MM-dd", "dd/MM/yyyy", "dd-MM-yyyy", "MM/dd/yyyy", "yyyyMMdd", "ddMMyyyy"] as const;
export const MAX_COLUMN_DECIMALS = 6;
export type DatePattern = (typeof DATE_PATTERNS)[number];
export type ColumnSample = string | number | boolean | null;
export type ColumnFormat =
  | { kind: "text"; case: "as_is" | "upper" | "lower" }
  | { kind: "number"; decimals: number; thousands: "," | "." | "none"; negative: "minus" | "paren" | "trailing"; prefix: string; suffix: string }
  | { kind: "date"; pattern: DatePattern };

export const DEFAULT_COLUMN_FORMATS = {
  text: { kind: "text", case: "as_is" },
  number: { kind: "number", decimals: 0, thousands: ",", negative: "minus", prefix: "", suffix: "" },
  date: { kind: "date", pattern: "dd MMM yyyy" },
} as const satisfies { [K in ColumnFormat["kind"]]: Extract<ColumnFormat, { kind: K }> };

function displayNumber(sample: Exclude<ColumnSample, null>, format: Extract<ColumnFormat, { kind: "number" }>): string {
  const raw = String(sample);
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(raw.trim())) return raw;
  const numeric = Number(sample);
  if (!Number.isFinite(numeric)) return raw;
  const decimals = Number.isFinite(format.decimals) ? format.decimals : DEFAULT_COLUMN_FORMATS.number.decimals;
  const digits = formatDecimal(Math.abs(numeric), decimals, true);
  const [whole, fraction] = digits.split(".");
  const grouped = whole!.replaceAll(",", format.thousands === "none" ? "" : format.thousands);
  const point = format.thousands === "." ? "," : ".";
  const body = `${format.prefix}${grouped}${fraction ? point + fraction : ""}${format.suffix}`;
  if (numeric >= 0 || !/[1-9]/.test(digits)) return body;
  if (format.negative === "paren") return `(${body})`;
  return format.negative === "trailing" ? `${body}-` : `-${body}`;
}

function displayDate(sample: Exclude<ColumnSample, null>, pattern: DatePattern): string {
  const raw = String(sample);
  const inputDay = /^\d{4}-\d{2}-\d{2}/.exec(raw)?.[0];
  if (!inputDay) return raw;
  const start = appDayStart(inputDay);
  if (!Number.isFinite(start) || appDate(start) !== inputDay) return raw;

  // Date-only values describe a calendar day. Timestamp strings carry a zone so the app's day is unambiguous.
  const timestamp = /T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw) ? Date.parse(raw) : NaN;
  const day = raw === inputDay ? inputDay : Number.isFinite(timestamp) ? appDate(timestamp) : "";
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!parts) return raw;
  const [, yyyy, MM, dd] = parts;
  if (pattern === "dd MMM yyyy") {
    const month = formatDate(appDayStart(day)).split(" ")[1];
    return `${dd} ${month} ${yyyy}`;
  }
  return pattern.replace("yyyy", yyyy!).replace("MM", MM!).replace("dd", dd!);
}

/** The same display value for previews and output. Values the selected format cannot parse retain their original text. */
export function formatColumnValue(sample: ColumnSample, format: ColumnFormat): string {
  if (sample === null || sample === "") return "";
  if (format.kind === "number") return displayNumber(sample, format);
  if (format.kind === "date") return displayDate(sample, format.pattern);
  const raw = String(sample);
  if (format.case === "upper") return raw.toUpperCase();
  return format.case === "lower" ? raw.toLowerCase() : raw;
}
