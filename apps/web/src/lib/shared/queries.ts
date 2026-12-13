// What a screen reads first, as query keys and API URLs: the browser hooks (features/*) and the server prefetch
// (lib/server/prefetch.tsx) both build their keys here, so a server-prefetched query is exactly the one the hook asks
// for and the browser never fetches it again. Pure (no React, no zod).
// Key scheme: the first element is the module that owns the data (users, rbac, me, audit, dashboard, projects, spaces), then what
// identifies the read (a table's URL, "detail" + id, …), so invalidating a module's key refreshes all of it.
import { appDate } from "@starterkit/ui/lib/format";
import { isTimeExpression, resolveTimeRange } from "@starterkit/ui/lib/time-range";
import { ACTIVITY_ID_PATTERN } from "@starterkit/shared/audit-investigation";
import { ACTION_OPTIONS, ACTIVITY_SORTS, AUDIT_RANGES, AUTH_LOG_SORTS, presetRange, rangeProblem } from "@starterkit/shared/audit";
import { APPROVAL_SORTS, CALL_SORTS, CONNECTOR_SORTS, PERMISSION_SORTS, WORKFLOW_SORTS, PROJECT_SORTS, ROLE_SORTS, SESSION_SORTS, SPACE_MEMBER_SORTS, USER_SORTS } from "@starterkit/shared/paging";
import { MODULES } from "@starterkit/shared/permissions";
import { timeRange } from "./time-controls";
import { type FilterParser, isoDate, multiChoice, oneOf, type TableSpec, type TableState, text } from "./table-state";

/** A server-driven table: query-key prefix, API path, URL state spec, and (optionally) URL filters → API params. */
export type TableDef<F extends Record<string, string>> = {
  key: string; path: `/api/${string}`; spec: TableSpec<F>; transient?: readonly string[]; rawFilters?: readonly string[]; params?: (filters: F) => Record<string, string>;
  edit?: (source: URLSearchParams, patch: Partial<TableState<F>>) => URLSearchParams | null;
  /** The list answers its filter counts at `${path}/facets` (useTableQuery's `facets`; FacetsDto). */
  facets?: true;
};
export type NoFilters = Record<never, string>;

export const DASHBOARD_KEY = ["dashboard"] as const;
export function dashboardRead(sp: Pick<URLSearchParams, "get">) {
  if (!sp.get("range") && !sp.get("from") && !sp.get("to") && !sp.get("start") && !sp.get("end")) return { key: DASHBOARD_KEY, path: "/api/dashboard" };
  const { params } = timeRange(sp);
  const path = `/api/dashboard?${new URLSearchParams(params)}`;
  return { key: [...DASHBOARD_KEY, path], path };
}

/** The signed-in user; own sessions live under the same prefix, so one invalidation refreshes both. */
export const ME_KEY = ["me"] as const;
export const SESSIONS_SPEC: TableSpec<NoFilters> = { sorts: SESSION_SORTS, defaultSort: "-lastSeenAt", filters: {} };
export const MY_SESSIONS: TableDef<NoFilters> = { key: ME_KEY[0], path: "/api/me/sessions", spec: SESSIONS_SPEC };
/**
 * The signed-in user's trusted devices: at most 5 per user, so one page of 15 holds them all; under "me", so a
 * password change or 2FA change refreshes it too.
 */
export const MY_DEVICES = { key: [...ME_KEY, "devices"] as const, url: "/api/me/devices?pageSize=15" };
/** The signed-in user's saved views of list page `path` (at most 20, so one page of 25 holds them all). */
export const savedViews = (path: string) => ({ key: [...ME_KEY, "views", path] as const, url: `/api/me/views?${new URLSearchParams({ path, pageSize: "25" })}` });

