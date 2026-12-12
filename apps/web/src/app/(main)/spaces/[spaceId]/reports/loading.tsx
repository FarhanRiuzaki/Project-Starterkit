import { RouteSkeleton } from "@/components/route-skeleton";
import { REPORT_LIST_SHAPE } from "@/features/reports/shapes";

export default function Loading() {
  return <RouteSkeleton sections={REPORT_LIST_SHAPE} />;
}
