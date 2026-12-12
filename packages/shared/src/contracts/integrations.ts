import { z } from "zod";
import { MappingOperationFields } from "./mappings";
import { isTimeExpression, timeRangeProblem } from "@starterkit/ui/lib/time-range";
import { MAX_RANGE_DAYS, rangeProblem } from "../audit";
import { CALL_SORTS, CONNECTOR_SORTS } from "../paging";
import { filterSelection } from "./filter-selection";
import { CALL_ORIGIN, CALL_OUTCOMES, DESCRIPTION_MAX, ENVIRONMENTS, FIELD_TYPES, FIELDS_MAX, fieldPaths, type OpField as OpFieldT, OPERATIONS_MAX, PROFILES, RESERVED_NAMES, TIMEOUT_MAX_MS, TIMEOUT_MIN_MS } from "../integrations";
import { ListQuery, sortParam } from "./common";
import { Person, reviewFields, versionFields } from "./workflows";

// Open API connectors (DEC-053, from the product fork): a connector's reviewed version (its environments' settings and its
// operations with their field trees) and its secrets per environment, which no answer ever carries.

export { CALL_SORTS, CONNECTOR_SORTS };

const OpField: z.ZodType<OpFieldT> = z.lazy(() => z.strictObject({
  name: z.string().trim().min(1).max(80).refine((n) => !RESERVED_NAMES.includes(n), "Pick another name: this one is reserved."),
  type: z.enum(FIELD_TYPES),
  maxLength: z.number().int().min(1).max(10000).optional(),
  required: z.boolean(),
  nullable: z.boolean().optional(),
  /** What the spec says of the field (kept from a paste; shown, and read for auto values). */
  description: z.string().max(DESCRIPTION_MAX).optional(),
  children: z.array(OpField).max(FIELDS_MAX).optional(),
}));
const count = (fs: readonly OpFieldT[]): number => fs.reduce((n, f) => n + 1 + (f.children ? count(f.children) : 0), 0);
const DotPath = z.string().trim().min(1).max(300);

export const OperationSpec = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "Use lowercase letters, digits and _ for the key, starting with a letter."),
  name: z.string().trim().min(1, "Name the operation.").max(80),
  method: z.enum(["POST", "GET", "PUT"]),
  path: z.string().trim().regex(/^\/[^\s]*$/, "Start the path with /, without spaces.").max(300),
  timeoutMs: z.number().int().min(TIMEOUT_MIN_MS).max(TIMEOUT_MAX_MS),
  request: z.array(OpField).max(FIELDS_MAX),
  response: z.array(OpField).max(FIELDS_MAX),
  /** Success when the response field at `field` equals `equals` (e.g. ResponseCode = "00"); null = any readable answer. */
  success: z.strictObject({ field: DotPath, equals: z.string().max(40) }).nullable(),
  /** The response field kept as the provider's reference. */
  reference: DotPath.nullable(),
  /** Request or response fields shown and stored masked. */
  masked: z.array(DotPath).max(FIELDS_MAX),
  /** Fixed values of request fields (dot path → value). */
  presets: z.record(DotPath, z.string().max(500)),
  /** Request fields the system fills on every call (dot path → how): never typed, shown as "Auto generated". */
  auto: z.record(DotPath, z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("external_id") }),
    z.strictObject({ kind: z.literal("now"), format: z.string().trim().min(1).max(60) }),
  ])).default({}),
}).superRefine((o, ctx) => {
  if (count(o.request) + count(o.response) > FIELDS_MAX) ctx.addIssue({ code: "custom", message: `An operation has at most ${FIELDS_MAX} fields.` });
  const res = new Set(fieldPaths(o.response)), req = new Set(fieldPaths(o.request));
  if (o.success && !res.has(o.success.field)) ctx.addIssue({ code: "custom", path: ["success", "field"], message: "Pick a response field for success." });
  if (o.reference && !res.has(o.reference)) ctx.addIssue({ code: "custom", path: ["reference"], message: "Pick a response field for the reference." });
  for (const p of Object.keys(o.presets)) if (!req.has(p)) ctx.addIssue({ code: "custom", path: ["presets", p], message: "A fixed value is for a request field." });
  for (const p of Object.keys(o.auto)) {
    if (!req.has(p)) ctx.addIssue({ code: "custom", path: ["auto", p], message: "An auto value is for a request field." });
    else if (p in o.presets) ctx.addIssue({ code: "custom", path: ["auto", p], message: "A field is either fixed or auto, not both." });
  }
});
export type OperationSpec = z.infer<typeof OperationSpec>;

