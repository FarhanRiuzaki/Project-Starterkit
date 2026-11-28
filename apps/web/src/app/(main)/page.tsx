import type { Metadata } from "next";
import { WaitingForMe } from "@/features/approvals/waiting-for-me";
import { DashboardPage } from "@/features/dashboard/dashboard-page";
import { Prefetch, reads, toSearch, type SearchParams } from "@/lib/server/prefetch";

export const metadata: Metadata = { title: "Dashboard" };

/**
 * Any signed-in user (the layout checks the session); audit-derived parts depend on audit.view server-side. Waiting for
 * me is the inbox's own read, authorized by the API for whoever asks (any signed-in user, like the queue).
 */
export default async function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return <Prefetch reads={[reads.dashboard(toSearch(await searchParams)), reads.waitingForMe()]}><DashboardPage attention={<WaitingForMe />} /></Prefetch>;
}