export const USERS_KEY = ["users"] as const;
export const USER_STATUSES = ["", "active", "inactive"] as const;
export type UserFilters = { q: string; role: string; status: string };
export const USERS: TableDef<UserFilters> = {
  facets: true,
  key: USERS_KEY[0], path: "/api/users",
  spec: { sorts: USER_SORTS, defaultSort: "name", search: ["q"], filters: { q: text(200), role: multiChoice(), status: multiChoice() } },
};
export const userDetail = (id: string) => ({ key: [...USERS_KEY, "detail", id] as const, url: `/api/users/${encodeURIComponent(id)}` });
export const userSessions = (id: string): TableDef<NoFilters> => ({ key: USERS_KEY[0], path: `/api/users/${encodeURIComponent(id)}/sessions`, spec: SESSIONS_SPEC });
/** A user's trusted devices: at most 5, one page of 15. */
export const userDevices = (id: string) => ({ key: [...USERS_KEY, "devices", id] as const, url: `/api/users/${encodeURIComponent(id)}/devices?pageSize=15` });
/** Role pickers ask for one page of 100 (name A–Z), or the roles matching `q`. */
export const roleOptions = (q = "", page = 1) => ({
  key: [...USERS_KEY, "roles", q, ...(page === 1 ? [] : [page])] as const, url: `/api/users/roles?${new URLSearchParams({ pageSize: "100", ...(q ? { q } : {}), ...(page === 1 ? {} : { page: String(page) }) })}`,
});
/** Active Superadmins, to know whether one is the last (it can't be deactivated or deleted). */
export const SUPERADMINS = { key: [...USERS_KEY, "superadmins"] as const, url: "/api/users?role=Superadmin&status=active" };

export const RBAC_KEY = ["rbac"] as const;
export const roleUrl = (id: string) => `/api/roles/${encodeURIComponent(id)}`;
export const roleImpact = (id: string) => `${roleUrl(id)}/impact`;
export const roleKey = (id: string) => [...RBAC_KEY, "role", id] as const;
export const ROLES: TableDef<{ q: string }> = {
  key: RBAC_KEY[0], path: "/api/roles", spec: { sorts: ROLE_SORTS, defaultSort: "name", search: ["q"], filters: { q: text(200) } },
};
export const PERMISSION_MODULES = ["", ...MODULES.map((m) => m.key)];
export const PERMISSIONS_TABLE: TableDef<{ q: string; module: string }> = {
  facets: true,
  key: RBAC_KEY[0], path: "/api/permissions",
  spec: { sorts: PERMISSION_SORTS, defaultSort: "module", search: ["q"], filters: { q: text(200), module: multiChoice() } },
};

export const PROJECTS_KEY = ["projects"] as const;
export const PROJECT_STATUSES = ["", "active", "archived"] as const;
export type ProjectFilters = { q: string; status: string };
export const PROJECTS: TableDef<ProjectFilters> = {
  facets: true,
  key: PROJECTS_KEY[0], path: "/api/projects",
  spec: { sorts: PROJECT_SORTS, defaultSort: "name", search: ["q"], filters: { q: text(200), status: multiChoice() } },
};
export const projectDetail = (id: string) => ({ key: [...PROJECTS_KEY, "detail", id] as const, url: `/api/projects/${encodeURIComponent(id)}` });

// Approvals (DEC-052): the inbox, one request, the workflow library and the triggers' bindings, all the approvals module's.
export const APPROVALS_KEY = ["approvals"] as const;
export const REQUEST_STATUS_FILTERS = ["", "pending", "approved", "rejected", "cancelled"] as const;
export type ApprovalFilters = { q: string; status: string; trigger: string; mine: string };
/** The inbox: oldest first; `mine=1` = waiting for the caller's decision. */
export const APPROVALS: TableDef<ApprovalFilters> = {
  facets: true,
  key: APPROVALS_KEY[0], path: "/api/approvals",
  spec: { sorts: APPROVAL_SORTS, defaultSort: "requestedAt", search: ["q"], filters: { q: text(200), status: multiChoice(), trigger: multiChoice(), mine: oneOf(["", "1"], "") } },
};
export const approvalRequest = (id: string) => ({ key: [...APPROVALS_KEY, "request", id] as const, url: `/api/approval-requests/${encodeURIComponent(id)}` });
export const WORKFLOWS: TableDef<{ q: string }> = {
  key: APPROVALS_KEY[0], path: "/api/workflows", spec: { sorts: WORKFLOW_SORTS, defaultSort: "name", search: ["q"], filters: { q: text(200) } },
};
export const workflowDetail = (id: string) => ({ key: [...APPROVALS_KEY, "workflow", id] as const, url: `/api/workflows/${encodeURIComponent(id)}` });
/** A binding's workflow picker: one page of 100 workflows, name A–Z. */
export const WORKFLOW_OPTIONS = { key: [...APPROVALS_KEY, "workflow-options"] as const, url: "/api/workflows?pageSize=100" };
/** Every registered trigger with its binding (a fixed list, not paged). */
export const APPROVAL_TRIGGERS = { key: [...APPROVALS_KEY, "triggers"] as const, url: "/api/approval-triggers" };
/** Role choices that can be named in a workflow, from the approvals catalog. */
export const WORKFLOW_SPACE_ROLES = [...APPROVALS_KEY, "space-roles"] as const;
export const workflowSpaceRoles = (page: number) => `/api/workflows/space-roles?pageSize=100&page=${page}&sort=name`;
/** Who a workflow's group may name: the first 100 active users, name A–Z. */
export const WORKFLOW_PEOPLE = { key: [...APPROVALS_KEY, "people"] as const, url: "/api/users?pageSize=100&status=active" };

