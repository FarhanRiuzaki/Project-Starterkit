import { RouteSkeleton } from "@/components/route-skeleton";
import { APPROVALS_SHAPE } from "@/features/approvals/shapes";

/** Loading shape of /approvals: the header and the requests table (APPROVALS_SHAPE). */
export default function Loading() {
  return <RouteSkeleton sections={APPROVALS_SHAPE} />;
}
