import { notFound, redirect } from "next/navigation";
import { BindingsPage } from "@/features/integrations/bindings-page";
import { openSpace, guardedTitle, requirePagePermission } from "@/lib/server/page-guard";
import { Prefetch, reads, toSearch, type SearchParams } from "@/lib/server/prefetch";
import { mappingHref } from "@/lib/shared/queries";

type Params = Promise<{ spaceId: string }>;
export async function generateMetadata({ params }: { params: Params }) {
  const space = await openSpace((await params).spaceId.toLowerCase());
  return guardedTitle(space?.can.includes("member.manage") ? "Connector bindings" : "Page not found");
}
export default async function Page({ params, searchParams }: { params: Params; searchParams: Promise<SearchParams> }) {
  await requirePagePermission("integration.manage");
  const raw = await params,
    sp = toSearch(await searchParams);
  const spaceId = raw.spaceId.toLowerCase();
  if (!(await openSpace(spaceId))?.can.includes("member.manage")) notFound();
  if (raw.spaceId !== spaceId) redirect(`${mappingHref(spaceId)}/bindings${sp.size ? "?" + sp : ""}`);

  return (
    <Prefetch reads={[reads.space(spaceId), reads.adminBindings(spaceId, sp)]}>
      <BindingsPage key={spaceId} space={spaceId} />
    </Prefetch>
  );
}
