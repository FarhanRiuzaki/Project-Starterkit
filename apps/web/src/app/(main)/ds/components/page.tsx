import type { Metadata } from "next";
import { guardedTitle } from "@/lib/server/page-guard";
import { DsComponents } from "@/features/ds/pages/components";

export const generateMetadata = (): Promise<Metadata> => guardedTitle("Components");

export default function ComponentsPage() {
  return <DsComponents />;
}
