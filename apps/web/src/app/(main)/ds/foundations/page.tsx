import type { Metadata } from "next";
import { guardedTitle } from "@/lib/server/page-guard";
import { DsFoundations } from "@/features/ds/pages/foundations";

export const generateMetadata = (): Promise<Metadata> => guardedTitle("Foundations");

export default function FoundationsPage() {
  return <DsFoundations />;
}
