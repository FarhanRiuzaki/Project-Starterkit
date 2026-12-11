// /v1/approvals (the inbox), /v1/approval-requests/:id (one request, deciding it), /v1/workflows (the library) and
// /v1/approval-triggers (the registered triggers and their bindings), DEC-052. Any signed-in user reads the inbox (it
// shows what they may see); who decides a request follows its chain (checked in the service: the guard can't know
// the chain). workflow.view reads the library and the bindings, workflow.manage edits them.
import { Elysia } from "elysia";
import { ApprovalListQuery, ApproveBody, OverrideBody, RejectBody } from "@starterkit/shared/contracts/approvals";
import { CreateWorkflowBody, ReviewVersionBody, SaveBindingBody, SaveChainBody, WorkflowListQuery } from "@starterkit/shared/contracts/workflows";
import { RoleOptionQuery } from "@starterkit/shared/contracts/rbac";
import { spaceRoleOptions } from "../spaces";
import { body, idParam } from "../../kernel/parse";
import { guard } from "../auth";
import { approveRequest, cancelRequest, overrideRequest, rejectRequest, requestView } from "./requests";
import { approvalFacets, approvalPage } from "./service";
import {
  archiveWorkflow, createWorkflow, deleteBinding, discardBinding, discardWorkflowDraft, reviewBinding, reviewWorkflowDraft, saveBinding, saveWorkflowDraft, startWorkflowDraft,
  submitBinding, submitWorkflowDraft, triggerList, workflowDetail, workflowPage,
} from "./workflows";

export const approvalsController = () => new Elysia().use(guard)
  .get("/v1/approvals", ({ ctx, query }) => approvalPage(ctx, query), { query: ApprovalListQuery, guard: null })
  .get("/v1/approvals/facets", ({ ctx, query }) => approvalFacets(ctx, query), { query: ApprovalListQuery, guard: null })
  .get("/v1/approval-requests/:id", ({ ctx, params }) => requestView(ctx, idParam(params.id, "request")), { guard: null })
  // deciding a request: whoever its chain's current level names (approve, reject), a Superadmin by override, its asker cancels
  .post("/v1/approval-requests/:id/approve", async (c) => {
    const b = await body(c, ApproveBody);
    return approveRequest(c.ctx, idParam(c.params.id, "request"), b);
  }, { guard: null })
  .post("/v1/approval-requests/:id/reject", async (c) => {
    const b = await body(c, RejectBody);
    return rejectRequest(c.ctx, idParam(c.params.id, "request"), b);
  }, { guard: null })
  .post("/v1/approval-requests/:id/override", async (c) => {
    const b = await body(c, OverrideBody);
    return overrideRequest(c.ctx, idParam(c.params.id, "request"), b);
  }, { guard: null })
  .post("/v1/approval-requests/:id/cancel", ({ ctx, params }) => cancelRequest(ctx, idParam(params.id, "request")), { guard: null })
  // the library
  .get("/v1/workflows", ({ query }) => workflowPage(query), { query: WorkflowListQuery, guard: "workflow.view" })
  .post("/v1/workflows", async (c) => {
    const b = await body(c, CreateWorkflowBody);
    c.set.status = 201;
    return createWorkflow(c.ctx, b);
  }, { guard: "workflow.manage" })
  .get("/v1/workflows/space-roles", ({ query }) => spaceRoleOptions(query), { query: RoleOptionQuery, guard: "workflow.view" })
  .get("/v1/workflows/:id", ({ ctx, params }) => workflowDetail(ctx, idParam(params.id, "workflow")), { guard: "workflow.view" })
  .post("/v1/workflows/:id/draft", ({ ctx, params }) => startWorkflowDraft(ctx, idParam(params.id, "workflow")), { guard: "workflow.manage" })
  .patch("/v1/workflows/:id/draft", async (c) => {
    const b = await body(c, SaveChainBody);
    return saveWorkflowDraft(c.ctx, idParam(c.params.id, "workflow"), b);
  }, { guard: "workflow.manage" })
  .post("/v1/workflows/:id/draft/submit", ({ ctx, params }) => submitWorkflowDraft(ctx, idParam(params.id, "workflow")), { guard: "workflow.manage" })
  .post("/v1/workflows/:id/draft/discard", async ({ ctx, params }) => Response.json(await discardWorkflowDraft(ctx, idParam(params.id, "workflow"))), { guard: "workflow.manage" })
  .post("/v1/workflows/:id/review/approve", async (c) => {
    const b = await body(c, ReviewVersionBody);
    return reviewWorkflowDraft(c.ctx, idParam(c.params.id, "workflow"), b, "approve");
  }, { guard: "workflow.manage" })
  .post("/v1/workflows/:id/review/reject", async (c) => {
    const b = await body(c, ReviewVersionBody);
    return reviewWorkflowDraft(c.ctx, idParam(c.params.id, "workflow"), b, "reject");
  }, { guard: "workflow.manage" })
  .post("/v1/workflows/:id/archive", ({ ctx, params }) => archiveWorkflow(ctx, idParam(params.id, "workflow")), { guard: "workflow.manage" })
  // the triggers modules registered and their bindings
  .get("/v1/approval-triggers", ({ ctx }) => triggerList(ctx), { guard: "workflow.view" })
  .put("/v1/approval-triggers/:module/:kind", async (c) => {
    const b = await body(c, SaveBindingBody);
    return saveBinding(c.ctx, c.params.module, c.params.kind, b);
  }, { guard: "workflow.manage" })
  .delete("/v1/approval-triggers/:module/:kind", ({ ctx, params }) => deleteBinding(ctx, params.module, params.kind), { guard: "workflow.manage" })
  // a binding change is reviewed like a workflow version: its maker sends it, another workflow manager publishes it
  .post("/v1/approval-triggers/:module/:kind/draft/submit", ({ ctx, params }) => submitBinding(ctx, params.module, params.kind), { guard: "workflow.manage" })
  .post("/v1/approval-triggers/:module/:kind/draft/discard", ({ ctx, params }) => discardBinding(ctx, params.module, params.kind), { guard: "workflow.manage" })
  .post("/v1/approval-triggers/:module/:kind/review/approve", async (c) => {
    const b = await body(c, ReviewVersionBody);
    return reviewBinding(c.ctx, c.params.module, c.params.kind, b, "approve");
  }, { guard: "workflow.manage" })
  .post("/v1/approval-triggers/:module/:kind/review/reject", async (c) => {
    const b = await body(c, ReviewVersionBody);
    return reviewBinding(c.ctx, c.params.module, c.params.kind, b, "reject");
  }, { guard: "workflow.manage" });
