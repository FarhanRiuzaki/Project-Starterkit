import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TooltipProvider } from "@starterkit/ui/ui/tooltip";
import { LAST_SPACE_ADMIN, ROLE_DESCRIPTION, ROLE_LABEL, SPACE_ROLES, type SpaceRole } from "@starterkit/shared/spaces";
import { RoleChecklist, toggleRole } from "./role-checklist";

const render = (value: SpaceRole[], lockedSpaceAdmin = false) =>
  renderToStaticMarkup(h(TooltipProvider, null, h(RoleChecklist, { legend: "Roles in Operations", value, onChange: () => {}, lockedSpaceAdmin })));
/** The checkbox button of `role` (its aria-label is the role's label). */
const box = (html: string, role: SpaceRole) => new RegExp(`<button[^>]*role="checkbox"[^>]*aria-label="${ROLE_LABEL[role]}"[^>]*>`).exec(html)?.[0] ?? "";

describe("RoleChecklist", () => {
  it("one checkbox per space role in SPACE_ROLES order, each with its description, and the legend", () => {
    const html = render(["maker"]);
    expect([...html.matchAll(/role="checkbox"[^>]*aria-label="([^"]+)"/g)].map((m) => m[1])).toEqual(SPACE_ROLES.map((r) => ROLE_LABEL[r]));
    for (const r of SPACE_ROLES) expect(html).toContain(ROLE_DESCRIPTION[r].replace(/'/g, "&#x27;"));
    expect(html).toContain("Roles in Operations");
    expect(box(html, "maker")).toContain('aria-checked="true"');
    expect(box(html, "viewer")).toContain('aria-checked="false"');
  });

  it("toggling keeps SPACE_ROLES order and never changes Space admin while it is locked", () => {
    expect(toggleRole(["viewer"], "maker", false)).toEqual(["maker", "viewer"]);
    expect(toggleRole(["space_admin", "viewer"], "space_admin", true)).toEqual(["space_admin", "viewer"]);
    expect(toggleRole(["space_admin", "viewer"], "space_admin", false)).toEqual(["viewer"]);
    expect(toggleRole(["maker", "checker"], "checker", true)).toEqual(["maker"]);
  });

  it("the only active space admin: Space admin is checked and read-only, saying why", () => {
    const html = render(["space_admin", "checker"], true);
    expect(box(html, "space_admin")).toContain('aria-checked="true"');
    expect(box(html, "space_admin")).toContain('aria-readonly="true"');
    expect(html).toContain(LAST_SPACE_ADMIN);
    expect(box(render(["space_admin"]), "space_admin")).not.toContain("aria-readonly");
  });
});
