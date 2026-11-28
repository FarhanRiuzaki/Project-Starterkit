import type { Metadata } from "next";
import { WaitingForMe } from "@/features/approvals/waiting-for-me";
import { DashboardPage } from "@/features/dashboard/dashboard-page";
import { requirePagePermission } from "@/lib/server/page-guard";
import { Prefetch, reads, toSearch, type SearchParams } from "@/lib/server/prefetch";

export const metadata: Metadata = { title: "Dashboard" };

/**
 * Any signed-in user (the layout checks the session); audit-derived parts depend on audit.view server-side. Waiting for
 * me is the inbox's own read, authorized by the API for whoever asks (any signed-in user, like the queue).
 */
export default async function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  // the layout's guard runs beside this page, not before it: guard here too, so a session sent elsewhere (a password
  // an admin set) starts no read (authContext is read once per request, so this costs no extra call)
  await requirePagePermission(null);
  return <Prefetch reads={[reads.dashboard(toSearch(await searchParams)), reads.waitingForMe()]}><DashboardPage attention={<WaitingForMe />} /></Prefetch>;
}
