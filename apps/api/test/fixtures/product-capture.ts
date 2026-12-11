// Dedicated visual data. No import of this file exists in production or the ordinary demo seed.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { and, eq, getTableColumns, inArray, sql } from "drizzle-orm";
import { CreateWorkflowBody, ReviewVersionBody, SaveBindingBody } from "@starterkit/shared/contracts/workflows";
import { UpdateProjectBody } from "@starterkit/shared/contracts/projects";
import type { Ctx } from "../../src/modules/auth";
import reference from "../../../web/tests/e2e/capture/reference.json" with { type: "json" };

if (process.env.NODE_ENV !== "test" || process.env.E2E_PRODUCT_CAPTURE !== "1"
  || !new URL(process.env.DATABASE_URL!).pathname.endsWith("_capture_e2e")) {
  throw new Error("Product capture seed requires test mode and a dedicated _capture_e2e database.");
}
if (Date.now() !== Date.parse(reference.now)) throw new Error("Load the capture clock before the capture seed.");

const { createDatabase, resetSchema, migrateJobs } = await import("../../src/db/migrate");
await createDatabase(process.env.DATABASE_URL!);
const { client, db } = await import("../../src/kernel/db");
const { seedSystem } = await import("../../src/db/seed/system");
const { roles, userRoles } = await import("../../src/modules/rbac");
const { users } = await import("../../src/modules/users");
const { activity, authLog } = await import("../../src/modules/audit");
const { createSession, hashPassword, sessions, permsOf, rolesOf, providersOf, sessionPermissions, toUserRow } = await import("../../src/modules/auth");
const { projects, projectTriggers, updateProject } = await import("../../src/modules/projects");
const { registerTriggers, createWorkflow, submitWorkflowDraft, reviewWorkflowDraft, saveBinding, submitBinding, reviewBinding,
  approveRequest, approvalRequests, approvalDecisions, workflows, workflowVersions, approvalBindings, approvalBindingVersions } = await import("../../src/modules/approvals");
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = (days: number) => new Date(Date.parse(reference.now) - days * 86_400_000);
try {
  await resetSchema(client);
  await migrateJobs();
  await seedSystem(db, {});
  const roleIds = new Map((await db.select().from(roles)).map((r) => [r.name, r.id]));
  const passwordHash = await hashPassword("Password123!");
  const names = ["Super Admin", "Admin User", "Alya Pratama", "Bima Wijaya", "Citra Santoso", "Dewa Lestari",
    "Eka Hidayat", "Farah Kusuma", "Gilang Nugroho", "Hana Saputra", "Indra Rahma", "Juli Utama", "Kirana Pratama",
    "Laksmi Wijaya", "Mira Santoso", "Nanda Lestari", "Oka Hidayat", "Putri Kusuma", "Raka Nugroho", "Sinta Saputra"];
  await db.insert(users).values(names.map((name, i) => ({
    id: id(i + 1), name, passwordHash, username: i === 0 ? "superadmin" : i === 1 ? "admin" : `member${i + 1}`,
    email: i === 0 ? "superadmin@example.com" : i === 1 ? "admin@example.com" : `member${i + 1}@example.com`,
    isActive: i !== 5, lastLoginAt: i === 5 ? null : at(i === 1 ? 8 : i + 1), createdAt: at(30 + i), updatedAt: at(30 + i),
  })));
  await db.insert(userRoles).values(names.map((_, i) => ({ userId: id(i + 1), roleId: roleIds.get(i === 0 ? "Superadmin" : i < 4 ? "Admin" : "Viewer")! })));
  await db.insert(activity).values(Array.from({ length: 8 }, (_, i) => ({
    id: id(100 + i), at: at(i + 1), actorId: id(1), actorName: names[0]!, action: "user.update", targetType: "user",
    targetId: reference.adminId, targetLabel: names[1]!, before: { name: "Admin" }, after: { name: names[1]! },
  })));
  await db.insert(authLog).values(Array.from({ length: 28 }, (_, i) => ({
    id: id(200 + i), at: at(i / 2 + 0.1), userId: id(2), login: "admin@example.com",
    event: i % 3 ? "login_success" : "login_failed", method: "password", ip: "127.0.0.1", device: "Chrome on macOS", location: null,
  })));
  // A real, partially approved request. These actors use their persisted roles/permissions, without extra sessions
  // or sign-ins changing the existing Dashboard and user captures.
  const actors: Ctx[] = [];
  for (const userId of [id(2), id(3)]) {
    const [u] = await db.select({ ...getTableColumns(users), roles: rolesOf(users.id), connected: providersOf(users.id), perms: permsOf(users.id) })
      .from(users).where(eq(users.id, userId));
    if (!u || !u.perms.includes("workflow.manage") || !u.perms.includes("project.edit")) throw new Error("Capture approver permissions missing.");
    actors.push({ user: toUserRow(u), ...sessionPermissions(u.perms), sid: "", reauthFresh: false, client: { ip: "unknown", ua: "product-capture" }, requestId: Bun.randomUUIDv7() });
  }
  const [maker, checker] = actors as [Ctx, Ctx];
  registerTriggers(projectTriggers());
  const workflow = await createWorkflow(maker, CreateWorkflowBody.parse({ spec: { name: "Project archive review", levels: [
    { name: "Project review", groups: [{ roles: [], users: [checker.user.id], need: { kind: "any" } }] },
    { name: "Final review", groups: [{ roles: [], users: [id(1)], need: { kind: "any" } }] },
  ] } }));
  await submitWorkflowDraft(maker, workflow.id);
  await reviewWorkflowDraft(checker, workflow.id, ReviewVersionBody.parse({}), "approve");
  await saveBinding(maker, "projects", "archive", SaveBindingBody.parse({ spec: { rules: [
    { name: "Projects at least 14 days old", when: { all: [{ field: "project.age_days", op: "gte", value: "14" }] }, workflowId: workflow.id },
  ], otherwise: null } }));
  await submitBinding(maker, "projects", "archive");
  await reviewBinding(checker, "projects", "archive", ReviewVersionBody.parse({}), "approve");
  await db.insert(projects).values({ id: id(300), name: "Borobudur", description: "Completed field rollout; archive after final review.", createdAt: at(30), updatedAt: at(30) });
  const held = await updateProject(maker, id(300), UpdateProjectBody.parse({ status: "archived" }), "The rollout is complete. Please check before archiving.");
  if (!held.pendingApproval) throw new Error("Capture archive must wait for approval.");
  await approveRequest(checker, held.pendingApproval, { note: "No open work remains." });
  // SQL now() is deliberately real. Normalize only these fixture-owned rows after service writes.
  await db.update(approvalRequests).set({ requestedAt: at(2) }).where(eq(approvalRequests.id, held.pendingApproval));
  await db.update(approvalDecisions).set({ at: at(1) }).where(eq(approvalDecisions.requestId, held.pendingApproval));
  await db.update(workflows).set({ createdAt: at(40) }).where(eq(workflows.id, workflow.id));
  const versionDates = { createdAt: at(40), updatedAt: at(38), submittedAt: at(39), decidedAt: at(38) };
  await db.update(workflowVersions).set(versionDates).where(eq(workflowVersions.workflowId, workflow.id));
  const binding = and(eq(approvalBindings.module, "projects"), eq(approvalBindings.kind, "archive"));
  await db.update(approvalBindings).set({ updatedAt: at(38) }).where(binding);
  await db.update(approvalBindingVersions).set(versionDates).where(and(eq(approvalBindingVersions.module, "projects"), eq(approvalBindingVersions.kind, "archive")));
  // Audit is append-only: recreate the service rows with their content intact, outside the existing dashboard's
  // recent five entries. This guarded bootstrap owns these targets; never disable the production trigger.
  const serviceActivity = await db.select().from(activity).where(inArray(activity.targetId, [workflow.id, held.pendingApproval, "projects.archive"]));
  await db.transaction(async tx => {
    await tx.delete(activity).where(inArray(activity.id, serviceActivity.map(r => r.id)));
    await tx.insert(activity).values(serviceActivity.map((r, i) => ({ ...r, at: new Date(at(37).getTime() + i * 1000) })));
  });
  const [request] = await db.select().from(approvalRequests).where(eq(approvalRequests.id, held.pendingApproval));
  const decisions = await db.select().from(approvalDecisions).where(eq(approvalDecisions.requestId, held.pendingApproval));
  const [wf] = await db.select().from(workflows).where(eq(workflows.id, workflow.id));
  const versions = await db.select().from(workflowVersions).where(eq(workflowVersions.workflowId, workflow.id));
  const bindings = await db.select().from(approvalBindings).where(binding);
  const bindingVersions = await db.select().from(approvalBindingVersions).where(and(eq(approvalBindingVersions.module, "projects"), eq(approvalBindingVersions.kind, "archive")));
  if (request?.status !== "pending" || request.currentLevel !== 1 || request.decidedAt !== null
    || request.requestedAt.getTime() !== at(2).getTime() || decisions.length !== 1 || decisions[0]!.at.getTime() !== at(1).getTime()) throw new Error("Capture request dates or state drifted.");
  for (const row of [wf, ...versions, ...bindings, ...bindingVersions]) {
    for (const [key, value] of Object.entries(row!)) {
      if (key.endsWith("At") && value instanceof Date && (value < at(40) || value > at(38))) throw new Error(`Unpinned capture ${key}.`);
    }
  }
  // Session validity uses PostgreSQL now(), deliberately independent of the rendering clock.
  const session = await createSession(db, { userId: id(1), method: "password", client: { ip: "127.0.0.1", ua: "capture" } });
  // Assert the fixture's named detail record before publishing the session.
  if (!(await db.select().from(users).where(eq(users.id, reference.adminId))).length) throw new Error("Missing capture detail user.");
  const scratch = path.resolve(".superpowers/scratch", process.env.E2E_SCRATCH ?? "e2e");
  mkdirSync(scratch, { recursive: true });
  // Record the genuinely unpinned database clock and rows written with SQL defaults, without session credentials.
  const [ambient] = await db.execute<{ databaseNow: string }>(sql`select now()::text as "databaseNow"`);
  const [role] = await db.select({ createdAt: roles.createdAt }).from(roles).limit(1);
  const [live] = await db.select({ createdAt: sessions.createdAt, expiresAt: sessions.expiresAt }).from(sessions).where(eq(sessions.id, session.id));
  writeFileSync(path.join(scratch, "capture-clock.json"), JSON.stringify({
    reference: reference.now, databaseNow: ambient!.databaseNow, roleCreatedAt: role!.createdAt, session: live,
  }, null, 2));
  writeFileSync(path.join(scratch, "capture-session.json"), JSON.stringify({ token: session.token }), { mode: 0o600 });
  console.info(`Product capture seed: ${names.length} users at ${reference.now}; real session expiry clock.`);
} finally {
  await client.close();
}
