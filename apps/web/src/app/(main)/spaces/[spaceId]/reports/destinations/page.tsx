import { notFound } from "next/navigation";
import { DestinationsPage } from "@/features/reports/destinations-page";
import { guardedTitle, openSpace, requirePagePermission } from "@/lib/server/page-guard";
import { Prefetch, reads, toSearch, type SearchParams } from "@/lib/server/prefetch";

type Params = Promise<{ spaceId: string }>;
export async function generateMetadata({ params }: { params: Params }) {
  const space = await openSpace((await params).spaceId);
  return guardedTitle(space?.can.includes("report.destination_manage") ? "Report destinations" : "Page not found");
}
export default async function Page({ params, searchParams }: { params: Params; searchParams: Promise<SearchParams> }) {
  await requirePagePermission("integration.manage");
  const { spaceId } = await params;
  if (!(await openSpace(spaceId))?.can.includes("report.destination_manage")) notFound();
  return <Prefetch reads={[reads.space(spaceId), reads.reportDestinations(spaceId, toSearch(await searchParams))]}><DestinationsPage key={spaceId} space={spaceId} /></Prefetch>;
}
