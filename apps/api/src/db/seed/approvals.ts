import { CreateWorkflowBody, ReviewVersionBody, SaveBindingBody } from "@starterkit/shared/contracts/workflows";
import { ApproveBody, RejectBody } from "@starterkit/shared/contracts/approvals";
import { UpdateProjectBody } from "@starterkit/shared/contracts/projects";
import type { PermissionName } from "@starterkit/shared/permissions";
import { and, asc, eq, getTableColumns } from "drizzle-orm";
import { db } from "../../kernel/db";
import { log } from "../../kernel/log";
import {
  approvalBindings, approvalRequests, approveRequest, createWorkflow, registerTriggers, rejectRequest, reviewBinding, reviewWorkflowDraft, saveBinding,
  submitBinding, submitWorkflowDraft, triggerList, workflowDetail, workflows,
} from "../../modules/approvals";
import { type Ctx, permsOf, providersOf, rolesOf, toUserRow } from "../../modules/auth";
import { projects, projectTriggers, updateProject } from "../../modules/projects";
import { users } from "../../modules/users";

const WORKFLOW = "Project archive review";
const RULE = "Projects older than two weeks";
/** The demo projects (demo.ts, all active and 22 to 60 days old there) whose archiving the demo asks for, and how each ends. */
export const DEMO_REQUESTS = [
  { project: "Borobudur", outcome: "pending" },
  { project: "Cendana", outcome: "approved", note: "No open work left." },
  { project: "Elang", outcome: "rejected", note: "Still in use by the field team." },
] as const;

/**
 * A demo user as the guard would hand them to a route: their current roles and permissions, refused without the
 * permissions the routes the demo calls need (the route guard isn't in the service).
 */
async function actor(username: string, needs: readonly PermissionName[]): Promise<Ctx> {
  const [r] = await db.select({ ...getTableColumns(users), roles: rolesOf(users.id), connected: providersOf(users.id), perms: permsOf(users.id) })
    .from(users).where(and(eq(users.username, username), eq(users.isActive, true)));
  if (!r) throw new Error(`The approval demo needs the active demo user ${username}; run the demo seed first.`);
  const perms = new Set(r.perms);
  const missing = needs.filter((p) => !perms.has(p));
  if (missing.length) throw new Error(`The approval demo needs ${missing.join(", ")} for ${username}.`);
  return { user: toUserRow(r), sid: "", perms, reauthFresh: false, client: { ip: "unknown", ua: "db:seed:demo" }, requestId: Bun.randomUUIDv7() };
}

/**
 * The approval demo on top of seedDemo (D7), through the approvals services as the routes call them: Super Admin makes
 * the workflow "Project archive review" (one level: anyone holding Admin or Approver) and the projects.archive binding
 * (rule: projects older than two weeks; a newer one archives at once), Admin User publishes both; Super Admin asks to
 * archive the DEMO_REQUESTS projects and Admin User approves one and rejects one, so one waits for Admin, every
 * Admin holder and the default approver. Refused in production; each step is skipped when done, so a second run adds
 * nothing; a projects.archive binding someone else made is left alone, and so are the requests.
 */
export async function seedApprovalDemo(env: Record<string, string | undefined> = process.env): Promise<void> {
  if (env.NODE_ENV === "production") throw new Error("The approval demo is refused when NODE_ENV=production.");
  registerTriggers(projectTriggers());
  const maker = await actor("superadmin", ["workflow.manage", "project.edit"]);
  const checker = await actor("admin", ["workflow.manage"]);

  const [found] = await db.select({ id: workflows.id }).from(workflows).where(eq(workflows.name, WORKFLOW));
  const workflowId = found?.id ?? (await createWorkflow(maker, CreateWorkflowBody.parse({
    spec: { name: WORKFLOW, levels: [{ name: "Review", groups: [{ roles: ["Admin", "Approver"], users: [], need: { kind: "any" } }] }] },
  }))).id;
  const w = await workflowDetail(maker, workflowId);
  if (!w.published) {
    if (w.open?.status === "draft") await submitWorkflowDraft(maker, workflowId);
    await reviewWorkflowDraft(checker, workflowId, ReviewVersionBody.parse({}), "approve");
  }

  const t = (await triggerList(maker)).items.find((x) => x.module === "projects" && x.kind === "archive")!;
  if (!t.binding) {
    if (!t.open) {
      await saveBinding(maker, "projects", "archive", SaveBindingBody.parse({
        spec: { rules: [{ name: RULE, when: { all: [{ field: "project.age_days", op: "gte", value: "14" }] }, workflowId }], otherwise: null },
      }));
    }
    if (t.open?.status !== "in_review") await submitBinding(maker, "projects", "archive");
    await reviewBinding(checker, "projects", "archive", ReviewVersionBody.parse({}), "approve");
  }
  const [live] = await db.select({ spec: approvalBindings.spec }).from(approvalBindings).where(and(eq(approvalBindings.module, "projects"), eq(approvalBindings.kind, "archive")));
  if (!(live?.spec as { rules: { name: string; workflowId: string }[] }).rules.some((r) => r.name === RULE && r.workflowId === workflowId)) {
    log.info("approval demo: projects.archive has another binding; demo requests skipped");
    return;
  }

  for (const d of DEMO_REQUESTS) {
    const [p] = await db.select().from(projects).where(eq(projects.name, d.project));
    if (!p) continue;
    let [rq] = await db.select({ id: approvalRequests.id, status: approvalRequests.status }).from(approvalRequests)
      .where(and(eq(approvalRequests.module, "projects"), eq(approvalRequests.subjectId, p.id))).orderBy(asc(approvalRequests.requestedAt)).limit(1);
    if (!rq) {
      if (p.status !== "active") continue;
      const held = (await updateProject(maker, p.id, UpdateProjectBody.parse({ status: "archived" }))).pendingApproval;
      if (!held) throw new Error(`The approval demo expected archiving ${d.project} to wait for approval.`);
      rq = { id: held, status: "pending" };
    }
    if (rq.status !== "pending" || d.outcome === "pending") continue;
    if (d.outcome === "approved") await approveRequest(checker, rq.id, ApproveBody.parse({ note: d.note }));
    else await rejectRequest(checker, rq.id, RejectBody.parse({ note: d.note }));
  }
}
