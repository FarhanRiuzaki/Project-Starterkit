import { notFound } from "next/navigation";
import { ReportPage } from "@/features/reports/report-page";
import { guardedTitle, openSpace, requirePagePermission } from "@/lib/server/page-guard";
import { Prefetch, reads, toSearch, type SearchParams } from "@/lib/server/prefetch";

type Params = Promise<{ spaceId: string; id: string }>;
export async function generateMetadata({ params }: { params: Params }) {
  const space = await openSpace((await params).spaceId);
  return guardedTitle(space?.can.includes("report.view") ? "Report file" : "Page not found");
}
export default async function Page({ params,searchParams }: { params: Params; searchParams:Promise<SearchParams> }) {
  await requirePagePermission(null);
  const { spaceId, id } = await params;
  const space = await openSpace(spaceId);
  if (!space?.can.includes("report.view")) notFound();
  const delivery = space.status === "active" && space.can.includes("report.deliver") && space.can.includes("report.download")
    ? [reads.reportSends(spaceId,id,toSearch(await searchParams))] : [];
  return <Prefetch reads={[reads.space(spaceId), reads.reportFile(spaceId, id), ...delivery]}><ReportPage key={spaceId} space={spaceId} id={id} /></Prefetch>;
}
