// API contract for the backend: one JSON Schema (draft 2020-12) per zod contract in packages/shared/src/contracts/*, written
// to docs/api/schemas/<Name>.json with zod's own z.toJSONSchema. Request schemas (names ending in Body or Query) are
// emitted as the client sends them (fields with a default are optional); every other schema as the server answers.
// Page answers and the two answer shapes no screen parses are composed below from the contracts.
// It also rewrites the activity action table in docs/api/README.md (between the actions:start/end markers) from the
// action vocabulary (ACTION_LABEL) and the before/after shapes below.
// Usage: bun run api:schemas (rewrites the folder and the table). src/test/api-contract.test.ts fails when either drifts.
// Limits: refinements across fields (date range, CreateUserBody password/invite, UpdateRoleBody add/remove) and the
// permission catalog check are code, not JSON Schema; docs/api/README.md states them.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { ACTION_LABEL } from "@starterkit/shared/audit";
import * as approvals from "@starterkit/shared/contracts/approvals";
import * as audit from "@starterkit/shared/contracts/audit";
import * as auth from "@starterkit/shared/contracts/auth";
import * as common from "@starterkit/shared/contracts/common";
import * as dashboard from "@starterkit/shared/contracts/dashboard";
import * as integrations from "@starterkit/shared/contracts/integrations";
import * as mappings from "@starterkit/shared/contracts/mappings";
import * as me from "@starterkit/shared/contracts/me";
import * as notifications from "@starterkit/shared/contracts/notifications";
import * as projects from "@starterkit/shared/contracts/projects";
import * as rbac from "@starterkit/shared/contracts/rbac";
import * as reports from "@starterkit/shared/contracts/reports";
import * as spaces from "@starterkit/shared/contracts/spaces";
import * as users from "@starterkit/shared/contracts/users";
import * as workflows from "@starterkit/shared/contracts/workflows";

export const SCHEMA_DIR = path.resolve(import.meta.dirname, "../../../docs/api/schemas");

/** `Page<T>` (contracts/common.ts) for one item schema. */
const pageOf = (item: z.ZodType) => z.object({
  items: z.array(item),
  total: z.number().int().min(0),
  page: z.number().int().min(1),
  pageSize: z.number().int(),
  totalCapped: z.boolean().optional(),
});

const COMPOSED = {
  NotificationPage: pageOf(notifications.NotificationDto),
  UserPage: pageOf(users.UserRowDto),
  SpaceRoleOptionPage: pageOf(rbac.SpaceRoleOptionDto),
  RoleOptionPage: pageOf(rbac.RoleOption),
  SessionPage: pageOf(me.SessionDto),
  TrustedDevicePage: pageOf(me.TrustedDeviceDto),
  SpacePage: pageOf(spaces.SpaceRowDto),
  SpaceMemberPage: pageOf(spaces.SpaceMemberDto),
  SpaceCandidatePage: pageOf(spaces.SpaceCandidateDto),
  UserSpacePage: pageOf(spaces.UserSpaceDto),
  SavedViewPage: pageOf(me.SavedViewDto),
  RolePage: pageOf(rbac.RoleDto),
  PermissionPage: pageOf(rbac.PermissionDto),
  ActivityPage: pageOf(audit.ActivityDto),
  AuthLogPage: pageOf(audit.AuthLogDto),
  ReportDestinationPage: pageOf(reports.ReportDestinationDto),
  ReportDestinationChoices: pageOf(reports.ReportDestinationChoice),
  ReportSendPage: pageOf(reports.ReportSendDto),
  ReportConfigurationPage: pageOf(reports.ReportConfigurationDto),
  ReportFilePage: pageOf(reports.ReportFileDto),
  ReportDatasetPage: pageOf(reports.ReportDatasetDto),
  MappingSpecBody: mappings.MappingSpec.out,
  MappingPage: pageOf(mappings.MappingDto),
  MappingSourcePage: pageOf(mappings.MappingSourceDto),
  ExecutionPage: pageOf(mappings.ExecutionDto),
  ReportTemplatePage: pageOf(reports.ReportTemplateDto),
  ProjectPage: pageOf(projects.ProjectDto),
  ApprovalPage: pageOf(approvals.ApprovalRowDto),
  WorkflowPage: pageOf(workflows.WorkflowRowDto),
  ConnectorPage: pageOf(integrations.ConnectorRowDto),
  ConnectorBindingPage: pageOf(integrations.ConnectorBindingDto),
  ConnectorCallPage: pageOf(integrations.ConnectorCallRowDto),
  OkDto: z.object({ ok: z.literal(true) }),
  TemporaryPasswordDto: z.object({ temporaryPassword: z.string() }),
};

