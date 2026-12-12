import { notFound, redirect } from "next/navigation";
import { MappingEditor } from "@/features/mappings/mapping-editor";
import { openSpace, guardedTitle, requirePagePermission } from "@/lib/server/page-guard";
import { Prefetch, reads, toSearch, type SearchParams } from "@/lib/server/prefetch";
import {
  mappingHref,
  mappingRead,
  mappingRoot,
  catalogRead,
  bindingPath,
  MAPPINGS_KEY,
} from "@/lib/shared/queries";

type Params = Promise<{ spaceId: string; id: string; versionId: string }>;
export async function generateMetadata({ params }: { params: Params }) {
  const space = await openSpace((await params).spaceId.toLowerCase());
  return guardedTitle(space?.can.includes("mapping.view") ? "Mapping editor" : "Page not found");
}
export default async function Page({ params, searchParams }: { params: Params; searchParams: Promise<SearchParams> }) {
  await requirePagePermission(null);
  const raw = await params,
    sp = toSearch(await searchParams);
  const spaceId = raw.spaceId.toLowerCase(),
    id = raw.id.toLowerCase(),
    versionId = raw.versionId.toLowerCase();
  if (!(await openSpace(spaceId))?.can.includes("mapping.view")) notFound();
  if (raw.spaceId !== spaceId || raw.id !== id || raw.versionId !== versionId)
    redirect(
      `${mappingHref(spaceId)}/${encodeURIComponent(id)}/versions/${encodeURIComponent(versionId)}${sp.size ? "?" + sp : ""}`,
    );
  const base = `${mappingRoot(spaceId)}/${encodeURIComponent(id)}`;
  return (
    <Prefetch
      reads={[
        reads.space(spaceId),
        catalogRead(MAPPINGS_KEY, mappingRoot(spaceId) + "/sources"),
        catalogRead(MAPPINGS_KEY, bindingPath(spaceId)),
        mappingRead(base),
        mappingRead(`${base}/versions/${versionId}`),
      ]}
    >
      <MappingEditor key={versionId} space={spaceId} id={id} versionId={versionId} />
    </Prefetch>
  );
}
