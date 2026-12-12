import { expect } from "bun:test";
import { type MappingSpec } from "@starterkit/shared/contracts/mappings";
import { type ConnectorBindingDto } from "@starterkit/shared/contracts/integrations";
import { call, resetData, signIn } from "../../../../../test/helpers/app";
import { fakeProvider } from "../../../../../test/helpers/fake-provider";
import { db } from "../../../../kernel/db";
import { resolveSession } from "../../../auth";
import { connectors, connectorVersions } from "../../../integrations";
import { spaceMembers, spaces } from "../../../spaces";
import { roles, rolePermissions } from "../../../rbac";

export async function fixture(path = "/ok", onToken?: () => Promise<void>, onOperation?: () => Promise<void>) {
  await resetData();
  const provider = fakeProvider({ onToken, onOperation });
  const spaceId = Bun.randomUUIDv7(),
    connectorId = Bun.randomUUIDv7(),
    connectorVersionId = Bun.randomUUIDv7();
  const token = await signIn("superadmin"),
    subjectId = (await resolveSession(token))!.user.id;
  await db.insert(spaces).values({ id: spaceId, name: "Mapping fixture", code: "mapping" });
  await db.insert(spaceMembers).values({ spaceId, userId: subjectId, role: "space_admin" });
  await db.insert(connectors).values({ id: connectorId, name: "Local fixture" });
  const dev = { baseUrl: provider.url, host: "localhost", partnerId: "P", channelId: "C", verifyTls: false, tokenPath: "/oauth/token" };
  await db.insert(connectorVersions).values({
    id: connectorVersionId,
    connectorId,
    version: 1,
    status: "published",
    spec: {
      name: "Local fixture",
      active: "dev",
      profile: "sealed_hmac_v1",
      environments: { dev, prod: {} },
      operations: [
        {
          key: "send",
          name: "Send",
          method: "POST",
          path,
          timeoutMs: 5000,
          request: [{ name: "account", type: "string", required: true }],
          response: [],
          success: null,
          reference: null,
          presets: {},
          masked: [],
          auto: {},
        },
      ],
    },
  });
  const base = `/v1/spaces/${spaceId}`,
    url = base + "/mappings";
  const configured = await call("PUT", "/v1/integrations/connectors/" + connectorId + "/secrets", {
    token,
    body: {
      environment: "dev",
      clientId: provider.clientId,
      clientSecret: provider.clientSecret,
      publicKey: provider.publicKey,
    },
  });
  expect(configured.ok).toBe(true);
  const binding = (await (
    await call("POST", base + "/integration-bindings", { token, body: { connectorId, operationKeys: ["send"] } })
  ).json()) as ConnectorBindingDto;
  const spec: MappingSpec = {
    schemaVersion: 1,
    source: { key: "spaces.member", version: 1 },
    operation: {
      bindingId: binding.id,
      connectorVersionId,
      operationKey: "send",
      schemaHash: binding.operations[0]!.schemaHash,
    },
    fields: { account: { kind: "field", key: "username", transforms: [] } },
    lookups: [],
  };
  const create = async () => {
    const res = await call("POST", url, { token, body: { name: "Send account", spec } });
    expect(res.status).toBe(201);
    const entry = (await res.json()) as { id: string; versions: { id: string; revision: number }[] };
    const version = entry.versions[0]!,
      path = url + "/" + entry.id + "/versions/" + version.id;
    return { mappingId: entry.id, versionId: version.id, path, revision: version.revision };
  };
  const publish = async () => {
    const draft = await create();
    await approve(draft.path, draft.revision);
    return draft;
  };
  const approve = async (path: string, revision: number) => {
    expect((await call("POST", path + "/submit", { token, body: { revision, subjectId } })).status).toBe(200);
    expect(
      (
        await call("POST", path + "/review/approve", {
          token,
          body: { revision: revision + 1, override: true, comment: "Reviewed local connector" },
        })
      ).status,
    ).toBe(200);
  };
  return { provider, token, subjectId, spaceId, url, spec, create, publish, approve, binding, connectorVersionId };
}

export async function scopedUser(spaceId: string, login: string, grants: string[]) {
  const token = await signIn(login),
    userId = (await resolveSession(token))!.user.id,
    role = Bun.randomUUIDv7();
  await db.insert(roles).values({ id: role, key: role, name: "Fixture " + role });
  await db.insert(rolePermissions).values(grants.map((permission) => ({ roleId: role, permission })));
  await db.insert(spaceMembers).values({ spaceId, userId, role });
  return { token, userId, role };
}
