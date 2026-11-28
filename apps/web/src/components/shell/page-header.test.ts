import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@starterkit/ui/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PageHeader } from "./page-header";
import { SpaceScopeProvider } from "@/lib/client/page-scope";

const route = vi.hoisted(() => ({ path: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => route.path }));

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

describe("PageHeader destination scope", () => {
  it("adds scope through the shared header, preserving the description and title's accessible text", () => {
    route.path = "/users/new";
    const out = renderToStaticMarkup(h(PageHeader, { title: "New user", description: "Create an account." }));
    expect(out).toContain('data-slot="page-scope">Organization-wide</span>');
    expect(out).toContain("Create an account.");
    expect(out).toMatch(/<h1[^>]*>New user<\/h1>/);
    expect(out).not.toContain('aria-hidden="true"');
  });
  it("a guarded space name is ordinary readable text that wraps, never clipped; no extra subtitle without a description", () => {
    route.path = "/spaces/one/members";
    const out = renderToStaticMarkup(h(QueryClientProvider, { client: new QueryClient() }, h(SpaceScopeProvider, { space: { id: "one", name: "One & only space" }, children: h(PageHeader, { title: "Members" }) })));
    expect(out).toContain("Space: One &amp; only space</span>");
    expect(out).toMatch(/data-slot="page-scope"[^>]*class="[^"]*wrap-anywhere/);
    expect(out).not.toContain("truncate");
    expect(out).not.toContain('aria-hidden="true"');
    expect(out).not.toContain("max-w-[72ch]");
    route.path = "/unknown";
    expect(renderToStaticMarkup(h(PageHeader, { title: "Unknown" }))).not.toContain('data-slot="page-scope"');
    route.path = "/";
  });
});

describe("PageHeader on phone", () => {
  it("the scope and description wrap at every width and come before the actions: the title row takes the phone row", () => {
    route.path = "/users";
    const out = renderToStaticMarkup(h(TooltipProvider, null, h(PageHeader, { title: "Users", description: "Accounts that can sign in.", actions: h("button", null, "Create user") })));
    expect(out).not.toContain("truncate");
    expect(out).not.toContain("order-last");
    expect(out).toMatch(/<div class="[^"]*max-md:basis-full[^"]*"><h1/);
    expect(out).toMatch(/<p class="[^"]*max-md:grow max-md:basis-48[^"]*"><span data-slot="page-scope">/);
    expect(out.indexOf("Accounts that can sign in.")).toBeLessThan(out.indexOf("Create user"));
    route.path = "/";
  });
});
