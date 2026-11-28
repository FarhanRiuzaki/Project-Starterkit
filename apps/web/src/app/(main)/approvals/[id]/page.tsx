import type { Metadata } from "next";
import { RequestPage } from "@/features/approvals/request-page";
import { guardedTitle, requirePagePermission } from "@/lib/server/page-guard";
import { Prefetch, reads } from "@/lib/server/prefetch";

export const generateMetadata = (): Promise<Metadata> => guardedTitle("Approval request");

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  await requirePagePermission(null);
  const { id } = await params;
  return <Prefetch reads={[reads.approvalRequest(id)]}><RequestPage id={id} /></Prefetch>;
}
