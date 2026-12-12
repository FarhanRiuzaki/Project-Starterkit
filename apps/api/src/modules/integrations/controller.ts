// /v1/integrations/connectors (DEC-053, from the product fork): integration.view reads; integration.manage edits, publishes another's
// version and replaces credentials. /v1/integrations/calls: the connector call log.
import { Elysia } from "elysia";
import { $ZodError } from "zod/v4/core";
import { ConnectorBindingListQuery, CreateConnectorBindingBody, UpdateConnectorBindingBody, CallListQuery, ConnectorListQuery, CreateConnectorBody, DisableConnectorBody, ReplaceSecretsBody, SaveConnectorBody, TokenCheckBody, TryBody } from "@starterkit/shared/contracts/integrations";
import { ReviewVersionBody } from "@starterkit/shared/contracts/workflows";
import { ApiError } from "../../kernel/errors";
import { body, idParam } from "../../kernel/parse";
import { guard } from "../auth";
import { bindingPage, createBinding, changeBinding } from "./space-bindings";
import { callDetail, callFacets, callPage, revealCall } from "./call-log";
import {
  connectorDetail, connectorPage, createConnector, disableConnector, discardDraft, discardSecretChange, enableConnector, replaceSecrets, reviewDraft, reviewedEnv, reviewSecretChange,
  saveDraft, startDraft, submitDraft, tokenCheck, tryOperation,
} from "./service";

/** A body the contract refused with a reason written for a person ("Use an https:// address."): 400 with that reason. */
const reason = (e: unknown): never => {
  const i = e instanceof $ZodError ? e.issues.find((x) => x.code === "custom") : undefined;
  throw i ? new ApiError("bad_request", i.message) : e;
};

