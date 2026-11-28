import type { Metadata } from "next";
import { guardedTitle } from "@/lib/server/page-guard";
import { DsOverview } from "@/features/ds/pages/overview";

export const generateMetadata = (): Promise<Metadata> => guardedTitle("Design system");

export default function DesignSystemPage() {
  return <DsOverview />;
}
