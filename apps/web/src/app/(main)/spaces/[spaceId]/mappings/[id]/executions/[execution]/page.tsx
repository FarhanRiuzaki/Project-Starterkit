import { notFound, redirect } from "next/navigation";
import { ExecutionPage } from "@/features/mappings/execution-page";
import { openSpace, guardedTitle, requirePagePermission } from "@/lib/server/page-guard";
import { Prefetch, reads, toSearch, type SearchParams } from "@/lib/server/prefetch";
import { mappingHref, mappingRead, mappingRoot } from "@/lib/shared/queries";

type Params = Promise<{ spaceId: string; id: string; execution: string }>;
export async function generateMetadata({ params }: { params: Params }) {
  const space = await openSpace((await params).spaceId.toLowerCase());
  return guardedTitle(space?.can.includes("mapping.view") ? "Mapping execution" : "Page not found");
}
export default async function Page({ params, searchParams }: { params: Params; searchParams: Promise<SearchParams> }) {
  await requirePagePermission(null);
  const raw = await params,
    sp = toSearch(await searchParams);
  const spaceId = raw.spaceId.toLowerCase(),
    id = raw.id.toLowerCase(),
    execution = raw.execution.toLowerCase();
  if (!(await openSpace(spaceId))?.can.includes("mapping.view")) notFound();
  if (raw.spaceId !== spaceId || raw.id !== id || raw.execution !== execution)
    redirect(
      `${mappingHref(spaceId)}/${encodeURIComponent(id)}/executions/${encodeURIComponent(execution)}${sp.size ? "?" + sp : ""}`,
    );
  const base = `${mappingRoot(spaceId)}/${encodeURIComponent(id)}`;
  return (
    <Prefetch reads={[reads.space(spaceId), mappingRead(`${base}/executions/${execution}`)]}>
      <ExecutionPage key={execution} space={spaceId} id={id} execution={execution} />
    </Prefetch>
  );
}
