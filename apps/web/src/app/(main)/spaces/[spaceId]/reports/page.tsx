import { notFound } from "next/navigation";
import { ReportsPage } from "@/features/reports/reports-page";
import { guardedTitle, openSpace, requirePagePermission } from "@/lib/server/page-guard";
import { Prefetch, reads, toSearch, type SearchParams } from "@/lib/server/prefetch";

type Params = Promise<{ spaceId: string }>;
export async function generateMetadata({ params }: { params: Params }) {
  const space = await openSpace((await params).spaceId);
  return guardedTitle(space?.can.includes("report.view") ? "Reports" : "Page not found");
}
export default async function Page({ params, searchParams }: { params: Params; searchParams: Promise<SearchParams> }) {
  await requirePagePermission(null);
  const { spaceId } = await params;
  if (!(await openSpace(spaceId))?.can.includes("report.view")) notFound();
  return <Prefetch reads={[reads.space(spaceId), reads.reportConfigurations(spaceId), reads.reportFiles(spaceId, toSearch(await searchParams))]}><ReportsPage key={spaceId} space={spaceId} /></Prefetch>;
}
