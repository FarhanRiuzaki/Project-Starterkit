import type { Metadata } from "next";
import { ApprovalsPage } from "@/features/approvals/approvals-page";
import { guardedTitle, requirePagePermission } from "@/lib/server/page-guard";
import { Prefetch, reads, type SearchParams, toSearch } from "@/lib/server/prefetch";

export const generateMetadata = (): Promise<Metadata> => guardedTitle("Approvals");

export default async function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requirePagePermission(null);
  return <Prefetch reads={[reads.approvals(toSearch(await searchParams))]}><ApprovalsPage /></Prefetch>;
}
