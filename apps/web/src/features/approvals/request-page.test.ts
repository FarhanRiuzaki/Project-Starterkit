// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { RequestViewDto } from "@starterkit/shared/contracts/approvals";
import { TooltipProvider } from "@starterkit/ui/ui/tooltip";
import { approvalRequest } from "@/lib/shared/queries";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("@/components/shell/page-header", () => ({ PageHeader: ({ title }: { title: string }) => h("h1", { tabIndex: -1 }, title) }));
vi.mock("@/components/route-skeleton", () => ({ LoadingShape: () => null }));
// the page returns to the queue it was opened from (W1-8) with the app router; none is opened from a queue here
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@starterkit/ui/ui/toast", () => ({ toast: vi.fn() }));
let respond: (value: unknown) => void;
let reject: (error: Error) => void;
const mutate = vi.fn(() => new Promise((yes, no) => { respond = yes; reject = no; }));
let data: RequestViewDto;
vi.mock("@/lib/client/api", () => ({
  api: (_url: string, init?: RequestInit) => init?.method ? mutate() : Promise.resolve(data),
  errorText: (e: Error) => e.message, isNotFound: () => false, retryUnlessNotFound: () => false,
}));
const { RequestPage } = await import("./request-page");
let root: Root;
async function mount(overrides: Partial<RequestViewDto> = {}) {
  data = {
    id: "r1", module: "projects", kind: "archive", trigger: "Archive a project", subject: { id: "p1", label: "Borobudur", href: null },
    status: "pending", note: "Please review", ruleName: "Age", workflowName: "Review", requester: { id: "u2", name: "Admin User" },
    requestedAt: "2030-01-18T05:00:00Z", currentLevel: 0, context: Array.from({ length: 50 }, (_, i) => ({ label: `Input ${i + 1}`, value: `Value ${i + 1}` })),
    levels: [{ name: "Review", state: "waiting", groups: [{ need: { kind: "any" }, approvals: [], left: 1, approvers: [{ id: "u1", name: "Reviewer" }], short: false }] }],
    rejection: null, override: null, cancelled: null, blocked: null, canOverride: false, canCancel: false, ...overrides,
  };
  mutate.mockClear();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(approvalRequest("r1").key, data);
  await act(async () => root.render(h(QueryClientProvider, { client: qc }, h(TooltipProvider, null, h(RequestPage, { id: "r1" })))));
}
afterEach(() => act(() => root?.unmount()));
const approve = () => [...document.querySelectorAll("button")].find(b => b.textContent === "Approve")!;
async function note(value: string) {
  const input = document.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("facts and all rule inputs precede the decision, followed by the chain, without static Tab stops", async () => {
  await mount();
  expect([...document.querySelectorAll("h2")].map(el => el.textContent)).toEqual(["Request", "Your decision", "Approval chain"]);
  const facts = document.querySelector("dl")!;
  expect(facts.textContent).toContain("Admin User");
  expect(facts.textContent).toContain("Value 50");
  expect(facts.compareDocumentPosition(document.querySelector("textarea")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(facts.querySelectorAll("[tabindex], button, a, input")).toHaveLength(0);
});

it.each(["Approve", "Reject", "Override and approve"])("failed %s keeps note, focus and alert; busy presses cannot submit twice", async (label) => {
  await mount(label === "Override and approve" ? { blocked: "The next level waits for another reviewer.", canOverride: true } : {});
  await note("Checked every input");
  const trigger = [...document.querySelectorAll("button")].find(b => b.textContent === label)!;
  trigger.focus();
  await act(async () => trigger.click());
  expect(trigger.disabled).toBe(false);
  expect(trigger.getAttribute("aria-disabled")).toBe("true");
  expect(document.activeElement).toBe(trigger);
  await act(async () => trigger.click());
  expect(mutate).toHaveBeenCalledTimes(1);
  await act(async () => reject(new Error("The request changed. Review it and try again.")));
  expect(document.querySelector("textarea")!.value).toBe("Checked every input");
  expect(document.activeElement).toBe(trigger);
  const alert = document.querySelector('[role="alert"]')!;
  expect(alert.textContent).toContain("The request changed");
  expect(trigger.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("a completed decision moves focus to the persistent page heading when its controls disappear", async () => {
  await mount();
  await note("Checked");
  approve().focus();
  await act(async () => approve().click());
  data = { ...data, status: "approved" };
  await act(async () => respond({ status: "approved" }));
  await act(() => new Promise(resolve => setTimeout(resolve, 20)));
  expect(document.querySelector("textarea")).toBeNull();
  expect(document.activeElement).toBe(document.querySelector("h1"));
});

it("completion also preserves focus when the reviewer moved back into the note while sending", async () => {
  await mount();
  approve().focus();
  await act(async () => approve().click());
  document.querySelector("textarea")!.focus();
  data = { ...data, status: "approved" };
  await act(async () => respond({ status: "approved" }));
  expect(document.activeElement).toBe(document.querySelector("h1"));
});
