import { RouteSkeleton } from "@/components/route-skeleton";
import { LIBRARY_EDITOR_SHAPE } from "@/features/approvals/shapes";

/** Loading shape of /workflows/[id]: the same sections the editor shows while its data loads (LIBRARY_EDITOR_SHAPE). */
export default function Loading() {
  return <RouteSkeleton sections={LIBRARY_EDITOR_SHAPE} />;
}
