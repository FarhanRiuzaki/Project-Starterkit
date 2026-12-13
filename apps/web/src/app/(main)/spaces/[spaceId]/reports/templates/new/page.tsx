import { notFound } from "next/navigation";
import { NewDesignPage } from "@/features/reports/new-design-page";
import { guardedTitle, openSpace, requirePagePermission } from "@/lib/server/page-guard";
import { Prefetch, reads } from "@/lib/server/prefetch";

type Params = Promise<{ spaceId: string }>;

async function mayCreate(id: string) {
  const space = await openSpace(id);
  return space?.status === "active" && space.can.includes("report.edit") && space.can.includes("report.view");
}

export async function generateMetadata({ params }: { params: Params }) {
  return guardedTitle(await mayCreate((await params).spaceId) ? "New report design" : "Page not found");
}

export default async function Page({ params }: { params: Params }) {
  await requirePagePermission(null);
  const { spaceId } = await params;
  if (!await mayCreate(spaceId)) notFound();
  return <Prefetch reads={[reads.space(spaceId), reads.reportDatasets(spaceId)]}><NewDesignPage key={spaceId} space={spaceId} /></Prefetch>;
}
