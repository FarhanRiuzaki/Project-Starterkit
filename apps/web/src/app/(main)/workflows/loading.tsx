import { RouteSkeleton } from "@/components/route-skeleton";
import { LIBRARY_SHAPE } from "@/features/approvals/shapes";

/** Loading shape of /workflows: the header and the workflows table (LIBRARY_SHAPE). */
export default function Loading() {
  return <RouteSkeleton sections={LIBRARY_SHAPE} />;
}
