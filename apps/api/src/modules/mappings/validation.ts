import type { MappingSpec } from "@starterkit/shared/contracts/mappings";
import { buildPayload } from "@starterkit/shared/mapping";
import type { InTx } from "../../kernel/db";
import { ApiError } from "../../kernel/errors";
import { boundOperationMetadata } from "../integrations";
import { mappingSourceFor, type MappingScope } from "./registry";
import { sampleMappingSource } from "./sources";

export async function checkedFields(tx: InTx, scope: MappingScope, spec: MappingSpec, environment?: "dev" | "prod") {
  if (!mappingSourceFor(spec.source.key, spec.source.version)) throw new ApiError("invalid_state", "Choose an available source version.");
  const pin = spec.operation;
  const op = await boundOperationMetadata(tx, scope.userId, scope.spaceId, pin.bindingId, pin.operationKey, environment);
  if (!op.fields || op.connectorVersionId !== pin.connectorVersionId || op.schemaHash !== pin.schemaHash)
    throw new ApiError("invalid_state", "The bound operation has changed or cannot accept a mapped body. Review the mapping.");
  return op.fields;
}
export async function evaluateMapping(tx: InTx, scope: MappingScope, spec: MappingSpec, subjectId: string, environment?: "dev" | "prod") {
  const fields = await checkedFields(tx, scope, spec, environment);
  return buildPayload(spec, await sampleMappingSource(tx, scope, spec.source, subjectId), fields);
}
export async function validatedPayload(tx: InTx, scope: MappingScope, spec: MappingSpec, subjectId: string, environment?: "dev" | "prod") {
  const result = await evaluateMapping(tx, scope, spec, subjectId, environment);
  if (!result.ok) throw new ApiError("bad_request", result.problems[0]!.path + ": " + result.problems[0]!.message);
  return result;
}
