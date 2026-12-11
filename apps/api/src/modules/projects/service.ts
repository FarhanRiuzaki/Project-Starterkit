// Projects: the logic of /v1/projects*. 404 → change → activity entry, in one transaction per change. Archiving is the
// reference consumer of the approval engine (DEC-052): the trigger `projects.archive` (projectTriggers) holds it in a
// request when its binding asks for approval, and makes it once the request is approved.
import { and, eq, ilike, inArray, sql } from "drizzle-orm";
import type { FacetsDto, Page } from "@starterkit/shared/contracts/common";
import type { CreateProjectBody, ProjectDto, ProjectListQuery, ProjectStatus, UpdateProjectBody } from "@starterkit/shared/contracts/projects";
import { db, type InTx, type Tx } from "../../kernel/db";
import { ApiError, isUniqueViolation, notFound } from "../../kernel/errors";
import { xactLock } from "../../kernel/locks";
import { countN, facetOf, likeEscape, one, pageQuery, sortSql } from "../../kernel/pagination";
import { cancelPending, pendingRequests, requestApproval, type TriggerDef } from "../approvals";
import { recordActivity } from "../audit";
import { currentMutationActor, type Ctx, type MutationSource } from "../auth";
import { projectChanges } from "./rules";
import { projects } from "./schema";

const NOW = sql`now()`;
const DUPLICATE = () => new ApiError("duplicate", "Another project already has this name. Use a different one.");

type Row = typeof projects.$inferSelect;
const dto = (r: Row, pendingApproval: string | null = null): ProjectDto => ({
  id: r.id, name: r.name, description: r.description, status: r.status as ProjectStatus, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
  pendingApproval,
});
/** `rows` as answered, each with the request that holds a change of it. */
async function withPending(tx: Tx | InTx, rows: Row[]): Promise<ProjectDto[]> {
  const pending = await pendingRequests(tx as InTx, "projects", rows.map((r) => r.id));
  return rows.map((r) => dto(r, pending.get(r.id) ?? null));
}

/** One page of projects (GET /v1/projects), name A–Z unless `sort` says otherwise; `q` matches the name, `status` is exact. */
const projectWhere = (q: Omit<ProjectListQuery, "page" | "pageSize" | "sort">) => and(
  q.q?.trim() ? ilike(projects.name, `%${likeEscape(q.q.trim())}%`) : undefined,
  q.status?.length ? inArray(projects.status, q.status) : undefined,
);
export async function projectPage(q: ProjectListQuery): Promise<Page<ProjectDto>> {
  const where = projectWhere(q);
  const page = await pageQuery({
    rows: db.select().from(projects).where(where).$dynamic(),
    count: db.select(one).from(projects).where(where).$dynamic(),
    orderBy: sortSql(q.sort, { name: sql`lower(${projects.name})`, createdAt: projects.createdAt }, "name", projects.id),
    query: q,
    map: (r) => r,
  });
  return { ...page, items: await withPending(db, page.items) };
}

/** One project; null = no such project. */
export async function projectById(id: string): Promise<ProjectDto | null> {
  const [r] = await db.select().from(projects).where(eq(projects.id, id));
  return r ? (await withPending(db, [r]))[0]! : null;
}

/** New project; the name is unique ignoring letter case. */
export async function createProject(ctx: Ctx, b: CreateProjectBody): Promise<ProjectDto> {
  return db.transaction(async (tx) => {
    let row: Row;
    try {
      [row] = await tx.insert(projects).values({ id: Bun.randomUUIDv7(), name: b.name, description: b.description || null, status: "active" }).returning() as [Row];
    } catch (e) {
      throw isUniqueViolation(e) ? DUPLICATE() : e; // the only unique key a new id can hit is lower(name)
    }
    const p = dto(row);
    await recordActivity(tx, ctx, { action: "project.create", target: { type: "project", id: p.id, label: p.name }, after: p });
    return p;
  });
}

/** Locks project `id` for the transaction; its row, or 404. */
async function lockProject(tx: Tx, id: string): Promise<Row> {
  const [r] = await tx.select().from(projects).where(eq(projects.id, id)).for("update");
  if (!r) throw notFound("project");
  return r;
}

