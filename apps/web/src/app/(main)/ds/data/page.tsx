import type { Metadata } from "next";
import { guardedTitle } from "@/lib/server/page-guard";
import { DsData } from "@/features/ds/pages/data";

export const generateMetadata = (): Promise<Metadata> => guardedTitle("Data display");

export default function DataDisplayPage() {
  return <DsData />;
}
