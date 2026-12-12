import { getTableName } from "drizzle-orm";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import type { DataField, DataValue } from "@starterkit/shared/data-fields";
import type { InTx } from "../../kernel/db";

export type DatasetScope = { spaceId: string; userId: string };
export type DatasetBoundary = { kind: "live"; cutoff: string; capturedAt: string };
export type DatasetPage = { rows: { id: string; values: Record<string, DataValue> }[]; next: string | null };
export type DatasetProvider = {
  key: string; version: number; label: string; fields: readonly DataField[];
  /** Opt in to displaying the declared foreign keys of this reporting source. */
  sourceTable?: PgTable;
  authorize(tx: InTx, scope: DatasetScope): Promise<boolean>;
  boundary(tx: InTx, scope: DatasetScope): Promise<DatasetBoundary>;
  read(tx: InTx, scope: DatasetScope, boundary: DatasetBoundary, cursor: string | null, limit: number): Promise<DatasetPage>;
  authorizeArtifact(tx: InTx, scope: DatasetScope, context: { policyVersion: number; datasetVersion: number }): Promise<boolean>;
};
const providers = new Map<string, DatasetProvider>();
export const registeredDatasets = () => providers.values();
export function datasetFor(key: string, version: number) { return providers.get(`${key}@${version}`); }
export function registerReportDatasets(defs: readonly DatasetProvider[]): void {
  for (const def of defs) {
    const key = `${def.key}@${def.version}`;
    const previous = providers.get(key);
    if (previous && previous !== def) throw new Error(`Conflicting report dataset ${key}`);
    providers.set(key, def);
  }
}
export async function visibleDatasets(tx: InTx, scope: DatasetScope) {
  const visible = [];
  for (const p of providers.values()) {
    if (!(await p.authorize(tx, scope))) continue;
    const references = p.sourceTable ? getTableConfig(p.sourceTable).foreignKeys.map(key => {
      const { foreignTable, columns, foreignColumns } = key.reference();
      return { table: getTableName(foreignTable), columns: columns.map(c => c.name), referencedColumns: foreignColumns.map(c => c.name) };
    }) : [];
    visible.push({ key: p.key, version: p.version, label: p.label, module: p.key.split(".")[0]!,
      sourceTable: p.sourceTable ? getTableName(p.sourceTable) : null, references, fields: [...p.fields] });
  }
  return visible;
}
