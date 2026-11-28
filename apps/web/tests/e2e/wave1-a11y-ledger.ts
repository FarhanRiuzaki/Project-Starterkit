/** Gate 6 confirmed defects, removed by W2-9 when fixed. No whole-test expected failures.
 * P3b: palette/menu rows are 36px on the baseline; low-priority project touch rule only, not a failure here.
 * Triage note: document title "Create user" differs from h1 "New user"; not a failure here.
 * P5b's independent held-request probe also observed BODY at 600/1200ms in 33 confirmation variants:
 * all four bulk actions; list/detail user, role and project deletion; role creation/rename/permissions;
 * permission creation; member/session/trusted-device removal; rules/workflow/connector/credentials draft
 * discard; rules removal; workflow/space archive; saved view; password reset; user deactivation;
 * request cancellation; 2FA removal; Google disconnect; forgotten trusted login.
 * Approve and Reject both retained BUTTON focus (aria-disabled/aria-busy, no native disabled).
 * Full per-call observations and screenshots: evidence/impl/W2-7/rework/pending-final-observations.json.
 * Every observation is an exact element key. Extra AND missing observations fail (including partial fixes).
 */
// Keep measurement IDs stable after a fix: deleting its entry below changes the expectation to zero.
// Historical signatures can then be removed separately; call sites continue measuring the same criterion.
export type DefectId = "P1" | "P3a" | "P3c" | "P4" | "P5a" | "P5b" | "P6";
export const defects: Partial<Record<DefectId, { page: string; state: string; criterion: string; element: string }>> = {
  P1: { page: "/users", state: "users-pending", criterion: "1.4.3", element: "Users tbody text under data-table.tsx opacity-60" },
  P3a: { page: "/users", state: "users-bulk", criterion: "44px-hit", element: "More bulk actions: right edge hits Clear selection" },
  P3c: { page: "/|/approvals", state: "waiting-incomplete", criterion: "44px-touch", element: "Narrow in Waiting for me and All requests links" },
  P4: { page: "/users", state: "palette-open/query", criterion: "4.1.2", element: "combobox aria-activedescendant is null while an option is selected" },
  P5a: { page: "/users", state: "bulk-cancel/escape", criterion: "2.4.3", element: "body, after closing desktop Deactivate confirmation" },
  P5b: { page: "/users", state: "bulk-submit-pending", criterion: "2.4.3", element: "body while POST /api/users/bulk is held (shared ConfirmActionDialog disables its focused submit)" },
  P6: { page: "/users/new|/users/:id/edit", state: "footer", criterion: "2.4.11", element: "focused form controls entirely covered by sticky FormFooter" },
};

export function expectedDefect(id: DefectId, state: string, project: string, theme: string): readonly string[] {
  if (!defects[id]) return [];
  if (id === "P1" && state === "users-pending" && ["desktop", "mobile"].includes(project)) {
    return pending[`${project}-${theme}`] ?? ["UNRECORDED P1"];
  }
  if (id === "P3a" && state === "users-bulk" && project === "mobile") return ["More bulk actions -> Clear selection"];
  if (id === "P3c" && project === "mobile") {
    if (state === "waiting-incomplete-home") return ["Narrow in Waiting for me", "All requests"];
    if (state === "waiting-incomplete-queue") return ["All requests"];
  }
  if (id === "P4" && ["palette-open", "palette-create", "palette-pro"].includes(state)) return ["null"];
  if (id === "P5a" && project === "desktop" && ["bulk-cancel", "bulk-escape"].includes(state)) return ["BODY"];
  if (id === "P5b" && state === "bulk-submit-pending") return ["BODY"];
  if (id === "P6" && state in footers) return footers[state]!;
  throw new Error(`Ledger entry ${id} cannot cover ${project}/${state}/${theme}`);
}

// Exact DOM paths in the single Admin User row; any new rule, node, or missing node fails.
const pending: Record<string, string[]> = {
  "desktop-light": [
    "color-contrast:tbody/tr:1/td:2/span:1/span:1",
    "color-contrast:tbody/tr:1/td:2/span:1/span:2/span:2",
    "color-contrast:tbody/tr:1/td:3/span:2/span:1/span:2",
    "color-contrast:tbody/tr:1/td:4/span:2/span:2"
  ],
  "desktop-dark": [
    "color-contrast:tbody/tr:1/td:2/span:1/span:2/span:2",
    "color-contrast:tbody/tr:1/td:4/span:2/span:2"
  ],
  "mobile-dark": [
    "color-contrast:tbody/tr:1/td:2/span:1/span:2/span:2",
    "color-contrast:tbody/tr:1/td:3/span:1",
    "color-contrast:tbody/tr:1/td:4/span:1",
    "color-contrast:tbody/tr:1/td:4/span:2/span:2",
    "color-contrast:tbody/tr:1/td:6/span:1",
    "color-contrast:tbody/tr:1/td:6/span:3"
  ],
  "mobile-light": [
    "color-contrast:tbody/tr:1/td:2/span:1/span:1",
    "color-contrast:tbody/tr:1/td:2/span:1/span:2/span:2",
    "color-contrast:tbody/tr:1/td:3/span:2/span:1/span:2",
    "color-contrast:tbody/tr:1/td:4/span:2/span:2",
    "color-contrast:tbody/tr:1/td:3/span:1",
    "color-contrast:tbody/tr:1/td:4/span:1",
    "color-contrast:tbody/tr:1/td:6/span:1",
    "color-contrast:tbody/tr:1/td:6/span:3"
  ]
};
const footers: Record<string, string[]> = {
  "new-1024x768": [
    "Set a password now (FormFooter)"
  ],
  "new-1280x800": [
    "Set a password now (FormFooter)"
  ],
  "new-834x1112": [
    "Generate password (FormFooter)",
    "Copy password (FormFooter)"
  ],
  "new-390x844": [
    "Superadmin (FormFooter)",
    "Viewer (FormFooter)",
    "u-password (FormFooter)",
    "Show password (FormFooter)"
  ],
  "edit-390x844": [
    "Superadmin (FormFooter)",
    "Viewer (FormFooter)"
  ]
};

/** Kept separate from browser code so the new/stale/mis-scoped failure behavior is tested directly. */
export function reconcile(actual: readonly string[], expected: readonly string[]) {
  return {
    unexpected: actual.filter(value => !expected.includes(value)),
    stale: expected.filter(value => !actual.includes(value)),
  };
}
