import { PageTransition } from "@starterkit/ui/motion";
import { RecordPageShape } from "@/components/route-skeleton";

/**
 * Re-created by Next on every route-segment change (not on search-param changes): the CSS page enter, until the
 * layout's PageTransitionRoot takes over with the Framer crossfade. RecordPageShape measures the page for its next
 * loading shape (components/page-shape.ts).
 */
export default function MainTemplate({ children }: { children: React.ReactNode }) {
  return <><PageTransition>{children}</PageTransition><RecordPageShape /></>;
}
