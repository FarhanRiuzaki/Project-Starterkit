import { chromium } from "playwright-core";
import { sectionOn } from "@starterkit/shared/report-spec";
import { REPORT_LIMITS } from "@starterkit/shared/reports";
import { reportConfig } from "../../kernel/config";
import { pdfHead, pdfRow } from "./pdf-html";
import { ArtifactLimit } from "./storage";
import { writeChunk, type WriterInput } from "./writer";

const launch = (timeout: number) => chromium.launch({ executablePath: reportConfig().REPORT_CHROMIUM_PATH, headless: true, timeout });
export async function probePdf(): Promise<boolean> {
  try {
    const browser = await launch(5000);
    const timer = setTimeout(() => { void browser.close().catch(() => {}); }, 5000);
    try {
      const page = await browser.newPage({ javaScriptEnabled: false, offline: true, serviceWorkers: "block" });
      await page.setContent("<p>Report</p>");
      return (await page.pdf()).subarray(0, 5).toString() === "%PDF-";
    } finally { clearTimeout(timer); await browser.close(); }
  } catch { return false; }
}

export async function writePdf({ spec, lines, sink, signal, deadline }: WriterInput) {
  const chunks = [pdfHead(spec)];
  let htmlBytes = Buffer.byteLength(chunks[0]!) + 8;
  for await (const line of lines) {
    signal.throwIfAborted();
    const html = pdfRow(line, spec);
    htmlBytes += Buffer.byteLength(html);
    if (htmlBytes > REPORT_LIMITS.outputBytes) throw new ArtifactLimit("PDF layout exceeds 256 MiB. Reduce the rows or columns.");
    chunks.push(html);
  }
  chunks.push("</table>");
  signal.throwIfAborted();
  const browser = await launch(Math.max(1, Math.min(30000, (deadline ?? Date.now() + 30000) - Date.now())));
  const cancel = () => { void browser.close().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    signal.throwIfAborted();
    const context = await browser.newContext({ javaScriptEnabled: false, offline: true, serviceWorkers: "block" });
    await context.route("**/*", route => route.abort());
    const page = await context.newPage();
    await page.setContent(chunks.join(""), { waitUntil: "load" });
    chunks.length = 0;
    const cdp = await context.newCDPSession(page);
    const { stream } = await cdp.send("Page.printToPDF", { preferCSSPageSize: true, printBackground: true, transferMode: "ReturnAsStream",
      displayHeaderFooter: sectionOn(spec, "footer") && spec.footerOptions?.pageNumbers === true,
      headerTemplate: "<span></span>",
      footerTemplate: '<div style="width:100%;padding-right:12mm;font:8pt sans-serif;text-align:right">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>',
    });
    if (!stream) throw new Error("PDF renderer did not provide a stream");
    for (;;) {
      signal.throwIfAborted();
      const chunk = await cdp.send("IO.read", { handle: stream, size: 65536 });
      if (chunk.data) await writeChunk(sink, Buffer.from(chunk.data, chunk.base64Encoded ? "base64" : "utf8"));
      if (chunk.eof) break;
    }
    await cdp.send("IO.close", { handle: stream });
  } finally { signal.removeEventListener("abort", cancel); await browser.close(); }
}
