import { ApiError } from "../../kernel/errors";

export function checkRevision(row: { revision: number }, revision: number) {
  if (row.revision !== revision) throw new ApiError("invalid_state", "The version changed. Reload its latest revision.");
}
export function requireEditable(row: { archived: boolean }) {
  if (row.archived) throw new ApiError("invalid_state", "Restore the archived mapping first.");
}
