import { registerNotifications } from "../../modules/notifications";
import { workflowNotifications } from "../../modules/approvals";
import { CreateWorkflowBody, ReviewVersionBody, SaveBindingBody } from "@starterkit/shared/contracts/workflows";
import { ApproveBody, RejectBody } from "@starterkit/shared/contracts/approvals";
import { UpdateProjectBody } from "@starterkit/shared/contracts/projects";
import type { PermissionName } from "@starterkit/shared/permissions";
import { and, eq, getTableColumns } from "drizzle-orm";
import { db } from "../../kernel/db";
import { log } from "../../kernel/log";
import { specHash } from "../../kernel/versions";
import {
  approvalBindingVersions, approvalRequests, approveRequest, createWorkflow, registerTriggers, rejectRequest, reviewBinding, reviewWorkflowDraft, saveBinding,
  submitBinding, submitWorkflowDraft, triggerList, workflowDetail, workflows,
} from "../../modules/approvals";
import { type Ctx, permsOf, providersOf, rolesOf, sessionPermissions, toUserRow } from "../../modules/auth";
import { projects, projectTriggers, updateProject } from "../../modules/projects";
import { users } from "../../modules/users";

const WORKFLOW = "Project archive review";
const RULE = "Projects at least 14 days old";
/** The note on each request the demo asks for: its mark (no route writes a note on a project's archive request). */
export const DEMO_NOTE = "Example request from the demo seed.";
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
  const access = sessionPermissions(r.perms);
  const missing = needs.filter((p) => !access.perms.has(p));
  if (missing.length) throw new Error(`The approval demo needs ${missing.join(", ")} for ${username}.`);
  return { user: toUserRow(r), sid: "", ...access, reauthFresh: false, client: { ip: "unknown", ua: "db:seed:demo" }, requestId: Bun.randomUUIDv7() };
}

/**
 * The approval demo on top of seedDemo (D7), through the approvals services as the routes call them: Super Admin makes
 * the workflow "Project archive review" (one level: anyone holding Admin or Approver) and the projects.archive binding
 * (rule: projects at least 14 days old; a newer one archives at once), Admin User publishes both; Super Admin asks to
 * archive the DEMO_REQUESTS projects and Admin User approves one and rejects one, so one waits for Admin, every
 * Admin holder and the default approver. Refused in production; each step is skipped when done, so a second run adds
 * nothing.
 * It acts only on what it made, told apart before any step: a workflow or binding version is the seed's when Super
 * Admin made it and its spec is the demo's (specHash); a request is when Super Admin asked it through the demo
 * workflow with DEMO_NOTE, which no route can write (PATCH /v1/projects sends no note). Anything else (another
 * version of the binding or a workflow of that name, a request someone else or Super Admin made by hand) is left as
 * it is, logged, and the steps that need it are skipped.
 */
export async function seedApprovalDemo(env: Record<string, string | undefined> = process.env): Promise<void> {
  registerNotifications(workflowNotifications());
  if (env.NODE_ENV === "production") throw new Error("The approval demo is refused when NODE_ENV=production.");
  registerTriggers(projectTriggers());
  const maker = await actor("superadmin", ["workflow.manage", "project.edit"]);
  const checker = await actor("admin", ["workflow.manage"]);
  const mine = (v: { maker?: { id: string } | null; makerId?: string | null; spec: unknown } | null | undefined, spec: unknown) =>
    !!v && (v.maker?.id ?? v.makerId) === maker.user.id && specHash(v.spec) === specHash(spec);

  // Unprefixed workflow selectors still match global role names. Dedicated space roles use their stable keys.
  const chain = CreateWorkflowBody.parse({ spec: { name: WORKFLOW, levels: [{ name: "Review", groups: [{ roles: ["Admin", "Approver"], users: [], need: { kind: "any" } }] }] } });
  const [found] = await db.select({ id: workflows.id }).from(workflows).where(eq(workflows.name, WORKFLOW));
  const workflowId = found?.id ?? (await createWorkflow(maker, chain, "demo-seed")).id;
  const w = await workflowDetail(maker, workflowId);
  if (w.published ? !mine(w.published, chain.spec) : !mine(w.open, chain.spec)) {
    log.info(`approval demo: a workflow named ${WORKFLOW} that the demo did not make exists; demo skipped`);
    return;
  }
  if (!w.published) {
    if (w.open!.status === "draft") await submitWorkflowDraft(maker, workflowId, "demo-seed");
    await reviewWorkflowDraft(checker, workflowId, ReviewVersionBody.parse({}), "approve", "demo-seed");
  }

  const binding = SaveBindingBody.parse({
    spec: { rules: [{ name: RULE, when: { all: [{ field: "project.age_days", op: "gte", value: "14" }] }, workflowId }], otherwise: null },
  });
  const t = (await triggerList(maker)).items.find((x) => x.module === "projects" && x.kind === "archive")!;
  if (t.binding) {
    const [live] = await db.select().from(approvalBindingVersions)
      .where(and(eq(approvalBindingVersions.module, "projects"), eq(approvalBindingVersions.kind, "archive"), eq(approvalBindingVersions.status, "published")));
    if (!mine(live, binding.spec)) {
      log.info("approval demo: projects.archive has a binding the demo did not make; demo requests skipped");
      return;
    }
  } else {
    if (t.open && !mine(t.open, binding.spec)) {
      log.info("approval demo: projects.archive has a change the demo did not make; left as it is, demo requests skipped");
      return;
    }
    if (!t.open) await saveBinding(maker, "projects", "archive", binding);
    if (t.open?.status !== "in_review") await submitBinding(maker, "projects", "archive");
    await reviewBinding(checker, "projects", "archive", ReviewVersionBody.parse({}), "approve", "demo-seed");
  }

  for (const d of DEMO_REQUESTS) {
    const [p] = await db.select().from(projects).where(eq(projects.name, d.project));
    if (!p) continue;
    const asked = await db.select().from(approvalRequests).where(and(eq(approvalRequests.module, "projects"), eq(approvalRequests.subjectId, p.id)));
    let rq = asked.find((r) => r.requestedBy === maker.user.id && r.workflowId === workflowId && r.note === DEMO_NOTE);
    if (!rq) {
      if (asked.some((r) => r.status === "pending")) {
        log.info(`approval demo: ${d.project} has a request the demo did not make; left as it is`);
        continue;
      }
      if (p.status !== "active") continue;
      const held = (await updateProject(maker, p.id, UpdateProjectBody.parse({ status: "archived" }), DEMO_NOTE, "demo-seed")).pendingApproval;
      if (!held) throw new Error(`The approval demo expected archiving ${d.project} to wait for approval.`);
      [rq] = await db.select().from(approvalRequests).where(eq(approvalRequests.id, held));
    }
    if (rq!.status !== "pending" || d.outcome === "pending") continue;
    if (d.outcome === "approved") await approveRequest(checker, rq!.id, ApproveBody.parse({ note: d.note }), "demo-seed");
    else await rejectRequest(checker, rq!.id, RejectBody.parse({ note: d.note }), "demo-seed");
  }
}
