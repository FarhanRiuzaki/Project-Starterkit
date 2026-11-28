import type { Metadata } from "next";
import { guardedTitle } from "@/lib/server/page-guard";
import { DsForms } from "@/features/ds/pages/forms";

export const generateMetadata = (): Promise<Metadata> => guardedTitle("Forms");

export default function FormsPage() {
  return <DsForms />;
}