export const SPACES_KEY = ["spaces"] as const;
/** The switcher's list: all the caller's spaces, not the URL state of any table. */
export const spaceOptions = (page = 1) => ({ key: [...SPACES_KEY, "options", ...(page === 1 ? [] : [String(page)])] as const, url: `/api/spaces?pageSize=100${page === 1 ? "" : `&page=${page}`}` });
export const SPACE_ROLE_PAGE_SIZE = 15;
export const spaceRoleOptions = (id: string, q: string, page: number) => ({
  key: [...SPACES_KEY, "role-options", id, q, page] as const,
  url: `/api/spaces/${encodeURIComponent(id)}/roles?${new URLSearchParams({ pageSize: String(SPACE_ROLE_PAGE_SIZE), page: String(page), sort: "name", ...(q ? { q } : {}) })}`,
});
export const spaceDetail = (id: string) => ({ key: [...SPACES_KEY, "detail", id] as const, url: `/api/spaces/${encodeURIComponent(id)}` });
/** One spec object for every space (useTableQuery memoizes on it); `q` matches the name or the username. */
const SPACE_MEMBERS_SPEC: TableSpec<{ q: string }> = { sorts: SPACE_MEMBER_SORTS, defaultSort: "name", search: ["q"], filters: { q: text(200) } };
export const SPACE_MEMBERS = (id: string): TableDef<{ q: string }> => ({ key: SPACES_KEY[0], path: `/api/spaces/${encodeURIComponent(id)}/members`, spec: SPACE_MEMBERS_SPEC });
/** The spaces a user is in, with their roles there (user detail's Spaces panel): one page of 100, name A–Z. */
export const userSpaces = (userId: string) => ({
  key: [...SPACES_KEY, "user", userId] as const, url: `/api/users/${encodeURIComponent(userId)}/spaces?pageSize=100`,
});
/** Add-member picker: one page of 100 users (name A–Z), or those matching `q`, each flagged when already a member. */
export const spaceCandidates = (id: string, q = "") => ({
  key: [...SPACES_KEY, "candidates", id, q] as const,
  url: `/api/spaces/${encodeURIComponent(id)}/candidates?${new URLSearchParams({ pageSize: "100", ...(q ? { q } : {}) })}`,
});

export const AUDIT_KEY = ["audit"] as const;
/** Entry identity is independent of list state; only validated, normalized UUIDs become BFF paths. */
export const activityEntry = (id: string) => ({
  key: [...AUDIT_KEY, "entry", id.toLowerCase()] as const,
  url: ACTIVITY_ID_PATTERN.test(id) ? `/api/audit/activity/${id.toLowerCase()}` as const : null,
});


/** Filters both audit logs share: who (free text, debounced) and the range: a preset, or a custom from–to pair that wins when valid. */
export type AuditFilters = { user: string; range: (typeof AUDIT_RANGES)[number]; from: string; to: string; start: string; end: string };
const timeExpression: FilterParser<string> = raw => raw && isTimeExpression(raw) ? raw : "";
const AUDIT_FILTERS = { start: timeExpression, end: timeExpression, user: text(64), range: oneOf(AUDIT_RANGES, "7d"), from: isoDate, to: isoDate } satisfies { [K in keyof AuditFilters]: FilterParser<AuditFilters[K]> };
export const customRange = (f: { from: string; to: string }) => (f.from && f.to && rangeProblem(f.from, f.to) === null ? { from: f.from, to: f.to } : null);
/** API parameters: a valid custom from–to, else the preset as from/to calendar dates (app time zone, today included). */
const auditParams = ({ range, from, to, start, end, ...rest }: AuditFilters & Record<string, string>) =>
  ({ ...rest, ...(resolveTimeRange({ start, end }, Date.now()) ? { start, end } : customRange({ from, to }) ?? presetRange(range, Date.now())) });

