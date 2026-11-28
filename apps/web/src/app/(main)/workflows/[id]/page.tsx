import type { Metadata } from "next";
import { LibraryEditor } from "@/features/approvals/library-editor";
import { guardedTitle, requirePagePermission } from "@/lib/server/page-guard";
import { Prefetch, reads } from "@/lib/server/prefetch";

export const generateMetadata = (): Promise<Metadata> => guardedTitle("Workflow");

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  await requirePagePermission("workflow.view");
  const { id } = await params;
  return <Prefetch reads={[reads.workflow(id)]}><LibraryEditor id={id} /></Prefetch>;
}
