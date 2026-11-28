import type { Metadata } from "next";
import { guardedTitle, requireCatalog } from "@/lib/server/page-guard";
import { DsVisuals } from "@/features/ds/pages/visuals";

export const generateMetadata = (): Promise<Metadata> => guardedTitle("Illustrations");

export default function IllustrationsPage() {
  requireCatalog();
  return <DsVisuals />;
}
