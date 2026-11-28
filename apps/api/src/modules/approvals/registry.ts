// The trigger registry (DEC-052): a module that wants its change approved registers a trigger (`module`, `kind`) with
// the fields a binding's rules may test and the callbacks that do or drop the change. The engine knows nothing else of
// the module: the caller supplies the subject and its context when it asks (requestApproval).
import type { CatalogField, Context } from "@starterkit/shared/conditions";
import type { PermissionName } from "@starterkit/shared/permissions";
import { triggerKey } from "@starterkit/shared/workflows";
import type { InTx } from "../../kernel/db";
import type { Ctx } from "../auth";

/** A request as a trigger's callbacks read it: what it changes and the context the module opened it with. */
export type ApprovalSubject = { id: string; subjectId: string; label: string; note: string; context: Context; requestedBy: string | null };

type TriggerBase = {
  module: string;
  kind: string;
  /** "Archive a project": the inbox names the change with it. */
  label: string;
  /** One sentence for the binding editor: what the change is and what approval holds back. */
  description: string;
  /** The fields a binding's rule may test (keys of the context the module opens a request with). */
  fields: readonly CatalogField[];
  /** The last level passed (or an override): do the change, in the decision's transaction; what it answers goes to the activity entry. */
  onApproved: (tx: InTx, ctx: Ctx, rq: ApprovalSubject) => Promise<Record<string, unknown> | void>;
  /** Rejected or cancelled: undo whatever the module held while it waited (nothing when it held nothing). */
  onDropped?: (tx: InTx, ctx: Ctx, rq: ApprovalSubject, how: "rejected" | "cancelled") => Promise<void>;
};
export type TriggerDef = TriggerBase & (
  /** Global (the default): `viewPerm` = who may see its requests and approve them: a group counts only the people holding it; the inbox shows them only to holders (and the asker). */
  | { scope?: "global"; viewPerm: PermissionName }
  /**
   * A space's change: it asks with the space (requestApproval `spaceId`, in that space's transaction); only members of
   * that space see its requests, and a group counts only members (by the space roles it names, `space:<role>`).
   */
  | { scope: "space"; viewPerm?: undefined }
);

const registry = new Map<string, TriggerDef>();

/** Registers `defs` (the module registry calls it while it builds the app); a key registered again is replaced. */
export function registerTriggers(defs: readonly TriggerDef[]): void {
  for (const d of defs) registry.set(triggerKey(d.module, d.kind), d);
}
/** The trigger `module.kind`, or undefined when no module registered it (a module removed since). */
export const triggerOf = (module: string, kind: string): TriggerDef | undefined => registry.get(triggerKey(module, kind));
/** Every registered trigger, module then label order. */
export const allTriggers = (): TriggerDef[] => [...registry.values()].sort((a, b) => a.module.localeCompare(b.module) || a.label.localeCompare(b.label));
