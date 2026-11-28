import type { Metadata } from "next";
import { LibraryPage } from "@/features/approvals/library-page";
import { guardedTitle, requirePagePermission } from "@/lib/server/page-guard";
import { Prefetch, reads, type SearchParams, toSearch } from "@/lib/server/prefetch";

export const generateMetadata = (): Promise<Metadata> => guardedTitle("Workflows");

export default async function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requirePagePermission("workflow.view");
  return <Prefetch reads={[reads.workflows(toSearch(await searchParams))]}><LibraryPage /></Prefetch>;
}
