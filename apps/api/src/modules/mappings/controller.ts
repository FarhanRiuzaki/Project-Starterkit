import { Elysia } from "elysia";
import {
  CreateMappingBody,
  MappingExecutionListQuery,
  MappingListQuery,
  MappingRevisionBody,
  MappingSourceListQuery,
  PreviewMappingBody,
  ReviewMappingVersionBody,
  SaveMappingVersionBody,
  SubmitMappingVersionBody,
  TestMappingBody,
  UpdateMappingBody,
} from "@starterkit/shared/contracts/mappings";
import { body, idParam } from "../../kernel/parse";
import { guard } from "../auth";
import {
  archiveMapping,
  createMapping,
  discardVersion,
  getVersion,
  mappingDetail,
  mappingPage,
  openDraft,
  previewMapping,
  reviewVersion,
  saveVersion,
  sourcePage,
  submitVersion,
} from "./service";
import { executionDetail, executionPage, testMapping } from "./execution";

export const mappingsController = () =>
  new Elysia()
    .use(guard)
    .get("/v1/spaces/:spaceId/mappings/sources", (c) => sourcePage(c.query), {
      query: MappingSourceListQuery,
      guard: { space: "mapping.view" },
    })
    .get("/v1/spaces/:spaceId/mappings", (c) => mappingPage(c.ctx, c.query), { query: MappingListQuery, guard: { space: "mapping.view" } })
    .post(
      "/v1/spaces/:spaceId/mappings",
      async (c) => {
        const b = await body(c, CreateMappingBody);
        const result = await createMapping(c.ctx, b);
        c.set.status = 201;
        return result;
      },
      { guard: { space: "mapping.edit" } },
    )
    .get("/v1/spaces/:spaceId/mappings/:id", (c) => mappingDetail(c.ctx, idParam(c.params.id, "mapping")), {
      guard: { space: "mapping.view" },
    })
    .patch(
      "/v1/spaces/:spaceId/mappings/:id",
      async (c) => {
        const b = await body(c, UpdateMappingBody);
        return archiveMapping(c.ctx, idParam(c.params.id, "mapping"), b.archived);
      },
      { guard: { space: "mapping.edit" } },
    )
    .post("/v1/spaces/:spaceId/mappings/:id/draft", (c) => openDraft(c.ctx, idParam(c.params.id, "mapping")), {
      guard: { space: "mapping.edit" },
    })
    .get(
      "/v1/spaces/:spaceId/mappings/:id/versions/:versionId",
      (c) => getVersion(c.ctx, idParam(c.params.id, "mapping"), idParam(c.params.versionId, "version")),
      { guard: { space: "mapping.view" } },
    )
    .patch(
      "/v1/spaces/:spaceId/mappings/:id/versions/:versionId",
      async (c) => {
        const b = await body(c, SaveMappingVersionBody);
        return saveVersion(c.ctx, idParam(c.params.id, "mapping"), idParam(c.params.versionId, "version"), b);
      },
      { guard: { space: "mapping.edit" } },
    )
    .delete(
      "/v1/spaces/:spaceId/mappings/:id/versions/:versionId",
      async (c) => {
        const b = await body(c, MappingRevisionBody);
        return discardVersion(c.ctx, idParam(c.params.id, "mapping"), idParam(c.params.versionId, "version"), b.revision);
      },
      { guard: { space: "mapping.edit" } },
    )
    .post(
      "/v1/spaces/:spaceId/mappings/:id/versions/:versionId/submit",
      async (c) => {
        const b = await body(c, SubmitMappingVersionBody);
        return submitVersion(c.ctx, idParam(c.params.id, "mapping"), idParam(c.params.versionId, "version"), b);
      },
      { guard: { space: "mapping.edit" } },
    )
    .post(
      "/v1/spaces/:spaceId/mappings/:id/versions/:versionId/review/approve",
      async (c) => {
        const b = await body(c, ReviewMappingVersionBody);
        return reviewVersion(c.ctx, idParam(c.params.id, "mapping"), idParam(c.params.versionId, "version"), b, "approve");
      },
      { guard: { space: "mapping.publish" } },
    )
    .post(
      "/v1/spaces/:spaceId/mappings/:id/versions/:versionId/review/reject",
      async (c) => {
        const b = await body(c, ReviewMappingVersionBody);
        return reviewVersion(c.ctx, idParam(c.params.id, "mapping"), idParam(c.params.versionId, "version"), b, "reject");
      },
      { guard: { space: "mapping.publish" } },
    )
    .post(
      "/v1/spaces/:spaceId/mappings/:id/versions/:versionId/preview",
      async (c) => {
        const b = await body(c, PreviewMappingBody);
        return previewMapping(c.ctx, idParam(c.params.versionId, "version"), b, idParam(c.params.id, "mapping"));
      },
      { guard: { space: "mapping.view" } },
    )
    .post(
      "/v1/spaces/:spaceId/mappings/:id/versions/:versionId/test",
      async (c) => {
        const b = await body(c, TestMappingBody);
        const result = await testMapping(c.ctx, idParam(c.params.id, "mapping"), idParam(c.params.versionId, "version"), b);
        c.set.status = 202;
        return result;
      },
      { guard: { space: "mapping.test" } },
    )
    .get("/v1/spaces/:spaceId/mappings/:id/executions", (c) => executionPage(c.ctx, idParam(c.params.id, "mapping"), c.query), {
      query: MappingExecutionListQuery,
      guard: { space: "mapping.view" },
    })
    .get(
      "/v1/spaces/:spaceId/mappings/:id/executions/:executionId",
      (c) => executionDetail(c.ctx, idParam(c.params.id, "mapping"), idParam(c.params.executionId, "execution")),
      { guard: { space: "mapping.view" } },
    );
