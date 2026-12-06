import { NOTIFICATION_EMAIL_ATTEMPTS } from "@starterkit/shared/notifications";

/** Only definite pre-submission or explicit transient rejections can be retried without duplicate SMTP delivery. */
export function smtpFailure(error: unknown): "retry" | "unknown" | "failed" {
  const e = error as { responseCode?: number; code?: string; command?: string } | null;
  if (e?.responseCode && e.responseCode >= 500) return "failed";
  if (e?.responseCode && e.responseCode >= 400) return "retry";
  if (["CONN", "EHLO", "HELO", "STARTTLS", "AUTH", "MAIL FROM", "RCPT TO"].includes(e?.command ?? "")) return "retry";
  if (e?.code === "EDNS") return "retry";
  return "unknown";
}
export function retryAt(attempt: number, now = new Date(), random = Math.random): Date | null {
  return attempt >= NOTIFICATION_EMAIL_ATTEMPTS ? null : new Date(now.getTime() + Math.max(1000, Math.min(1_800_000, 30_000 * 2 ** (attempt - 1)) * random()));
}
/** Minute-wise UTC search handles missing/repeated local times at DST transitions; bounded to two days. */
export function nextAllowedAt(p: { quietStart: string | null; quietEnd: string | null; timeZone: string }, now = new Date()): Date {
  if (!p.quietStart || !p.quietEnd || p.quietStart === p.quietEnd) return now;
  const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: p.timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const quiet = (d: Date) => { const time = fmt.format(d); return p.quietStart! < p.quietEnd! ? time >= p.quietStart! && time < p.quietEnd! : time >= p.quietStart! || time < p.quietEnd!; };
  if (!quiet(now)) return now;
  for (let at = Math.floor(now.getTime() / 60_000) * 60_000 + 60_000; at <= now.getTime() + 172_800_000; at += 60_000) if (!quiet(new Date(at))) return new Date(at);
  throw new Error("Quiet hours have no end within two days");
}
