import { notFound } from "next/navigation";
import { TemplatesPage } from "@/features/reports/templates-page";
import { guardedTitle, openSpace, requirePagePermission } from "@/lib/server/page-guard";
import { Prefetch, reads, toSearch, type SearchParams } from "@/lib/server/prefetch";

type Params = Promise<{ spaceId: string }>;
export async function generateMetadata({ params }: { params: Params }) {
  const space = await openSpace((await params).spaceId);
  return guardedTitle(space?.can.includes("report.view") ? "Report templates" : "Page not found");
}
export default async function Page({ params, searchParams }: { params: Params; searchParams: Promise<SearchParams> }) {
  await requirePagePermission(null);
  const { spaceId } = await params;
  if (!(await openSpace(spaceId))?.can.includes("report.view")) notFound();
  return <Prefetch reads={[reads.space(spaceId), reads.reportTemplates(spaceId, toSearch(await searchParams)), reads.reportDatasets(spaceId)]}><TemplatesPage key={spaceId} space={spaceId} /></Prefetch>;
}
