import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@starterkit/ui/ui/tooltip";
import { PageHeader } from "./page-header";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

const html = (more: Parameters<typeof PageHeader>[0]["more"]) => renderToStaticMarkup(h(TooltipProvider, null, h(PageHeader, { title: "Website redesign", more })));

describe("PageHeader more actions", () => {
  it("a destructive action that opens its own confirmation (Archive project) is only in the ⋯ menu, never a header button", () => {
    const out = html([{ label: "Restore project", onSelect: () => {} }, { label: "Archive project", destructive: true, onSelect: () => {} }]);
    expect(out).toContain(">Restore project</button>");
    // the header's buttons are Restore project and the ⋯ trigger: Archive project is no button of its own
    expect([...out.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => m[1]!.replace(/<[^>]*>/g, ""))).toEqual(["Restore project", ""]);
    // the menu trigger shows at every width once a destructive action is in it
    expect(out).toMatch(/<button[^>]*aria-label="More actions"(?![^>]*md:hidden)[^>]*>/);
  });
});
