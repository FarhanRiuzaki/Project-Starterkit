import { describe, expect, it, vi } from "vitest";

const shown = vi.hoisted(() => vi.fn());
const tracked = vi.hoisted(() => vi.fn());
const tones = vi.hoisted(() => ({ info: vi.fn(), warning: vi.fn(), loading: vi.fn() }));
vi.mock("sonner", () => ({ toast: Object.assign(shown, { success: shown, error: shown, ...tones, promise: tracked, dismiss: shown }) }));

import { toast, toasterMounted } from "./toast";

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("toast", () => {
  it("waits for a mounted Toaster: sonner drops a toast published while no Toaster listens", async () => {
    toast("early");
    await tick();
    expect(shown).not.toHaveBeenCalled();
    toasterMounted(true);
    await tick();
    expect(shown).toHaveBeenCalledWith("early");
  });

  it("a Toaster that unmounts (a remount, React StrictMode) holds new toasts until it is back", async () => {
    shown.mockClear();
    toasterMounted(false);
    toast.error("while away");
    await tick();
    expect(shown).not.toHaveBeenCalled();
    toasterMounted(true);
    await tick();
    expect(shown).toHaveBeenCalledWith("while away");
  });

  it("undo: an Undo action that stays 8 s; the undo runs once per click", async () => {
    shown.mockClear();
    const onUndo = vi.fn();
    toast.undo("Deactivated Bima Rahma.", onUndo, { description: "Their sessions ended." });
    await tick();
    const [message, opts] = shown.mock.calls[0]! as [string, { description: string; duration: number; action: { label: string; onClick: () => void } }];
    expect(message).toBe("Deactivated Bima Rahma.");
    expect(opts.description).toBe("Their sessions ended.");
    expect(opts.duration).toBe(8000);
    expect(opts.action.label).toBe("Undo");
    opts.action.onClick();
    expect(onUndo).toHaveBeenCalledTimes(1);
  });
});


describe("all global toast tones and promise lifecycle", () => {
  it("holds warning, info and loading until the deferred toaster is ready", async () => {
    shown.mockClear(); Object.values(tones).forEach(spy => spy.mockClear()); toasterMounted(false);
    toast.warning("Review needed"); toast.info("Update ready"); toast.loading("Saving", { id: "save" });
    await tick(); Object.values(tones).forEach(spy => expect(spy).not.toHaveBeenCalled());
    toasterMounted(true);
    await vi.waitFor(() => {
      expect(tones.warning).toHaveBeenCalledWith("Review needed");
      expect(tones.info).toHaveBeenCalledWith("Update ready");
      expect(tones.loading).toHaveBeenCalledWith("Saving", { id: "save" });
    });
    toast.dismiss("save"); await tick(); expect(shown).toHaveBeenLastCalledWith("save");
  });
  it("runs a promise factory once, returns its result, and registers one loading-to-result toast", async () => {
    tracked.mockClear(); toasterMounted(false);
    const run = vi.fn(async () => "Saved");
    const options = { loading: "Saving", success: (value: string) => value, error: "Failed" };
    expect(await toast.promise(run, options)).toBe("Saved"); expect(run).toHaveBeenCalledTimes(1);
    expect(tracked).not.toHaveBeenCalled();
    toasterMounted(true); await tick(); expect(tracked).toHaveBeenCalledTimes(1);
    expect(tracked.mock.calls[0]![1]).toBe(options);
    expect(await tracked.mock.calls[0]![0]).toBe("Saved");
  });
  it("handles a rejection before the lazy toaster mounts without swallowing the caller's error", async () => {
    tracked.mockClear(); toasterMounted(false);
    const failure = new Error("Sample failure");
    await expect(toast.promise(Promise.reject(failure), { loading: "Saving", error: "Failed" })).rejects.toBe(failure);
    toasterMounted(true); await tick();
    await expect(tracked.mock.calls[0]![0]).rejects.toBe(failure);
  });
});
