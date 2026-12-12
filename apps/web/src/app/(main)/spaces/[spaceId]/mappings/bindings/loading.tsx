import { RouteSkeleton } from "@/components/route-skeleton";
import { MAPPING_LIST_SHAPE } from "@/features/mappings/shapes";
export default function Loading() {
  return <RouteSkeleton sections={MAPPING_LIST_SHAPE} />;
}