/**
 * Changes the fields sent; one `project.update` entry with the changed fields only. Nothing to change → the project, no
 * entry. Archiving asks for approval first (requestApproval): when a request holds it, the status stays and the other
 * fields still change. `note` goes on that request (the route sends none; the approval demo seed marks its own with it).
 */
export async function updateProject(actor: Ctx, id: string, b: UpdateProjectBody, note?: string, source: MutationSource = "request"): Promise<ProjectDto> {
  return db.transaction(async (tx) => {
    const archiving = b.status === "archived";
    if (archiving) await xactLock(tx, "spaceAdmins");
    const locked = await lockProject(tx, id);
    const ctx = archiving ? await currentMutationActor(tx, actor, "project.edit", source) : actor;
    const cur = dto(locked);
    let change = projectChanges(cur, b);
    let held: string | null = null;
    if (change?.after.status === "archived") {
      const next = { ...locked, name: b.name ?? locked.name, description: b.description === undefined ? locked.description : b.description || null };
      held = (await requestApproval(tx, ctx, { module: "projects", kind: "archive", subjectId: id, label: next.name, href: `/projects/${id}`, note, context: archiveContext(next) }))?.id ?? null;
      if (held) change = projectChanges(cur, { ...b, status: undefined });
    }
    if (!change) return (await withPending(tx, [locked]))[0]!;
    let row: Row;
    try {
      [row] = await tx.update(projects).set({ ...change.after, updatedAt: NOW }).where(eq(projects.id, id)).returning() as [Row];
    } catch (e) {
      throw isUniqueViolation(e) ? DUPLICATE() : e;
    }
    await recordActivity(tx, ctx, { action: "project.update", target: { type: "project", id, label: row.name }, before: change.before, after: change.after });
    return (await withPending(tx, [row]))[0]!;
  });
}

/** What a binding's rules may test of a project being archived (the trigger's fields). */
const archiveContext = (r: Pick<Row, "name" | "description" | "createdAt">) => ({
  "project.name": r.name, "project.description": r.description ?? "", "project.age_days": Math.floor((Date.now() - r.createdAt.getTime()) / 86_400_000),
});

/**
 * The approval triggers of the projects module (registered by modules/index.ts): archiving a project. Approved, the
 * project is archived as the decider, with its own activity entry; one deleted or archived meanwhile stays as it is.
 */
export const projectTriggers = (): TriggerDef[] => [{
  module: "projects", kind: "archive", label: "Archive a project", viewPerm: "project.view",
  description: "Archiving a project waits for the workflow the rules pick; until then it stays active.",
  fields: [
    { key: "project.name", label: "Name", kind: "text" },
    { key: "project.description", label: "Description", kind: "text" },
    { key: "project.age_days", label: "Age in days", kind: "number" },
  ],
  onApproved: async (tx, ctx, rq) => {
    const [r] = await tx.select().from(projects).where(eq(projects.id, rq.subjectId)).for("update");
    if (!r || r.status === "archived") return { applied: false };
    await tx.update(projects).set({ status: "archived", updatedAt: NOW }).where(eq(projects.id, r.id));
    await recordActivity(tx, ctx, { action: "project.update", target: { type: "project", id: r.id, label: r.name }, before: { status: r.status }, after: { status: "archived" } });
    return { applied: true };
  },
}];

/** Deletes a project; its entry keeps what it was. A request waiting to archive it is cancelled (it has nothing left to change). */
export async function deleteProject(actor: Ctx, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    await xactLock(tx, "spaceAdmins");
    const p = dto(await lockProject(tx, id));
    const ctx = await currentMutationActor(tx, actor, "project.delete", "request");
    await cancelPending(tx, ctx, "projects", id, "Its project was deleted.");
    await tx.delete(projects).where(eq(projects.id, id));
    await recordActivity(tx, ctx, { action: "project.delete", target: { type: "project", id, label: p.name }, before: p });
  });
}

/** GET /v1/projects/facets: projects per status, with the other filters applied. */
export async function projectFacets(q: ProjectListQuery): Promise<FacetsDto> {
  return { status: facetOf(await db.select({ v: projects.status, n: countN }).from(projects).where(projectWhere({ ...q, status: undefined })).groupBy(projects.status)) };
}
