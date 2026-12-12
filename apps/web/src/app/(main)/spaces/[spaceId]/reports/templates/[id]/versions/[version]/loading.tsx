import { RouteSkeleton } from "@/components/route-skeleton";
import { DESIGNER_SHAPE } from "@/features/reports/shapes";

export default function Loading() {
  return <RouteSkeleton sections={DESIGNER_SHAPE} />;
}