export const EnvironmentSettings = z.strictObject({
  /** Empty in a draft until it is known; a call to it then says to enter it. */
  baseUrl: z.string().trim().max(300).refine((u) => u === "" || /^https:\/\/[^\s/]+(\/[^\s]*)?$/.test(u), "Use an https:// address."),
  host: z.string().trim().max(200),
  partnerId: z.string().trim().max(64),
  channelId: z.string().trim().max(64),
  /** Where the access token is asked for (client credentials), on the same address. */
  tokenPath: z.string().trim().regex(/^\/[^\s]*$/, "Start the token path with /, without spaces.").max(300).default("/oauth/token"),
  /**
   * Check the provider's TLS certificate (against the CA bundle, else the server's): off by default, as internal
   * endpoints often carry certificates no client checks (DEC-053 amendment); the body stays sealed by the profile either way.
   */
  verifyTls: z.boolean().default(false),
});
export type EnvironmentSettings = z.infer<typeof EnvironmentSettings>;

/** A connector's version: its name, security profile, active environment, environments and operations. */
export const ConnectorSpec = z.strictObject({
  name: z.string().trim().min(1, "Name the connector.").max(80),
  profile: z.enum(PROFILES),
  active: z.enum(ENVIRONMENTS),
  environments: z.strictObject({ dev: EnvironmentSettings, prod: EnvironmentSettings }),
  operations: z.array(OperationSpec).max(OPERATIONS_MAX),
}).superRefine((c, ctx) => {
  const keys = c.operations.map((o) => o.key);
  if (new Set(keys).size !== keys.length) ctx.addIssue({ code: "custom", path: ["operations"], message: "Give each operation its own key." });
});
export type ConnectorSpec = z.infer<typeof ConnectorSpec>;

export const ConnectorVersionDto = z.object({ ...versionFields, spec: ConnectorSpec });
export type ConnectorVersionDto = z.infer<typeof ConnectorVersionDto>;
const SecretFlags = z.object({ clientId: z.boolean(), clientSecret: z.boolean(), publicKey: z.boolean(), caBundle: z.boolean() });
/** GET /integrations/connectors: a connector, its live and open version. */
export const ConnectorRowDto = z.object({
  id: z.string(), name: z.string(), profile: z.enum(PROFILES), active: z.enum(ENVIRONMENTS).nullable(), operations: z.number().int(),
  published: z.object({ version: z.number().int(), decidedAt: z.string().nullable() }).nullable(),
  open: z.object({ version: z.number().int(), status: z.enum(["draft", "in_review"]), updatedAt: z.string() }).nullable(),
  disabled: z.boolean(), updatedAt: z.string(),
  /**
   * The link in the live version's active environment, from retained operation evidence visible to this reader: `answered` (the last call got an answer),
   * `failing` (consecutive visible transport failures), `paused` (the visible run reached the pause threshold),
   * `none` (no retained visible operation results). The shared breaker controls actual dispatch.
   */
  link: z.object({ state: z.enum(["answered", "failing", "paused", "none"]), failures: z.number().int() }),
});
export type ConnectorRowDto = z.infer<typeof ConnectorRowDto>;
/** GET /integrations/connectors/{id}: its versions, which secrets are set per environment (never their values). */
export const SECRET_KEYS = ["clientId", "clientSecret", "publicKey", "caBundle"] as const;
/**
 * A production credentials change waiting for review: the names of the values it replaces (never a value), who made
 * it; `reviewBlocked` why the caller can't decide it (null = they can), `overrideOnly` a Superadmin's own.
 */
export const SecretChangeDto = z.object({
  environment: z.enum(ENVIRONMENTS), replaced: z.array(z.enum(SECRET_KEYS)), maker: Person.nullable(), at: z.string(),
  reviewBlocked: z.string().nullable(), overrideOnly: z.boolean(),
});
export type SecretChangeDto = z.infer<typeof SecretChangeDto>;
export const ConnectorDetailDto = z.object({
  id: z.string(), name: z.string(), published: ConnectorVersionDto.nullable(), open: ConnectorVersionDto.nullable(),
  secrets: z.object({ dev: SecretFlags, prod: SecretFlags }),
  /** Production's credentials change waiting for review, or null. */
  secretChange: SecretChangeDto.nullable(),
  disabled: z.object({ at: z.string(), reason: z.string(), by: Person.nullable() }).nullable(),
  ...reviewFields,
});
export type ConnectorDetailDto = z.infer<typeof ConnectorDetailDto>;

