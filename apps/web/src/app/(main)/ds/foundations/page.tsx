import type { Metadata } from "next";
import { guardedTitle, requireCatalog } from "@/lib/server/page-guard";
import { DsFoundations } from "@/features/ds/pages/foundations";

export const generateMetadata = (): Promise<Metadata> => guardedTitle("Foundations");

export default function FoundationsPage() {
  requireCatalog();
  return <DsFoundations />;
}