/** File name → file text, for every zod schema the contract modules export plus the composed ones. */
export function apiSchemas(): Record<string, string> {
  const named = [approvals, audit, auth, common, dashboard, integrations, mappings, notifications, me, projects, rbac, reports, spaces, users, workflows, COMPOSED].flatMap((m) => Object.entries(m));
  const out: Record<string, string> = {};
  for (const [name, schema] of named) {
    if (!(schema instanceof z.ZodType)) continue;
    const file = `${name}.json`;
    if (file in out) throw new Error(`two contracts are named ${name}`);
    const { $schema, ...json } = z.toJSONSchema(schema, { io: /(Body|Query)$/.test(name) || name === "BulkUserFilter" ? "input" : "output" });
    out[file] = `${JSON.stringify({ $schema, title: name, ...json }, null, 2)}\n`;
  }
  return out;
}

/** Target type and before / after of each activity action, as the routes record them ("–" = null). */
export const ACTION_SHAPES: Record<string, [target: string, before: string, after: string]> = {
  "user.create": ["user", "–", "the new user ([UserDto](schemas/UserDto.json)) + `invited: boolean`"],
  "user.update": ["user", "changed fields only, of `name`, `username`, `email`, `roles`", "the same fields, new values"],
  "user.activate": ["user", "`{ isActive: false }`", "`{ isActive: true }`"],
  "user.deactivate": ["user", "`{ isActive: true }`", "`{ isActive: false }`"],
  "user.delete": ["user", "the user ([UserDto](schemas/UserDto.json))", "–"],
  "user.assign_role": ["user", "`{ roles }`", "`{ roles }` (bulk assign)"],
  "user.reset_password": ["user", "–", "– (the temporary password is never recorded)"],
  "user.session_end": ["user", "–", "`{ session: device }`"],
  "user.device_revoke": ["user", "–", "`{ device: label }`"],
  "role.create": ["role", "–", "`{ key, name, added: permissions, removed: [] }`"],
  "role.update": ["role", "`{ key, name }` (before)", "`{ key, name, added, removed }` (effective change only)"],
  "role.delete": ["role", "`{ key, name, permissions }`", "–"],
  "permission.create": ["permission (id and label: the new names, comma-joined)", "–", "`{ created: names }`"],
  "me.update": ["user (self)", "`{ name, email }`", "`{ name, email }`"],
  "me.password": ["user (self)", "–", "–"],
  "me.connect": ["user (self)", "–", "`{ provider }`"],
  "me.disconnect": ["user (self)", "`{ provider }`", "–"],
  "me.session_end": ["session (label: device)", "–", "–"],
  "me.device_revoke": ["device (label: device)", "–", "–"],
  "me.2fa_setup": ["user (self)", "–", "– (the secret is never recorded)"],
  "me.2fa_enable": ["user (self)", "–", "– (recovery codes are never recorded)"],
  "me.2fa_disable": ["user (self)", "–", "–"],
  "project.create": ["project", "–", "the new project ([ProjectDto](schemas/ProjectDto.json))"],
  "project.update": ["project", "changed fields only, of `name`, `description`, `status`", "the same fields, new values"],
  "project.delete": ["project", "the project ([ProjectDto](schemas/ProjectDto.json))", "–"],
  "space.create": ["space", "–", "the new space ([SpaceDto](schemas/SpaceDto.json))"],
  "space.update": ["space", "changed fields only, of `name`, `status`", "the same fields, new values"],
  "space.member_set": ["space", "`{ user: { id, name }, roles, roleNames }` (`[]` for a new member)", "`{ user: { id, name }, roles, roleNames }`"],
  "space.member_remove": ["space", "`{ user: { id, name }, roles, roleNames }`", "–"],
  "report.destination_create": ["report_destination", "–", "revision"],
  "report.destination_update": ["report_destination", "–", "revision"],
  "report.destination_delete": ["report_destination", "–", "revision"],
  "report.send": ["report_send", "–", "delivery state"],
  "report.send_result": ["report_send", "–", "delivery state"],
  "report.check_delivery": ["report_send", "–", "delivery state"],
  "report.configuration_create": ["report_configuration", "–", "design ID and masking mode"],
  "report.configuration_delete": ["report_configuration", "design ID and masking mode", "–"],
  "report.generate": ["report_file", "–", "version ID, sample and masking mode"],
  "report.download": ["report_file", "–", "size and checksum"],
  "mapping.create": ["mapping", "–", "initial version metadata"],
  "mapping.archive": ["mapping", "archive flag", "archive flag"],
  "mapping.draft": ["mapping", "–", "version metadata"],
  "mapping.save": ["mapping", "version metadata", "version metadata"],
  "mapping.discard": ["mapping", "version metadata", "–"],
  "mapping.submit": ["mapping", "–", "version metadata"],
  "mapping.publish": ["mapping", "version metadata", "version metadata and override reason"],
  "mapping.reject": ["mapping", "version metadata", "version metadata and override reason"],
  "mapping.queue": ["mapping", "–", "execution metadata"],
  "mapping.finish": ["mapping", "–", "execution outcome"],
  "report.create": ["report_template", "–", "template and initial version"],
  "report.archive": ["report_template", "template", "template"],
  "report.draft": ["report_template", "–", "version"],
  "report.save": ["report_template", "name and version", "name and version"],
  "report.activate": ["report_template", "dataset, draft and prior active version", "dataset, active and retired version"],
  "report.discard": ["report_template", "discarded version", "–"],
  "workflow.create": ["workflow", "–", "`{ name, levels }` (levels: how many)"],
  "workflow.save": ["workflow", "–", "`{ version, levels }`; a new draft: `{ version, from }` (the live version it copies)"],
  "workflow.submit": ["workflow", "–", "`{ version }`"],
  "workflow.publish": ["workflow", "–", "`{ version, comment? }`, or `{ version, override }` (a Superadmin's own, the reason)"],
  "workflow.reject": ["workflow", "–", "`{ version, comment }`"],
  "workflow.discard": ["workflow", "`{ version }`", "–"],
  "workflow.archive": ["workflow", "`{ archived: false }`", "`{ archived: true }`"],
  "binding.save": ["approval_binding (id: `module.kind`, label: the trigger)", "–", "`{ version, spec }` (the draft, [BindingSpec](schemas/BindingSpec.json))"],
  "binding.delete": ["approval_binding (id: `module.kind`, label: the trigger)", "`{ spec }` (the live binding)", "`{ version }` (a draft that removes it)"],
  "binding.submit": ["approval_binding (id: `module.kind`, label: the trigger)", "–", "`{ version }`"],
  "binding.publish": ["approval_binding (id: `module.kind`, label: the trigger)", "`{ spec }` (the binding before); – when there was none", "`{ version, spec, comment? }` (`spec` null: removed), or `{ version, spec, override }`"],
  "binding.reject": ["approval_binding (id: `module.kind`, label: the trigger)", "–", "`{ version, comment }`"],
  "binding.discard": ["approval_binding (id: `module.kind`, label: the trigger)", "`{ version }`", "–"],
  "approval.request": ["approval_request (label: the subject)", "–", "`{ trigger, workflow, rule }`"],
  "approval.approve": ["approval_request (label: the subject)", "–", "`{ level, of, note? }`; the last level adds `final: true` and what the trigger answered"],
  "approval.reject": ["approval_request (label: the subject)", "–", "`{ level, note }`"],
  "approval.override": ["approval_request (label: the subject)", "–", "`{ level, reason }` and what the trigger answered"],
  "approval.cancel": ["approval_request (label: the subject)", "–", "`{ level }`; `reason` when its subject went (deleted)"],
  "integration.binding_create": ["connector_binding", "–", "`{ spaceId, connectorId, operationKeys, environments, enabled }`"],
  "integration.binding_update": ["connector_binding", "previous settings", "new settings"],
  "integration.binding_delete": ["connector_binding", "previous settings", "–"],
  "integration.create": ["connector", "–", "`{ name, operations }` (operations: how many)"],
  "integration.save": ["connector", "–", "`{ version, operations }`; a new draft: `{ version, from }`"],
  "integration.submit": ["connector", "–", "`{ version }`"],
  "integration.publish": ["connector", "–", "`{ version, comment? }`, or `{ version, override }`"],
  "integration.reject": ["connector", "–", "`{ version, comment }`"],
  "integration.discard": ["connector", "`{ version }`", "–"],
  "integration.secrets": ["connector", "–", "`{ environment, replaced }` (the names of the values replaced, never a value); production, approved: `comment?` or `override` (a Superadmin's own, the reason)"],
  "integration.secrets_submit": ["connector", "–", "`{ environment, replaced }` (production: the change waits for another manager)"],
  "integration.secrets_reject": ["connector", "–", "`{ environment, replaced, comment }`"],
  "integration.secrets_discard": ["connector", "`{ environment, replaced }`", "–"],
  "integration.disable": ["connector", "`{ disabled: false }`", "`{ disabled: true, reason }`"],
  "integration.enable": ["connector", "`{ disabled: true }`", "`{ disabled: false }`"],
  "integration.token_check": ["connector", "–", "`{ environment, ok }`"],
  "integration.try": ["connector", "–", "`{ operation, outcome, status, externalId }`"],
  "integration.call_reveal": ["connector_call (label: connector · operation)", "–", "`{ connectorId, operation }` (never the call's content)"],
};