export const ConnectorListQuery = ListQuery.extend({ sort: sortParam(CONNECTOR_SORTS) });
export type ConnectorListQuery = z.infer<typeof ConnectorListQuery>;
export const CreateConnectorBody = z.strictObject({ spec: ConnectorSpec });
export type CreateConnectorBody = z.infer<typeof CreateConnectorBody>;
export const SaveConnectorBody = z.strictObject({ spec: ConnectorSpec });
export type SaveConnectorBody = z.infer<typeof SaveConnectorBody>;
/**
 * PUT …/secrets: the values to replace in one environment (left out = kept). Development: at once. Production: a
 * change waiting for another manager's review (secretChange), the stored values untouched until it is approved.
 */
export const ReplaceSecretsBody = z.strictObject({
  environment: z.enum(ENVIRONMENTS),
  clientId: z.string().trim().min(1).max(200).optional(),
  clientSecret: z.string().trim().min(1).max(500).optional(),
  publicKey: z.string().trim().min(1).max(10000).optional(),
  caBundle: z.string().trim().min(1).max(60000).optional(),
}).refine((b) => b.clientId || b.clientSecret || b.publicKey || b.caBundle, "Enter at least one value to replace.");
export type ReplaceSecretsBody = z.infer<typeof ReplaceSecretsBody>;
export const DisableConnectorBody = z.strictObject({ reason: z.string().trim().min(1, "Say why it is turned off.").max(500) });
export type DisableConnectorBody = z.infer<typeof DisableConnectorBody>;
export const TokenCheckBody = z.strictObject({ environment: z.enum(ENVIRONMENTS) });
export type TokenCheckBody = z.infer<typeof TokenCheckBody>;
export const TokenCheckDto = z.object({ ok: z.boolean(), expiresIn: z.number().int().nullable(), message: z.string() });
export type TokenCheckDto = z.infer<typeof TokenCheckDto>;
/** POST …/try: one operation of the connector's open or live version, to the dev environment, with a JSON body. */
export const TryBody = z.strictObject({ operation: z.string().max(40), body: z.unknown() });
export type TryBody = z.infer<typeof TryBody>;
export const TryDto = z.object({
  ok: z.boolean(), outcome: z.enum(["ok", "rejected", "not_sent", "timeout"]), status: z.number().int().nullable(), ms: z.number().int(),
  externalId: z.string().nullable(), success: z.boolean().nullable(), reference: z.string().nullable(), response: z.unknown().nullable(),
  message: z.string(),
  /** The auto values the system filled for this call (dot path → value). */
  filled: z.record(z.string(), z.string()),
});
export type TryDto = z.infer<typeof TryDto>;

/**
 * GET /api/integrations/calls (the connector call log), newest first: the range as the logs read it (start–end or
 * from–to calendar days in the app time zone; none = every call kept), one connector, environments, outcomes, origins
 * (`module.kind`) and `q` (external id, path or the origin's label).
 */
export const CallListQuery = ListQuery.extend({
  sort: sortParam(CALL_SORTS),
  start: z.string().max(100).refine(isTimeExpression).optional(),
  end: z.string().max(100).refine(isTimeExpression).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  connector: z.uuid().optional(),
  environment: filterSelection(z.enum(ENVIRONMENTS)).optional(),
  outcome: filterSelection(z.enum(CALL_OUTCOMES)).optional(),
  origin: filterSelection(z.string().regex(CALL_ORIGIN)).optional(),
}).refine((q) => rangeProblem(q.from, q.to) === null && timeRangeProblem(q, Date.now()) === null, { message: `Choose a valid calendar range (up to ${MAX_RANGE_DAYS} days) or a time range (up to 366 days).` });
export type CallListQuery = z.infer<typeof CallListQuery>;
/** Where a call came from, as its caller named it (`href`: the page of what it was for; null = none). */
export const CallOriginDto = z.object({ module: z.string(), kind: z.string(), refId: z.string().nullable(), label: z.string(), href: z.string().nullable() });
/**
 * One logged call: the connector and the version it used, the operation (null = an access token request), where it
 * went (host and path, no query), when and how long, the outcome with the provider's status, code and our message, which
 * attempt, the origin, and who (null actor = the system; `onBehalfOf` the person on whose behalf the system called). `full`: its
 * full request and response are still kept (integration.debug reads them).
 */
