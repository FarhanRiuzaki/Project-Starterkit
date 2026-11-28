import type { Metadata } from "next";
import { RulesPage } from "@/features/approvals/rules-page";
import { guardedTitle, requirePagePermission } from "@/lib/server/page-guard";
import { Prefetch, reads } from "@/lib/server/prefetch";

export const generateMetadata = (): Promise<Metadata> => guardedTitle("Approval rules");

export default async function Page() {
  await requirePagePermission("workflow.view");
  return <Prefetch reads={[reads.approvalTriggers(), reads.workflowOptions()]}><RulesPage /></Prefetch>;
}