export const integrationsController = () => new Elysia().use(guard)
  .get("/v1/spaces/:spaceId/integration-bindings", ({ ctx, query }) => bindingPage(ctx, query, false),
    { query: ConnectorBindingListQuery, guard: { space: "mapping.view" } })
  .get("/v1/spaces/:spaceId/integration-bindings/admin", ({ ctx, query }) => bindingPage(ctx, query, true),
    { query: ConnectorBindingListQuery, guard: { space: "member.manage", requireApp: "integration.manage" } })
  .post("/v1/spaces/:spaceId/integration-bindings", async c => {
    const result = await createBinding(c.ctx, await body(c, CreateConnectorBindingBody));
    c.set.status = 201;
    return result;
  }, { guard: { space: "member.manage", requireApp: "integration.manage" } })
  .patch("/v1/spaces/:spaceId/integration-bindings/:id", async c => {
    const input = await body(c, UpdateConnectorBindingBody);
    return changeBinding(c.ctx, idParam(c.params.id, "binding"), input);
  }, { guard: { space: "member.manage", requireApp: "integration.manage" } })
  .delete("/v1/spaces/:spaceId/integration-bindings/:id", c => changeBinding(c.ctx, idParam(c.params.id, "binding")),
    { guard: { space: "member.manage", requireApp: "integration.manage" } })
  // the call log: integration.view reads it masked; integration.debug reads one call in full (an activity entry each time)
  .get("/v1/integrations/calls", ({ ctx, query }) => callPage(ctx, query), { query: CallListQuery, guard: "integration.view" })
  .get("/v1/integrations/calls/facets", ({ ctx, query }) => callFacets(ctx, query), { query: CallListQuery, guard: "integration.view" })
  .get("/v1/integrations/calls/:id", ({ ctx, params }) => callDetail(ctx, idParam(params.id, "call")), { guard: "integration.view" })
  .post("/v1/integrations/calls/:id/reveal", ({ ctx, params }) => revealCall(ctx, idParam(params.id, "call")), { guard: "integration.debug" })
  .get("/v1/integrations/connectors", ({ ctx, query }) => connectorPage(ctx, query), { query: ConnectorListQuery, guard: "integration.view" })
  .post("/v1/integrations/connectors", async (c) => {
    const b = await body(c, CreateConnectorBody).catch(reason);
    return createConnector(c.ctx, b);
  }, { guard: "integration.manage" })
  .get("/v1/integrations/connectors/:id", ({ ctx, params }) => connectorDetail(ctx, idParam(params.id, "connector")), { guard: "integration.view" })
  .post("/v1/integrations/connectors/:id/draft", ({ ctx, params }) => startDraft(ctx, idParam(params.id, "connector")), { guard: "integration.manage" })
  .patch("/v1/integrations/connectors/:id/draft", async (c) => {
    const b = await body(c, SaveConnectorBody).catch(reason);
    return saveDraft(c.ctx, idParam(c.params.id, "connector"), b);
  }, { guard: "integration.manage" })
  .post("/v1/integrations/connectors/:id/draft/submit", ({ ctx, params }) => submitDraft(ctx, idParam(params.id, "connector")), { guard: "integration.manage" })
  .post("/v1/integrations/connectors/:id/draft/discard", async ({ ctx, params }) => Response.json(await discardDraft(ctx, idParam(params.id, "connector"))), { guard: "integration.manage" })
  .post("/v1/integrations/connectors/:id/review/approve", async (c) => {
    const b = await body(c, ReviewVersionBody).catch(reason);
    return reviewDraft(c.ctx, idParam(c.params.id, "connector"), b, "approve");
  }, { guard: "integration.manage" })
  .post("/v1/integrations/connectors/:id/review/reject", async (c) => {
    const b = await body(c, ReviewVersionBody).catch(reason);
    return reviewDraft(c.ctx, idParam(c.params.id, "connector"), b, "reject");
  }, { guard: "integration.manage" })
  .put("/v1/integrations/connectors/:id/secrets", async (c) => {
    const b = await body(c, ReplaceSecretsBody).catch(reason);
    return replaceSecrets(c.ctx, idParam(c.params.id, "connector"), b);
  }, { guard: "integration.manage" })
  // production credentials: a change waits for another manager (approve / reject), or its maker discards it
  .post("/v1/integrations/connectors/:id/secrets/:env/approve", async (c) => {
    const b = await body(c, ReviewVersionBody).catch(reason);
    return reviewSecretChange(c.ctx, idParam(c.params.id, "connector"), reviewedEnv(c.params.env), b, "approve");
  }, { guard: "integration.manage" })
  .post("/v1/integrations/connectors/:id/secrets/:env/reject", async (c) => {
    const b = await body(c, ReviewVersionBody).catch(reason);
    return reviewSecretChange(c.ctx, idParam(c.params.id, "connector"), reviewedEnv(c.params.env), b, "reject");
  }, { guard: "integration.manage" })
  .post("/v1/integrations/connectors/:id/secrets/:env/discard", ({ ctx, params }) => discardSecretChange(ctx, idParam(params.id, "connector"), reviewedEnv(params.env)), { guard: "integration.manage" })
  .post("/v1/integrations/connectors/:id/disable", async (c) => {
    const b = await body(c, DisableConnectorBody).catch(reason);
    return disableConnector(c.ctx, idParam(c.params.id, "connector"), b);
  }, { guard: "integration.manage" })
  .post("/v1/integrations/connectors/:id/enable", ({ ctx, params }) => enableConnector(ctx, idParam(params.id, "connector")), { guard: "integration.manage" })
  // a new token from the provider: tells whether the environment's credentials work (writes only the token cache)
  .post("/v1/integrations/connectors/:id/token-check", async (c) => {
    const b = await body(c, TokenCheckBody).catch(reason);
    return tokenCheck(c.ctx, idParam(c.params.id, "connector"), b);
  }, { guard: "integration.manage" })
  .post("/v1/integrations/connectors/:id/try", async (c) => {
    const b = await body(c, TryBody).catch(reason);
    return tryOperation(c.ctx, idParam(c.params.id, "connector"), b);
  }, { guard: "integration.manage" });
