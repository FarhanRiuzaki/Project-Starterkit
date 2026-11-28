import { notFound } from "next/navigation";
import { catalogHidden } from "@/lib/server/page-guard";

/**
 * Every page of the design-system catalog (/ds/…): "Page not found" while the deployment hides it (config
 * DESIGN_SYSTEM_PAGES). On a client navigation this is the check; on a document load the (main) layout has already
 * answered the real 404 (this layout renders inside the (main) loading boundary, after the response has started).
 * It asks for "/ds", the tree it serves, not the request's spelling, so no spelling the router maps here gets past.
 */
export default function DesignSystemLayout({ children }: { children: React.ReactNode }) {
  if (catalogHidden("/ds")) notFound();
  return children;
}
