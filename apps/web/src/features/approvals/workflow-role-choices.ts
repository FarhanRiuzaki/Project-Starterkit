import type { SpaceRoleOptionDto } from "@starterkit/shared/contracts/rbac";
import { SPACE_ROLE_TOKENS } from "@starterkit/shared/workflows";
import { categoryChip } from "@/lib/shared/categories";

const reserved = new Set(SPACE_ROLE_TOKENS);

export function workflowRoleChoices(catalog: readonly SpaceRoleOptionDto[]) {
  const names = new Set(catalog.map((r) => r.name.toLowerCase()));
  return catalog.flatMap((role) => {
    const selector = `space:${role.key}`;
    const shadowed = !reserved.has(selector) && names.has(selector);
    const space = {
      selector, label: role.name, description: "In a space", slot: categoryChip("spaceRole", role.key), space: true,
      disabled: !role.assignable,
      reason: role.blockedReason,
    };
    const app = {
      selector: role.name, label: role.name, description: "In the app", slot: categoryChip("role", role.name), space: false,
      disabled: false, reason: null,
    };
    // An exact reserved token resolves in the space. Otherwise legacy app role names take priority.
    return [
      ...(shadowed ? [] : [space]),
      ...(reserved.has(role.name) ? [] : [app]),
    ];
  });
}

export type WorkflowRoleChoice = ReturnType<typeof workflowRoleChoices>[number];
