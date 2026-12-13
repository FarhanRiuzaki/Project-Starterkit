import { filterQueryValues } from "@starterkit/shared/filter-selection";
import "server-only";
import { type DehydratedState, dehydrate, QueryClient, type QueryKey } from "@tanstack/react-query";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import type { z } from "zod";
import { Hydrate } from "@/lib/client/hydrate";
import { ApprovalListQuery } from "@starterkit/shared/contracts/approvals";
import { ActivityQuery, AuthLogQuery } from "@starterkit/shared/contracts/audit";
import { MappingListQuery, MappingExecutionListQuery } from "@starterkit/shared/contracts/mappings";
import { ConnectorBindingListQuery, CallListQuery, ConnectorListQuery } from "@starterkit/shared/contracts/integrations";
import { ReportSendListQuery, ReportDestinationListQuery, ReportFileListQuery, ReportTemplateListQuery } from "@starterkit/shared/contracts/reports";
import { SessionListQuery } from "@starterkit/shared/contracts/me";
import { ProjectListQuery } from "@starterkit/shared/contracts/projects";
import { PermissionListQuery, RoleListQuery } from "@starterkit/shared/contracts/rbac";
import { SpaceMemberListQuery } from "@starterkit/shared/contracts/spaces";
import { UserListQuery } from "@starterkit/shared/contracts/users";
import { WorkflowListQuery } from "@starterkit/shared/contracts/workflows";
import {
  mappingsList, mappingExecutions, adminBindings, reportSends, reportDestinations, reportTemplates, reportFiles, reportConfigurations, reportDatasets, reportFile, reportTemplate, reportVersion,
  NOTIFICATION_SUMMARY, NOTIFICATION_PREFERENCES,
  APPROVAL_TRIGGERS, approvalRequest, APPROVALS, WORKFLOW_OPTIONS, WORKFLOWS, workflowDetail,
  ACTIVITY, AUTH_LOG, activityEntry, CONNECTOR_CALLS, CONNECTOR_OPTIONS, connectorDetail, CONNECTORS, dashboardRead, ME_KEY, MY_DEVICES, MY_SESSIONS, PERMISSIONS_TABLE, projectDetail, PROJECTS, roleKey, roleOptions, roleUrl, ROLES,
  SPACE_MEMBERS, spaceDetail, spaceOptions, SUPERADMINS, type TableDef, userDetail as userDetailQuery, userDevices as userDevicesQuery, USERS,
  userSessions as userSessionsTable, userSpaces as userSpacesQuery,
} from "@/lib/shared/queries";
import { facetsRequest, readTable, tableRequest } from "@/lib/shared/table-state";
import { backendJson, v1Path } from "./backend";
import { getSession } from "./session";

/**
 * One first-page read of a screen: the browser hook's query key and the `/api/...` URL the hook fetches (null = the
 * request would be the route's 400: nothing to prefetch).
 */
/** `also`: reads that go with it (a list's filter counts), prefetched beside it. */
export type Read = { key: QueryKey; path: string | null; also?: readonly Read[] };

export type SearchParams = Record<string, string | string[] | undefined>;
/** Next's `searchParams` prop → URLSearchParams (`get` = the first value, as in the browser). */
export function toSearch(sp: SearchParams): URLSearchParams {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) for (const x of Array.isArray(v) ? v : v == null ? [] : [v]) out.append(k, x);
  return out;
}

/**
 * The first page of a server table at the URL state `sp`: the key and request useTableQuery builds (tableRequest).
 * A request the route's schema would reject (400) reads nothing.
 */
export function table<F extends Record<string, string>, Q>(def: TableDef<F>, sp: URLSearchParams, schema: z.ZodType<Q>): Read {
  const { url, filterQuery } = tableRequest(def.path, readTable(sp, def.spec), def.spec, def.params, { search: sp, keys: def.rawFilters ?? [] });
  const ok = schema.safeParse(filterQueryValues(new URL(url, "http://local").searchParams)).success;
  // its filter counts under the same filters: the screen reads them beside the rows, no request after hydration
  const facets = def.facets ? facetsRequest(def.path, filterQuery) : null;
  return { key: [def.key, url], path: ok ? url : null, ...(facets ? { also: [{ key: [def.key, facets], path: ok ? facets : null }] } : {}) };
}

