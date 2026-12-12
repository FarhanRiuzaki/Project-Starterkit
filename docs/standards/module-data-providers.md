# Module data providers

Reports and mappings consume versioned providers registered by the owning API module. They share the pure `DataField`/`DataValue` metadata in `@starterkit/shared/data-fields`, but have different read contracts. Export definitions through each module's `index.ts`; register them in `registerModuleDefinitions()` in `apps/api/src/modules/index.ts`, which runs in both API and standalone worker. Web features call their own BFF hooks and never import sibling features.

## Mapping source: one authorized subject

Import `MappingSourceProvider` from `modules/mappings/index.ts`. Its exact contract is:

```ts
type MappingScope = { spaceId: string; userId: string };
type MappingSourceProvider = {
  key: string;
  version: number;
  label: string;
  fields: readonly DataField[];
  authorize(tx: InTx, scope: MappingScope, subjectId: string): Promise<boolean>;
  sample(tx: InTx, scope: MappingScope, subjectId: string): Promise<Record<string, DataValue>>;
};
```

`registerMappingSources([source])` rejects conflicting definitions for a key/version and duplicate field keys. Keep the same definition object for repeat registration. Increment the version for incompatible fields or changed meaning. Keep versions referenced by retained mappings available; an unknown version blocks validation and execution.

The owner checks current actor access and the subject's eligibility in `authorize`, then applies the same predicate in `sample` so a changed membership cannot disclose data between the two reads. Use the supplied scoped transaction, bounded queries and explicit field projections. No external calls, secrets or credentials belong in a provider. Mark sensitive fields accurately and declare decimal/currency metadata where exact minor-unit transforms are needed.

The existing `spaces.member@1` provider is the reference: it accepts an active member of the requested space, requires current actor membership or Superadmin access, and returns display name, username, active state and role names. It reuses `withSpace` and the shared authorization machinery. A source is not a report cursor and does not promise a frozen historical snapshot.

## Report dataset: bounded cursor reads

Export the module’s controller with a `reportDatasets` array of `DatasetProvider` definitions, as in `modules/spaces/index.ts`. The API and worker discover those definitions from the installed controllers. The dataset key begins with its owning module name, for example `spaces.members`. A provider backed by a table can set `sourceTable` to its Drizzle table. After the provider authorizes the caller, the catalog exposes the source table and its declared foreign keys, including compound keys. Providers with computed rows can omit the table. Reference metadata describes the data model. The provider's projected fields and existing authorization still determine what the editor can read and export.

In addition to key, version, label and fields, it supplies:

```ts
authorize(tx, { spaceId, userId }): Promise<boolean>;
boundary(tx, scope): Promise<{ kind: "live"; cutoff: string; capturedAt: string }>;
read(tx, scope, boundary, cursor, limit): Promise<{
  rows: { id: string; values: Record<string, DataValue> }[];
  next: string | null;
}>;
authorizeArtifact(tx, scope, { policyVersion, datasetVersion }): Promise<boolean>;
```

Use deterministic ordering, a stable unique cursor and the supplied limit. Capture a finite boundary; recheck access during generation and artifact reads. `spaces.members@1` uses an upper user ID and ordered pages. Updates/removals can appear while generation runs, so the product says **Data read during generation**. `projects.directory@1` lists organization-wide project names, statuses and timestamps for callers with both report access in this space and current global `project.view`. It rechecks both permissions for generated files. Retain provider and masking-policy versions needed by unexpired files. Requester ownership and report permissions still apply in addition to provider authorization.

## Owning business action: guard, record and queue atomically

`runMapping(tx, ctx, command)` is the public server-side execution API. A command contains `spaceId`, `mappingId`, `subjectId`, `idempotencyKey`, `origin` and `environment: "dev" | "prod"`. There is no generic production-send route. For example, an owning projects action can compose its existing guard and record with the mapping:

