import { z } from "zod";
import { reportConfig } from "../../kernel/config";
import { reportVolume } from "./volume";

const status = z.object({
  storage: z.uuid().nullable(),
  generate: z.boolean(),
  deliver: z.boolean(),
  checkDelivery: z.boolean(),
});
export type ReportCapabilities = z.infer<typeof status>;
export type ReportAction = "generate" | "deliver" | "checkDelivery";

/** Private server configuration only. Neither a request nor a destination can choose the probe URL. */
export async function reportActionAvailable(action: ReportAction): Promise<boolean> {
  try {
    const origin = new URL(reportConfig().REPORT_WORKER_ORIGIN ?? "http://127.0.0.1:4100");
    if (!["http:", "https:"].includes(origin.protocol) || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) return false;
    const volume = action === "checkDelivery" ? null : await reportVolume(action === "generate");
    if (!volume && action !== "checkDelivery") return false;
    const response = await fetch(new URL("/healthz", origin), { redirect: "error", signal: AbortSignal.timeout(1000) });
    if (!response.ok) { await response.body?.cancel(); return false; }
    const parsed = status.safeParse((await response.json() as { reports?: unknown }).reports);
    return parsed.success && parsed.data[action] && (action === "checkDelivery" || volume?.id === parsed.data.storage);
  } catch { return false; }
}