/** What each screen reads first (app/(main)/** page.tsx lists its own), each the GET its browser hook sends. */
export const reads = {
  mappings: (space:string, sp:URLSearchParams) => table(mappingsList(space),sp,MappingListQuery),
  mappingExecutions: (space:string,id:string,sp:URLSearchParams) => table(mappingExecutions(space,id),sp,MappingExecutionListQuery),
  adminBindings: (space:string,sp:URLSearchParams) => table(adminBindings(space),sp,ConnectorBindingListQuery),
  reportConfigurations, reportDatasets, reportFile, reportTemplate, reportVersion,
  reportSends: (space:string, id:string, sp:URLSearchParams) => table(reportSends(space,id),sp,ReportSendListQuery),
  reportDestinations: (space:string, sp:URLSearchParams) => table(reportDestinations(space),sp,ReportDestinationListQuery),
  reportTemplates: (space: string, sp: URLSearchParams) => table(reportTemplates(space), sp, ReportTemplateListQuery),
  reportFiles: (space: string, sp: URLSearchParams) => table(reportFiles(space), sp, ReportFileListQuery),
  notificationSummary: (): Read => ({ key: NOTIFICATION_SUMMARY.key, path: NOTIFICATION_SUMMARY.url }),
  notificationPreferences: (): Read => ({ key: NOTIFICATION_PREFERENCES.key, path: NOTIFICATION_PREFERENCES.url }),
  dashboard: (sp = new URLSearchParams()): Read => dashboardRead(sp),
  me: (): Read => ({ key: ME_KEY, path: "/api/me" }),
  mySessions: (sp: URLSearchParams) => table(MY_SESSIONS, sp, SessionListQuery),
  myDevices: (): Read => ({ key: MY_DEVICES.key, path: MY_DEVICES.url }),
  users: (sp: URLSearchParams) => table(USERS, sp, UserListQuery),
  roleOptions: (): Read => ({ key: roleOptions().key, path: roleOptions().url }),
  superadmins: (): Read => ({ key: SUPERADMINS.key, path: SUPERADMINS.url }),
  user: (id: string): Read => ({ key: userDetailQuery(id).key, path: userDetailQuery(id).url }),
  userSessions: (id: string, sp: URLSearchParams) => table(userSessionsTable(id), sp, SessionListQuery),
  userDevices: (id: string): Read => ({ key: userDevicesQuery(id).key, path: userDevicesQuery(id).url }),
  userSpaces: (id: string): Read => ({ key: userSpacesQuery(id).key, path: userSpacesQuery(id).url }),
  roles: (sp: URLSearchParams) => table(ROLES, sp, RoleListQuery),
  role: (id: string): Read => ({ key: roleKey(id), path: roleUrl(id) }),
  permissions: (sp: URLSearchParams) => table(PERMISSIONS_TABLE, sp, PermissionListQuery),
  activityEntry: (id: string): Read => ({ key: activityEntry(id).key, path: activityEntry(id).url }),
  activity: (sp: URLSearchParams) => table(ACTIVITY, sp, ActivityQuery),
  authLog: (sp: URLSearchParams) => table(AUTH_LOG, sp, AuthLogQuery),
  projects: (sp: URLSearchParams) => table(PROJECTS, sp, ProjectListQuery),
  project: (id: string): Read => ({ key: projectDetail(id).key, path: projectDetail(id).url }),
  approvals: (sp: URLSearchParams) => table(APPROVALS, sp, ApprovalListQuery),
  /** Home's Waiting for me: the queue's first page at ?mine=1, under the queue's key, without its filter counts. */
  waitingForMe: (): Read => { const { key, path } = table(APPROVALS, new URLSearchParams({ mine: "1" }), ApprovalListQuery); return { key, path }; },
  approvalRequest: (id: string): Read => ({ key: approvalRequest(id).key, path: approvalRequest(id).url }),
  workflows: (sp: URLSearchParams) => table(WORKFLOWS, sp, WorkflowListQuery),
  workflow: (id: string): Read => ({ key: workflowDetail(id).key, path: workflowDetail(id).url }),
  workflowOptions: (): Read => ({ key: WORKFLOW_OPTIONS.key, path: WORKFLOW_OPTIONS.url }),
  approvalTriggers: (): Read => ({ key: APPROVAL_TRIGGERS.key, path: APPROVAL_TRIGGERS.url }),
  connectors: (sp: URLSearchParams) => table(CONNECTORS, sp, ConnectorListQuery),
  connectorCalls: (sp: URLSearchParams) => table(CONNECTOR_CALLS, sp, CallListQuery),
  connectorOptions: (): Read => ({ key: CONNECTOR_OPTIONS.key, path: CONNECTOR_OPTIONS.url }),
  connector: (id: string): Read => ({ key: connectorDetail(id).key, path: connectorDetail(id).url }),
  spaceOptions: (): Read => ({ key: spaceOptions().key, path: spaceOptions().url }),
  space: (id: string): Read => ({ key: spaceDetail(id).key, path: spaceDetail(id).url }),
  spaceMembers: (id: string, sp: URLSearchParams) => table(SPACE_MEMBERS(id), sp, SpaceMemberListQuery),
};

/**
 * Sends every read to the API (`/api/x` → `/v1/x`) with the session token, all at once, and puts each 200 answer under
 * its key in a dehydrated React Query cache. Anything else (403, 404, the API down) is left out: the browser then
 * fetches it and shows its own forbidden, not-found or error state.
 */
export async function prefetchState(token: string, list: readonly Read[], req?: { headers: Headers }): Promise<DehydratedState> {
  const client = new QueryClient();
  const answers = await Promise.all(list.map((r) => {
    const path = r.path && v1Path(r.path);
    return path ? backendJson(path, { token, req }) : null;
  }));
  answers.forEach((a, i) => {
    if (a?.status === 200) client.setQueryData(list[i]!.key, a.data);
  });
  return dehydrate(client);
}

/**
 * Server half of the no-flicker standard: a page wraps its screen in `<Prefetch reads={[…]}>`, so its first data is
 * read on the server from the same API endpoints the browser hooks call and handed to React Query; the page renders
 * filled on the first paint and the browser doesn't fetch it again. Without a full session nothing is read (the
 * layout sends the browser to sign-in).
 */
export async function Prefetch({ reads, children }: { reads: readonly Read[]; children: ReactNode }) {
  const list = reads.flatMap((r) => [r, ...(r.also ?? [])]);
  const s = await getSession();
  const state = s.token && s.csrf ? await prefetchState(s.token, list, { headers: await headers() }) : undefined;
  return <Hydrate state={state}>{children}</Hydrate>;
}
