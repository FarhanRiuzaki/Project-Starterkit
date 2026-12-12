import "server-only";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { Page as Paged } from "@starterkit/shared/contracts/common";
import type { SpaceRowDto } from "@starterkit/shared/contracts/spaces";
import { backendJson, v1Path } from "@/lib/server/backend";
import { getSession } from "@/lib/server/session";
import { resolveReportSpace } from "@/lib/shared/report-space";
import { PREFS_COOKIE, parsePrefs, viewHref } from "@/lib/shared/prefs";
import { spaceDetail, spaceOptions } from "@/lib/shared/queries";

export async function openBuilderEntry(area: "reports" | "mappings") {
  const { token } = await getSession();
  const request = { token, req: { headers: await headers() } };
  const prefs = parsePrefs((await cookies()).get(PREFS_COOKIE)?.value);
  const id = await resolveReportSpace(
    null,
    prefs.space,
    async (preferred) => {
      const { status, data } = await backendJson<SpaceRowDto>(v1Path(spaceDetail(preferred).url)!, request);
      if (status === 403 || status === 404) return null;
      if (status !== 200 || !data) throw new Error(`GET /v1/spaces/:id answered ${status}`);
      return data;
    },
    async (page) => {
      const { status, data } = await backendJson<Paged<SpaceRowDto>>(v1Path(spaceOptions(page).url)!, request);
      if (status !== 200 || !data) throw new Error(`GET /v1/spaces answered ${status}`);
      return data;
    },
    area === "mappings" ? "mapping.view" : "report.view",
  );
  if (id) redirect(viewHref(`/spaces/${encodeURIComponent(id)}/${area}`, prefs));
  notFound();
}
