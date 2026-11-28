import { RouteSkeleton } from "@/components/route-skeleton";
import { RULES_SHAPE } from "@/features/approvals/shapes";

/** Loading shape of /workflows/rules: the header and the changes' rules (RULES_SHAPE). */
export default function Loading() {
  return <RouteSkeleton sections={RULES_SHAPE} />;
}
