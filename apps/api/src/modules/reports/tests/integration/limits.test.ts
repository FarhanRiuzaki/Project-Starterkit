import { expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { readdir } from "node:fs/promises";
import { db } from "../../../../kernel/db";
import { call } from "../../../../../test/helpers/app";
import { withSpace } from "../../../spaces";
import { makeReport } from "../../make";
import { reportFiles, reportWorkRows } from "../../schema";
import { fileFixture } from "./file-fixture";

for (const mode of ["scanned", "pdf", "staged", "encoded"] as const) it("fails the real " + mode + " limit without publishing partial output", async () => {
  const text = "x".repeat(mode === "staged" ? 10000 : mode === "encoded" ? 8000 : 1);
  const total = { scanned: 100001, pdf: 5001, staged: 275, encoded: 2 }[mode];
  const f = await fileFixture({ read: async (_tx, _scope, _boundary, cursor, limit) => {
    expect(limit).toBe(500);
    const start = Number(cursor ?? 0), end = Math.min(total, start + limit);
    return { rows: Array.from({ length: end - start }, (_, i) => ({ id: String(start + i), values: { name: text, active: true, roleNames: "Member", username: "private" } })),
      next: end < total ? String(end) : null };
  } });
  try {
    if (mode === "scanned") f.spec.filters = [{ field: "name", op: "is", values: ["no match"] }];
    if (mode === "pdf") f.spec.output.format = "pdf";
    if (mode === "staged" || mode === "encoded") {
      f.spec.output.format = "txt";
      const col = f.spec.columns[0]!;
      f.spec.columns = Array.from({ length: 100 }, (_, i) => ({ ...col, id: "column" + i,
        content: mode === "encoded" && i > 0 ? { kind: "text", value: "" } : col.content,
        layout: { align: "left", width: i ? 200 : 1 } }));
    }
    await f.activate();
    const { id } = await (await f.request()).json() as { id: string };
    await makeReport(db, { spaceId: f.spaceId, fileId: id });
    const scope = { spaceIds: [f.spaceId], userId: null };
    const [done] = await withSpace(scope, tx => tx.select().from(reportFiles).where(eq(reportFiles.id, id)));
    expect(done).toMatchObject({ state: "failed", checksum: null, relativePath: null });
    expect(done?.error).toContain({ scanned: "100,000", pdf: "5,000", staged: "Staged data exceeds 256 MiB", encoded: "Output exceeds 256 MiB" }[mode]);
    expect((await call("GET", f.base + "/files/" + id + "/download", { token: f.token })).status).toBe(409);
    expect(await withSpace(scope, tx => tx.select().from(reportWorkRows))).toHaveLength(0);
    expect(await readdir(f.root)).toEqual([".report-volume"]);
  } finally { await f.cleanup(); }
}, 90000);