```ts
import { eq } from "drizzle-orm";
import { db } from "../../kernel/db";
import { ApiError } from "../../kernel/errors";
import { currentMutationActor, type Ctx } from "../auth";
import { runMapping } from "../mappings";
import { projects } from "./schema";

// cmd.id is allocated once by the owning business command and retained on retries.
async function createAndDispatch(ctx: Ctx, cmd: {
  id: string; name: string; spaceId: string; mappingId: string; subjectId: string;
}) {
  return db.transaction(async tx => {
    const actor = await currentMutationActor(tx, ctx, "project.create", "request");
    await tx.insert(projects).values({ id: cmd.id, name: cmd.name })
      .onConflictDoNothing({ target: projects.id });
    const [record] = await tx.select().from(projects).where(eq(projects.id, cmd.id));
    if (record?.name !== cmd.name) throw new ApiError("duplicate");
    return runMapping(tx, actor, {
      spaceId: cmd.spaceId, mappingId: cmd.mappingId, subjectId: cmd.subjectId,
      idempotencyKey: `project-create:${cmd.id}`, environment: "prod",
      origin: { module: "projects", kind: "create", refId: cmd.id, label: cmd.name, href: null },
    });
  });
}
```

This is an integration example, not a shipped projects action. The owning module must make its record replay-safe (including checking that a repeated command matches its original inputs); a new random key on each retry defeats deduplication. The mapping key is scoped to mapping and actor. The same key and inputs return the original execution/version; changed inputs return 409. A denied guard or rolled-back transaction creates no business record, execution or job, as exercised by `mappings/tests/integration/requests.test.ts`.

The worker rechecks mapping, source, binding and permissions, then the shared integration transport checks the exact connector publication and schema pin at dispatch. A committed running fence prevents routine redelivery from resending. Lost replies or expired dispatch leases remain `unknown`; inspect provider evidence before any new business command. This does not guarantee exactly-once source reads, network delivery or provider effects.

## Bindings, permissions and first use

1. An integration administrator creates and independently publishes a development connector operation and configures its development secrets. Credentials stay encrypted under integrations ownership.
2. A user with scoped `member.manage` **and** app `integration.manage` creates the space binding. Bindings select operation keys and environments; development is the default, and production is an explicit separate choice. Editing uses the expected binding snapshot to reject stale changes.
3. Assign deliberate scoped `mapping.view`, `mapping.edit`, `mapping.publish` and `mapping.test` grants. Editable built-in roles gain none automatically; Superadmin has the catalog. Use a separate publisher from the maker. The explicit Superadmin override requires a reason.
4. Create a mapping in the space, choose its allowed operation and active sample member, map fields and preview. Fixed/automatic connector fields remain read-only. Preview validates locally and returns redacted evidence without transport.
5. Submit the selected subject for review and publish. Saving, previewing and publication send nothing. Choose **Send test request** separately to send to the displayed development destination. A republished connector blocks the old pin until the mapping is reviewed against the new publication.

The demo/local seeds do not install credentials, live provider mocks, production bindings or executions. First use requires the administrator setup above. Tests use a short-lived isolated HTTPS provider, `verifyTls: true` and its certificate as the development CA. A production worker receives the same existing `INTEGRATION_PRIVATE_CIDRS` setting as the API and validates the shared narrow egress configuration at boot. It requires no API token, public APP_URL or mail credentials. Production always refuses the broad private-address development switch; explicit IPv4 CIDRs never allow loopback, link-local or unspecified addresses.

## Evidence, retention and upgrades

Scoped call rows include immutable space, mapping, version and execution IDs. List totals, facets, detail, exports and link health all apply the same visibility rule: app `integration.view`, current access to the space and visibility of the mapping version. Full reveal additionally requires `integration.debug` and is audited. Global integration grants alone do not reveal scoped activity. Legacy global calls retain NULL in all four provenance columns and retain their global access rules.

Encrypted full call content is cleared after `CALL_LOG_FULL_RETENTION_DAYS` (30 days by default); call rows expire after `CALL_LOG_RETENTION_DAYS` (90 days). Mapping definitions, versions and execution metadata have no additional expiry in migrations 0026–0028. Audit objects contain metadata, not unrestricted sample payloads. Report artifacts use their recorded expiry and janitor cleanup; storage identity must match the provisioned volume.

Apply migrations with the schema-owner connection, then the system seed. The populated `test/db/mapping-upgrade.test.ts` fixture upgrades 0025 through 0028 in a scratch schema: customized roles/memberships, a global project, ready report and storage binding, reviewed connector, and v1/v2 encrypted global evidence survive. Original-column snapshots and ciphertext remain identical; restricted app-role list/facets/detail/full reveal still work; a second migration is empty; editable roles receive no new mapping grants. Never reset the live database to run acceptance fixtures.
