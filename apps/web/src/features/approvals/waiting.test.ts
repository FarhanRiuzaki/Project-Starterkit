import { describe, expect, it } from "vitest";
import { WAITING_COPY, waitingCount, waitingRead, waitingState } from "./waiting";

describe("Waiting for me: three states, decided by the server's totalCapped", () => {
  it("complete with rows, complete and empty, incomplete (with or without rows)", () => {
    expect(waitingState({ total: 1 })).toBe("results");
    expect(waitingState({ total: 300 })).toBe("results");
    expect(waitingState({ total: 0 })).toBe("empty");
    expect(waitingState({ total: 0, totalCapped: true })).toBe("incomplete");
    expect(waitingState({ total: 12, totalCapped: true })).toBe("incomplete");
  });
  it("an exact count only when complete; an incomplete zero shows none, never 0+", () => {
    expect(waitingCount({ total: 0 })).toBe("0");
    expect(waitingCount({ total: 1200 })).toBe("1,200");
    expect(waitingCount({ total: 12, totalCapped: true })).toBe("12+");
    expect(waitingCount({ total: 0, totalCapped: true })).toBeUndefined();
  });
  it("the incomplete copy never says nothing waits, and offers narrowing and All requests", () => {
    const words = Object.values(WAITING_COPY.incomplete).join(" ");
    expect(words).not.toMatch(/nothing waits/i);
    expect(words).toMatch(/Narrow/);
    expect(words).toMatch(/All requests/);
  });
});

it("Home reads the queue's own first page at ?mine=1, under its key (lib/server/prefetch.test.ts pins the server side)", () => {
  const url = "/api/approvals?mine=1&page=1&pageSize=15&sort=requestedAt";
  expect(waitingRead()).toEqual({ key: ["approvals", url], url });
});
