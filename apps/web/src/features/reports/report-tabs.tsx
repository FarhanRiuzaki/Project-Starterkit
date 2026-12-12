import Link from "next/link";
import { RouteTabs } from "@starterkit/ui/ds/navigation";
import { reportHref, useReportAccess } from "./use-reports";

export function ReportTabs({ space, templates, destinations }: { space: string; templates?: boolean; destinations?: boolean }) {
  const access = useReportAccess(space);
  const root = reportHref(space);
  return <RouteTabs aria-label="Reports"><Link href={root} aria-current={!templates && !destinations ? "page" : undefined}>Files</Link>
    <Link href={`${root}/templates`} aria-current={templates ? "page" : undefined}>Templates</Link>
    {access.canManageDestinations && <Link href={`${root}/destinations`} aria-current={destinations ? "page" : undefined}>Destinations</Link>}</RouteTabs>;
}
