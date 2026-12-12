import { finished } from "node:stream/promises";
import { newArtifact } from "../../storage";
import { expect, it } from "bun:test";
import { mkdtemp, mkdir, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pinReportVolume } from "../../volume";
import { probePdf } from "../../write-pdf";

it("pins artifact operations to one private directory and detects replacement and substituted markers", async () => {
  const parent = await mkdtemp(join(tmpdir(), "report-mount-")), root = join(parent, "active"), id = crypto.randomUUID();
  try {
    await mkdir(root, { mode: 0o700 });
    await expect(pinReportVolume(root, id)).rejects.toThrow();
    await writeFile(join(root, ".report-volume"), id, { mode: 0o600 });
    const volume = await pinReportVolume(root, id, true);
    try {
      await rename(root, join(parent, "original"));
      await mkdir(root, { mode: 0o700 });
      await writeFile(join(root, ".report-volume"), crypto.randomUUID(), { mode: 0o600 });
      await expect(volume.check()).rejects.toThrow();
      await writeFile(join(volume.path, "pinned"), "original");
      expect(await readFile(join(parent, "original/pinned"), "utf8")).toBe("original");
      expect(await Bun.file(join(root, "pinned")).exists()).toBe(false);
      await rm(join(root, ".report-volume"));
      await symlink(join(parent, "original/.report-volume"), join(root, ".report-volume"));
      await expect(pinReportVolume(root, id)).rejects.toThrow();
    } finally { await volume.close(); }
  } finally { await rm(parent, { recursive: true, force: true }); }
});

it("reports an unusable Chromium executable as unavailable", async () => {
  const previous = process.env.REPORT_CHROMIUM_PATH;
  try { process.env.REPORT_CHROMIUM_PATH = "/missing/report-browser"; expect(await probePdf()).toBe(false); }
  finally { if (previous === undefined) delete process.env.REPORT_CHROMIUM_PATH; else process.env.REPORT_CHROMIUM_PATH = previous; }
});

it("cannot publish a prepared file through a substituted path", async () => {
  const parent = await mkdtemp(join(tmpdir(), "report-publish-")), root = join(parent, "active"), id = crypto.randomUUID();
  try {
    await mkdir(root, { mode: 0o700 });
    await writeFile(join(root, ".report-volume"), id, { mode: 0o600 });
    const volume = await pinReportVolume(root, id);
    try {
      const artifact = await newArtifact(volume, crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID(), new AbortController().signal);
      try {
        artifact.sink.end("original");
        await finished(artifact.sink);
        await rename(root, join(parent, "original"));
        await mkdir(root, { mode: 0o700 });
        await writeFile(join(root, ".report-volume"), crypto.randomUUID(), { mode: 0o600 });
        await expect(artifact.publish()).rejects.toThrow();
        expect(await readdir(root)).toEqual([".report-volume"]);
        expect((await readdir(volume.path)).filter(n => n.endsWith(".done"))).toBeEmpty();
      } finally { await artifact.close(); }
    } finally { await volume.close(); }
  } finally { await rm(parent, { recursive: true, force: true }); }
});
