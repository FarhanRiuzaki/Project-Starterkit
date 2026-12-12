import Link from "next/link";
import { RouteTabs } from "@starterkit/ui/ds/navigation";
import { reportHref } from "./use-reports";

export function ReportTabs({ space, templates }: { space: string; templates?: boolean }) {
  const root = reportHref(space);
  return <RouteTabs aria-label="Reports"><Link href={root} aria-current={!templates ? "page" : undefined}>Files</Link>
    <Link href={`${root}/templates`} aria-current={templates ? "page" : undefined}>Templates</Link></RouteTabs>;
}
