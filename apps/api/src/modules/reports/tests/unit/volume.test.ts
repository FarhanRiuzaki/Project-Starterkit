import { expect, it } from "bun:test";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { provisionReportVolume, reportVolume } from "../../volume";
import { probePdf } from "../../write-pdf";

it("requires explicit private storage with an atomic durable identity and rejects a substituted marker", async () => {
  const root = await mkdtemp(join(tmpdir(), "report-mount-")), previous = process.env.REPORT_ROOT;
  try {
    process.env.REPORT_ROOT = root;
    expect(await reportVolume()).toBeNull();
    const ids = await Promise.all([provisionReportVolume(root), provisionReportVolume(root)]);
    expect(ids[0]).toBe(ids[1]);
    expect(await reportVolume(true)).toEqual({ root, id: ids[0] });
    await rm(join(root, ".report-volume"));
    await writeFile(join(root, "elsewhere"), ids[0]!, { mode: 0o600 });
    await symlink(join(root, "elsewhere"), join(root, ".report-volume"));
    expect(await reportVolume()).toBeNull();
    const shared = join(root, "public");
    await mkdir(shared, { mode: 0o755 });
    await expect(provisionReportVolume(shared)).rejects.toThrow();
  } finally {
    if (previous === undefined) delete process.env.REPORT_ROOT; else process.env.REPORT_ROOT = previous;
    await rm(root, { force: true, recursive: true });
  }
});

it("reports an unusable Chromium executable as unavailable", async () => {
  const previous = process.env.REPORT_CHROMIUM_PATH;
  try { process.env.REPORT_CHROMIUM_PATH = "/missing/report-browser"; expect(await probePdf()).toBe(false); }
  finally { if (previous === undefined) delete process.env.REPORT_CHROMIUM_PATH; else process.env.REPORT_CHROMIUM_PATH = previous; }
});
