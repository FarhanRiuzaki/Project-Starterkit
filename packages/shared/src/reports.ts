export const REPORT_FORMATS = ["csv", "xlsx", "txt", "pdf"] as const;
export const REPORT_FILTERS = ["is", "is_not", "any_of", "contains", "empty", "not_empty", "gt", "lt"] as const;
export const REPORT_LIMITS = {
  columns: 100, headerRows: 20, groups: 3, textWidth: 200, expressionLength: 2_000, expressionNodes: 200, expressionDepth: 20,
  stepsPerRow: 10_000, resultLength: 10_000, previewScan: 200, previewRows: 5,
  page: 500, scanned: 100_000, detailRows: 100_000, pdfRows: 5_000, stagedBytes: 256 * 1024 * 1024,
  outputBytes: 256 * 1024 * 1024, jobMs: 10 * 60_000, concurrentJobs: 2,
} as const;
export const REPORT_DATASET_SORTS = ["label", "key"] as const;
export const REPORT_TEMPLATE_SORTS = ["name", "createdAt"] as const;
