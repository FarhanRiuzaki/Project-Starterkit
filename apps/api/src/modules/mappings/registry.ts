import type { DataField, DataValue } from "@starterkit/shared/data-fields";
import type { InTx } from "../../kernel/db";

export type MappingScope = { spaceId: string; userId: string };
export type MappingSourceProvider = {
  key: string;
  version: number;
  label: string;
  fields: readonly DataField[];
  authorize(tx: InTx, scope: MappingScope, subjectId: string): Promise<boolean>;
  sample(tx: InTx, scope: MappingScope, subjectId: string): Promise<Record<string, DataValue>>;
};

const registered = new Map<string, MappingSourceProvider>();
export const registeredMappingSources = () => registered.values();
export const mappingSourceFor = (key: string, version: number) => registered.get(`${key}@${version}`);

export function registerMappingSources(definitions: readonly MappingSourceProvider[]) {
  const batch = new Map<string, MappingSourceProvider>();
  for (const def of definitions) {
    const id = `${def.key}@${def.version}`;
    const previous = batch.get(id) ?? registered.get(id);
    if (previous && previous !== def) throw new Error(`Conflicting mapping source ${id}`);
    if (new Set(def.fields.map(f => f.key)).size !== def.fields.length) throw new Error(`Duplicate field in mapping source ${id}`);
    batch.set(id, def);
  }
  for (const [id, def] of batch) registered.set(id, def);
}