export type ActivityFilters = AuditFilters & { action: string; actorId: string; targetType: string; targetId: string };
const exact: FilterParser<string> = raw => raw ?? "";
export const ACTIONS = [{ value: "", label: "Any" }, ...ACTION_OPTIONS];
export const ACTIVITY: TableDef<ActivityFilters> = {
  facets: true,
  key: AUDIT_KEY[0], path: "/api/audit/activity", params: auditParams, transient: ["entry"], rawFilters: ["actorId", "targetType", "targetId"],
  spec: { sorts: ACTIVITY_SORTS, defaultSort: "-at", search: ["user"], filters: { ...AUDIT_FILTERS, action: multiChoice(), actorId: exact, targetType: exact, targetId: exact } },
};
export type AuthLogFilters = AuditFilters & { event: string; method: string };
export const AUTH_LOG: TableDef<AuthLogFilters> = {
  facets: true,
  key: AUDIT_KEY[0], path: "/api/audit/auth", params: auditParams,
  spec: {
    sorts: AUTH_LOG_SORTS, defaultSort: "-at", search: ["user"],
    filters: { ...AUDIT_FILTERS, event: multiChoice(), method: multiChoice() },
  },
};

// Open API connectors (DEC-053): the integrations module.
export const INTEGRATIONS_KEY = ["integrations"] as const;
export const CONNECTORS: TableDef<{ q: string }> = {
  key: INTEGRATIONS_KEY[0], path: "/api/integrations/connectors", spec: { sorts: CONNECTOR_SORTS, defaultSort: "name", search: ["q"], filters: { q: text(200) } },
};
/** The connectors as the call log's connector filter lists them: one page of 100, name A–Z. */
export const CONNECTOR_OPTIONS = { key: [...INTEGRATIONS_KEY, "connector-options"] as const, url: "/api/integrations/connectors?pageSize=100" as const };
/** One logged call, masked (the call log's dialog); its full call is a POST (reveal), never cached. */
export const connectorCall = (id: string) => ({ key: [...INTEGRATIONS_KEY, "call", id] as const, url: `/api/integrations/calls/${encodeURIComponent(id)}` as const });
export const connectorDetail = (id: string) => ({ key: [...INTEGRATIONS_KEY, "connector", id] as const, url: `/api/integrations/connectors/${encodeURIComponent(id)}` as const });
/** The connector call log's filters: the header's range (start–end or from–to), one connector, checks, search. */
export type CallFilters = { q: string; connector: string; environment: string; outcome: string; origin: string; start: string; end: string; from: string; to: string };
const uuidOnly: FilterParser<string> = raw => raw && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw) ? raw.toLowerCase() : "";
/**
 * The connector call log (Open API), newest first; `call` (the one open in the dialog) stays while paging. Without a
 * range in the URL it reads today (app time zone), as the header's date control says.
 */
export const CONNECTOR_CALLS: TableDef<CallFilters> = {
  facets: true, key: INTEGRATIONS_KEY[0], path: "/api/integrations/calls", transient: ["call"],
  spec: { sorts: CALL_SORTS, defaultSort: "-startedAt", search: ["q"], filters: { q: text(200), connector: uuidOnly, environment: multiChoice(), outcome: multiChoice(), origin: multiChoice(), start: timeExpression, end: timeExpression, from: isoDate, to: isoDate } },
  params: ({ start, end, from, to, ...rest }) => ({ ...rest, ...(resolveTimeRange({ start, end }, Date.now()) ? { start, end } : customRange({ from, to }) ?? { from: appDate(Date.now()), to: appDate(Date.now()) }) }),
};

/** Global inbox: keys shared by the shell prefetch and recipient-owned client reads. */
export const NOTIFICATIONS_KEY = ["notifications"] as const;
export const NOTIFICATION_SUMMARY = { key: [...NOTIFICATIONS_KEY, "summary"] as const, url: "/api/notifications/summary" };
export const NOTIFICATION_PREFERENCES = { key: [...NOTIFICATIONS_KEY, "preferences"] as const, url: "/api/notifications/preferences" };
export const notificationInbox = (state: "all" | "unread" | "archived", page: number) => {
  const url = `/api/notifications?${new URLSearchParams({ state, page: String(page), pageSize: "15", sort: "-createdAt" })}`;
  return { key: [...NOTIFICATIONS_KEY, url], url };
};