export const README = path.join(path.dirname(SCHEMA_DIR), "README.md");
const MARK = /(<!-- actions:start -->\n)[\s\S]*?(<!-- actions:end -->)/;

/** The action table: one row per action of ACTION_LABEL, in that order. */
export function actionTable(): string {
  const rows = Object.entries(ACTION_LABEL).map(([action, label]) => {
    const shape = ACTION_SHAPES[action];
    if (!shape) throw new Error(`no ACTION_SHAPES entry for ${action}`);
    return `| \`${action}\` | ${label} | ${shape.join(" | ")} |`;
  });
  return ["| Action | Label | Target | `before` | `after` |", "|---|---|---|---|---|", ...rows, ""].join("\n");
}

/** README text with the action table regenerated. */
export const withActionTable = (md: string) => md.replace(MARK, (_, start: string, end: string) => `${start}${actionTable()}${end}`);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = apiSchemas();
  rmSync(SCHEMA_DIR, { recursive: true, force: true });
  mkdirSync(SCHEMA_DIR, { recursive: true });
  for (const [file, text] of Object.entries(files)) writeFileSync(path.join(SCHEMA_DIR, file), text);
  writeFileSync(README, withActionTable(readFileSync(README, "utf8")));
  console.log(`${Object.keys(files).length} schemas → ${path.relative(process.cwd(), SCHEMA_DIR)}; action table → ${path.relative(process.cwd(), README)}`);
}
