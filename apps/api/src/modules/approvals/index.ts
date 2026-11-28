// Public API of the approvals module (DEC-052): its routes; the registry a module registers its triggers in; what an
// owning module calls inside its transaction (requestApproval, pendingRequests); the maker-checker version helpers
// integrations shares.
export { approvalsController } from "./controller";
export { type ApprovalSubject, registerTriggers, type TriggerDef } from "./registry";
export { cancelPending, pendingRequests, requestApproval } from "./requests";
export { approvalBindings, approvalBindingVersions, approvalDecisions, approvalRequests, workflows, workflowVersions } from "./schema";
export { assertMaker, reviewCode, reviewRule, userNames, type VersionRow, versionDto, versionPeople } from "./versions";