export const ConnectorCallRowDto = z.object({
  scope: z.object({ spaceId: z.uuid(), mappingId: z.uuid(), mappingVersionId: z.uuid(), executionId: z.uuid() }).nullable().optional(),
  id: z.string(), startedAt: z.string(), durationMs: z.number().int(),
  connector: z.object({ id: z.string(), name: z.string() }), version: z.number().int().nullable(), environment: z.enum(ENVIRONMENTS),
  operation: z.object({ key: z.string(), name: z.string() }).nullable(), method: z.string(), host: z.string(), path: z.string(),
  outcome: z.enum(CALL_OUTCOMES), httpStatus: z.number().int().nullable(), code: z.string().nullable(), message: z.string().nullable(), externalId: z.string().nullable(),
  attempt: z.number().int(), origin: CallOriginDto, actor: Person.nullable(), onBehalfOf: Person.nullable(), full: z.boolean(),
});
export type ConnectorCallRowDto = z.infer<typeof ConnectorCallRowDto>;
/** GET /api/integrations/calls/{id}: the row and its request and response as the connector masks them. */
export const ConnectorCallDto = ConnectorCallRowDto.extend({ request: z.unknown(), response: z.unknown() });
export type ConnectorCallDto = z.infer<typeof ConnectorCallDto>;
/**
 * POST /api/integrations/calls/{id}/reveal (integration.debug): the full call as sent and answered: every request
 * header (the Authorization bearer as its last 8 characters), the plain JSON body and the sealed body, the answer's
 * status, headers, raw text and decrypted JSON (null response: no answer). Never the client secret or a whole token.
 */
export const ConnectorCallFullDto = z.object({
  id: z.string(),
  request: z.object({ method: z.string(), url: z.string(), headers: z.record(z.string(), z.string()), json: z.string().nullable(), body: z.string().nullable() }),
  response: z.object({ status: z.number().int(), headers: z.record(z.string(), z.string()), raw: z.string().nullable(), json: z.unknown() }).nullable(),
});
export type ConnectorCallFullDto = z.infer<typeof ConnectorCallFullDto>;

const operationKeys = z.array(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/)).min(1).max(OPERATIONS_MAX)
  .refine(keys => new Set(keys).size === keys.length, "Allow each operation once.");
const bindingEnvironments = z.array(z.enum(ENVIRONMENTS)).min(1).max(2)
  .refine(envs => new Set(envs).size === envs.length, "Allow each environment once.");
export const CreateConnectorBindingBody = z.strictObject({
  connectorId: z.uuid(), operationKeys, environments: bindingEnvironments.default(["dev"]), enabled: z.boolean().default(true),
});
export type CreateConnectorBindingBody = z.infer<typeof CreateConnectorBindingBody>;
const bindingSettings = z.strictObject({ operationKeys, environments: bindingEnvironments, enabled: z.boolean() });
export const UpdateConnectorBindingBody = bindingSettings.partial().extend({ expected: bindingSettings.optional() })
  .refine(body => body.enabled !== undefined || !!body.operationKeys || !!body.environments, "Choose a setting to update.");
export type UpdateConnectorBindingBody = z.infer<typeof UpdateConnectorBindingBody>;
export const ConnectorBindingListQuery = ListQuery.extend({ sort: sortParam(["name"]) });
export type ConnectorBindingListQuery = z.infer<typeof ConnectorBindingListQuery>;
export const ConnectorBindingDto = z.object({
  id: z.uuid(), connectorId: z.uuid(), name: z.string(), enabled: z.boolean(), operationKeys, environments: bindingEnvironments,
  operations: z.array(z.object({
    key: z.string(), name: z.string(), connectorVersionId: z.uuid(), schemaHash: z.string(),
    fields: MappingOperationFields.nullable(), problems: z.array(z.object({ path: z.string(), code: z.string(), message: z.string() })),
  })),
});
export type ConnectorBindingDto = z.infer<typeof ConnectorBindingDto>;
