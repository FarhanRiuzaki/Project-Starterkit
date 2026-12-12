import { notFound } from "next/navigation";
import { ReportPage } from "@/features/reports/report-page";
import { guardedTitle, openSpace, requirePagePermission } from "@/lib/server/page-guard";
import { Prefetch, reads } from "@/lib/server/prefetch";

type Params = Promise<{ spaceId: string; id: string }>;
export async function generateMetadata({ params }: { params: Params }) {
  const space = await openSpace((await params).spaceId);
  return guardedTitle(space?.can.includes("report.view") ? "Report file" : "Page not found");
}
export default async function Page({ params }: { params: Params }) {
  await requirePagePermission(null);
  const { spaceId, id } = await params;
  if (!(await openSpace(spaceId))?.can.includes("report.view")) notFound();
  return <Prefetch reads={[reads.space(spaceId), reads.reportFile(spaceId, id)]}><ReportPage key={spaceId} space={spaceId} id={id} /></Prefetch>;
}
