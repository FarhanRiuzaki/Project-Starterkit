import { createElement as h, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TooltipProvider } from "@starterkit/ui/ui/tooltip";
import type { ApprovalRowDto } from "@starterkit/shared/contracts/approvals";
import { APPROVAL_COLUMNS, chainText } from "./approval-columns";
import { noMatchText } from "./approvals-page";

const R: ApprovalRowDto = {
  id: "q1", module: "projects", kind: "archive", trigger: "Archive a project", subject: { id: "p1", label: "Apollo", href: "/projects/p1" }, status: "pending",
  level: { at: 1, of: 2 }, workflowName: "Two eyes", ruleName: "Otherwise", requester: { id: "u1", name: "Maker" }, requestedAt: "2026-11-20T01:00:00Z", decidedAt: null, blocked: null,
};
const cell = (key: string, r: ApprovalRowDto = R) => renderToStaticMarkup(h(TooltipProvider, null, h(Fragment, null, APPROVAL_COLUMNS.find((c) => c.key === key)!.cell(r))));

describe("approvals inbox columns", () => {
  it("change, status, workflow, asked by, asked, waiting for: six, in that order", () => {
    expect(APPROVAL_COLUMNS.map((c) => c.header)).toEqual(["Change", "Status", "Workflow", "Asked by", "Asked", "Waiting for"]);
  });
  it("the change links to the request page and names what is asked; the workflow says its level while it waits", () => {
    expect(cell("label")).toContain('href="/approvals/q1"');
    expect(cell("label")).toContain("Archive a project");
    expect(chainText(R)).toBe("Two eyes · level 1 of 2");
    expect(chainText({ ...R, status: "approved" })).toBe("Two eyes");
    expect(cell("status")).toContain("Waiting");
  });
  it("waiting for the viewer: You and Review; else why not", () => {
    expect(cell("decision")).toContain("Review");
    expect(cell("decision", { ...R, blocked: "Level 1 waits for 1 of Approver." })).toContain("Level 1 waits for 1 of Approver.");
  });
});

describe("approvals inbox empty state", () => {
  it("no match under Waiting for me says how to show every request", () => {
    expect(noMatchText(true)).toBe("Change the search or filters, or untick Waiting for me to show every request.");
    expect(noMatchText(false)).toBe("Change the search or filters, or clear them to see every request.");
  });
});
