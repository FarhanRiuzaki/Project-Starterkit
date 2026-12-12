import type { SourceReference } from "@starterkit/shared/contracts/mappings";
import type { MappingSample } from "@starterkit/shared/mapping";
import type { InTx } from "../../kernel/db";
import { ApiError } from "../../kernel/errors";
import { mappingSourceFor, type MappingScope } from "./registry";

/** A mapping's pinned provider is the authority for its field catalog and subject sample. */
export async function sampleMappingSource(tx: InTx, scope: MappingScope, ref: SourceReference, subjectId: string): Promise<MappingSample> {
  const source = mappingSourceFor(ref.key, ref.version);
  if (!source) throw new ApiError("invalid_state", "This mapping's source version is unavailable. Review the mapping.");
  if (!await source.authorize(tx, scope, subjectId)) throw new ApiError("forbidden");
  return { key: source.key, version: source.version, fields: source.fields, values: await source.sample(tx, scope, subjectId) };
}
