import { RouteSkeleton } from "@/components/route-skeleton";
import { REQUEST_SHAPE } from "@/features/approvals/shapes";

/** Loading shape of /approvals/[id]: the same sections the screen shows while its data loads (REQUEST_SHAPE). */
export default function Loading() {
  return <RouteSkeleton sections={REQUEST_SHAPE} />;
}
