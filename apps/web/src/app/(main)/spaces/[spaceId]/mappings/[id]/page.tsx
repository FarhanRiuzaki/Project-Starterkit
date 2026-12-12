import { notFound, redirect } from "next/navigation";
import { MappingDetail } from "@/features/mappings/mapping-detail";
import { openSpace, guardedTitle, requirePagePermission } from "@/lib/server/page-guard";
import { Prefetch, reads, toSearch, type SearchParams } from "@/lib/server/prefetch";
import { mappingHref, mappingRead, mappingRoot } from "@/lib/shared/queries";

type Params = Promise<{ spaceId: string; id: string }>;
export async function generateMetadata({ params }: { params: Params }) {
  const space = await openSpace((await params).spaceId.toLowerCase());
  return guardedTitle(space?.can.includes("mapping.view") ? "Mapping" : "Page not found");
}
export default async function Page({ params, searchParams }: { params: Params; searchParams: Promise<SearchParams> }) {
  await requirePagePermission(null);
  const raw = await params,
    sp = toSearch(await searchParams);
  const spaceId = raw.spaceId.toLowerCase(),
    id = raw.id.toLowerCase();
  if (!(await openSpace(spaceId))?.can.includes("mapping.view")) notFound();
  if (raw.spaceId !== spaceId || raw.id !== id)
    redirect(`${mappingHref(spaceId)}/${encodeURIComponent(id)}${sp.size ? "?" + sp : ""}`);
  const base = `${mappingRoot(spaceId)}/${encodeURIComponent(id)}`;
  return (
    <Prefetch reads={[reads.space(spaceId), mappingRead(base), reads.mappingExecutions(spaceId, id, sp)]}>
      <MappingDetail key={id} space={spaceId} id={id} />
    </Prefetch>
  );
}
