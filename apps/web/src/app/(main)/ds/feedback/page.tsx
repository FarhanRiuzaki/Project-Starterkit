import type { Metadata } from "next";
import { guardedTitle } from "@/lib/server/page-guard";
import { DsFeedback } from "@/features/ds/pages/feedback";

export const generateMetadata = (): Promise<Metadata> => guardedTitle("Feedback");

export default function FeedbackPage() {
  return <DsFeedback />;
}
