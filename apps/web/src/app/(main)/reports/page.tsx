import { guardedTitle, requirePagePermission } from "@/lib/server/page-guard";
import { openBuilderEntry } from "@/lib/server/builder-entry";

export const generateMetadata = () => guardedTitle("Reports");
export default async function Page() {
  await requirePagePermission(null);
  return openBuilderEntry("reports");
}
