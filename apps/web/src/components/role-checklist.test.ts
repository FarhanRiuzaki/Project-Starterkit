import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TooltipProvider } from "@starterkit/ui/ui/tooltip";
import { RoleChecklist, toggleRole } from "./role-checklist";

const customRole = "c9be7fb4-9bd9-46a5-934f-eb9d4e45257f";
const options = [
  { key: customRole, name: "Roster coordinator", description: "Manage members" },
  { key: "viewer", name: "Roster reader", reason: "You can only assign roles you hold in this space." },
];
const render = (value: string[]) =>
  renderToStaticMarkup(h(TooltipProvider, null, h(RoleChecklist, { legend: "Roles in Operations", options, value, onChange: () => {} })));
const box = (html: string, label: string) => new RegExp(`<button[^>]*role="checkbox"[^>]*aria-label="${label}"[^>]*>`).exec(html)?.[0] ?? "";

describe("RoleChecklist", () => {
  it("uses the catalog name and description and the key for selection", () => {
    const html = render([customRole]);
    expect(html).toContain("Roles in Operations");
    expect(html).toContain("Manage members");
    expect(box(html, "Roster coordinator")).toContain('aria-checked="true"');
    expect(box(html, "Roster reader")).toContain('aria-checked="false"');
  });

  it("preserves selections from other pages and blocks toggling a role outside delegation authority", () => {
    expect(toggleRole(["off-page"], options[0]!)).toEqual(["off-page", customRole]);
    expect(toggleRole(["off-page", customRole], options[0]!)).toEqual(["off-page"]);
    expect(toggleRole(["viewer"], options[1]!)).toEqual(["viewer"]);
    const html = render(["viewer"]);
    expect(box(html, "Roster reader")).toMatch(/aria-checked="true".*aria-readonly="true"/);
    expect(html).toContain(options[1]!.reason);
  });
});
