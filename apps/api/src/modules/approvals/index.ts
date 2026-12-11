// Public API of the approvals module (DEC-052): its routes; the registry a module registers its triggers in; what an
// owning module calls inside its transaction (requestApproval, pendingRequests); the maker-checker version helpers
// integrations shares; the services the demo seed calls as the routes do (db/seed/approvals.ts).
export { approvalsController } from "./controller";
export { type ApprovalSubject, registerTriggers, type TriggerDef } from "./registry";
export { approveRequest, cancelPending, pendingRequests, rejectRequest, requestApproval } from "./requests";
export { approvalBindings, approvalBindingVersions, approvalDecisions, approvalRequests, workflows, workflowVersions } from "./schema";
export {
  createWorkflow, reviewBinding, reviewWorkflowDraft, saveBinding, submitBinding, submitWorkflowDraft, triggerList, workflowDetail,
} from "./workflows";
export { assertMaker, reviewCode, reviewRule, userNames, type VersionRow, versionDto, versionPeople } from "./versions";

export { workflowNotifications } from "./notifications";
export { assertRoleUnreferenced, assertWorkflowRoleReferences } from "./role-references";
export { approvalRecipientHandlers, enqueueApprovalRecipients, removeApprovalRecipient } from "./recipient-jobs";
