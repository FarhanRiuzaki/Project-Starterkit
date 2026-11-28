import type { Metadata } from "next";
import { guardedTitle, requireCatalog } from "@/lib/server/page-guard";
import { DsMotion } from "@/features/ds/pages/motion";

export const generateMetadata = (): Promise<Metadata> => guardedTitle("Motion");

export default function MotionPage() {
  requireCatalog();
  return <DsMotion />;
}
