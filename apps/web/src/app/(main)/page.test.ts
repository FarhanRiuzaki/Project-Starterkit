import { beforeEach, describe, expect, it, vi } from "vitest";

// Home's page guard before its reads (W1-8 review B6): a session that must change its password is sent to
// /me/security by requirePagePermission, and Home must not have started its reads (the approvals inbox) by then.
const guard = vi.hoisted(() => ({ requirePagePermission: vi.fn() }));
const prefetch = vi.hoisted(() => ({
  reads: { dashboard: vi.fn(() => ({ key: ["dashboard"], path: "/api/dashboard" })), waitingForMe: vi.fn(() => ({ key: ["approvals", "x"], path: "/api/approvals?mine=1" })) },
  Prefetch: ({ children }: { children: unknown }) => children,
  toSearch: () => new URLSearchParams(),
}));
vi.mock("@/lib/server/page-guard", () => guard);
vi.mock("@/lib/server/prefetch", () => prefetch);
vi.mock("@/features/approvals/waiting-for-me", () => ({ WaitingForMe: () => null }));
vi.mock("@/features/dashboard/dashboard-page", () => ({ DashboardPage: () => null }));

import Page from "./page";

const open = () => Page({ searchParams: Promise.resolve({}) });
beforeEach(() => vi.clearAllMocks());

describe("Home (/) page guard", () => {
  it("a session the guard sends elsewhere (password change required) starts no read", async () => {
    guard.requirePagePermission.mockRejectedValue(new Error("redirect:/me/security"));
    await expect(open()).rejects.toThrow("redirect:/me/security");
    expect(prefetch.reads.waitingForMe).not.toHaveBeenCalled();
    expect(prefetch.reads.dashboard).not.toHaveBeenCalled();
  });
  it("a session it lets through reads the dashboard and Waiting for me, once each", async () => {
    guard.requirePagePermission.mockResolvedValue({ user: {}, perms: [], grantablePermissions: [], csrf: "c" });
    await expect(open()).resolves.toBeTruthy();
    expect(guard.requirePagePermission).toHaveBeenCalledWith(null);
    expect(prefetch.reads.waitingForMe).toHaveBeenCalledTimes(1);
    expect(prefetch.reads.dashboard).toHaveBeenCalledTimes(1);
  });
});