export const REPORTS_KEY = ["reports"] as const;
export const REPORT_FILE_STATES = ["queued", "running", "ready", "failed", "expired"] as const;
const templateSpec: TableSpec<{ q: string }> = { sorts: ["name", "createdAt"], defaultSort: "name", search: ["q"], filters: { q: text(200) } };
const fileSpec: TableSpec<{ q: string; state: string }> = { sorts: ["createdAt", "state"], defaultSort: "-createdAt", search: ["q"],
  filters: { q: text(200), state: oneOf(["", ...REPORT_FILE_STATES], "") } };
export const reportRoot = (space: string) => `/api/spaces/${encodeURIComponent(space)}/reports` as const;
export const reportTemplates = (space: string): TableDef<{ q: string }> => ({ key: REPORTS_KEY[0], path: `${reportRoot(space)}/templates`, spec: templateSpec });
export const reportFiles = (space: string): TableDef<{ q: string; state: string }> => ({ key: REPORTS_KEY[0], path: `${reportRoot(space)}/files`, spec: fileSpec });
const destinationSpec: TableSpec<{ q:string }> = { sorts:["name"], defaultSort:"name", search:["q"], filters:{q:text(200)} };
export const reportDestinations = (space:string): TableDef<{ q:string }> => ({ key:REPORTS_KEY[0],path:`${reportRoot(space)}/destinations`,spec:destinationSpec });
export const reportSends = (space:string,fileId:string): TableDef<NoFilters> => ({ key:REPORTS_KEY[0],path:`${reportRoot(space)}/sends`,
  spec:{sorts:["createdAt","state"],defaultSort:"-createdAt",filters:{}},params:() => ({fileId}) });
function reportRead(url: string) { return { key: [...REPORTS_KEY, url], path: url }; }
export const reportConfigurations = (space: string, page = 1, pageSize = 15) =>
  reportRead(`${reportRoot(space)}/configurations?page=${page}&pageSize=${pageSize}`);
export const reportDatasets = (space: string, page = 1) => reportRead(`${reportRoot(space)}/datasets?pageSize=100${page === 1 ? "" : `&page=${page}`}`);
export const reportTemplate = (space: string, id: string) => reportRead(`${reportRoot(space)}/templates/${encodeURIComponent(id)}`);
export const reportVersion = (space: string, id: string, version: string) => reportRead(`${reportTemplate(space, id).path}/versions/${encodeURIComponent(version)}`);
export const reportFile = (space: string, id: string) => reportRead(`${reportRoot(space)}/files/${encodeURIComponent(id)}`);

export const MAPPINGS_KEY = ["mappings"] as const;
export const mappingHref = (space: string) => `/spaces/${encodeURIComponent(space.toLowerCase())}/mappings` as const;
export const mappingRoot = (space: string) => `/api${mappingHref(space)}` as const;
const mappingListSpec: TableSpec<{ q:string }> = { sorts:["name","createdAt"],defaultSort:"name",search:["q"],filters:{q:text(200)} };
export const mappingsList = (space: string): TableDef<{ q:string }> => ({ key:MAPPINGS_KEY[0],path:mappingRoot(space),spec:mappingListSpec });
const executionListSpec: TableSpec<NoFilters> = { sorts:["createdAt","status"],defaultSort:"-createdAt",filters:{} };
export const mappingExecutions = (space:string,id:string): TableDef<NoFilters> => ({ key:MAPPINGS_KEY[0],path:`${mappingRoot(space)}/${encodeURIComponent(id)}/executions`,spec:executionListSpec });
export const mappingRead = (path: string) => ({ key:[...MAPPINGS_KEY,path],path });
export const bindingPath = (space:string) => `/api/spaces/${encodeURIComponent(space.toLowerCase())}/integration-bindings` as const;
const bindingSpec: TableSpec<{q:string}> = { ...mappingListSpec, sorts:["name"] };
export const adminBindings = (space:string): TableDef<{q:string}> => ({ key:INTEGRATIONS_KEY[0],path:`${bindingPath(space)}/admin`,spec:bindingSpec });

export function catalogRead(key:readonly string[],path:string,page=1) {
  const url=`${path}?pageSize=100&page=${page}`;
  return {key:[...key,"catalog",url],path:url};
}
export function memberSampleRead(space:string,q="",page=1) {
  const url=`/api/spaces/${encodeURIComponent(space)}/members?${new URLSearchParams({q,page:String(page),sort:"name",pageSize:"25"})}`;
  return mappingRead(url);
}
