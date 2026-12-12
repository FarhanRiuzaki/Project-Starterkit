The report browser suite opens the downloaded CSV, TXT, XLSX and PDF files and compares their headings and rows with the space roster. The readers run separately from the API writer. From the repository root, prepare an interpreter before running the suite.

```sh
python3 -m venv .superpowers/scratch/report-readers
.superpowers/scratch/report-readers/bin/pip install -r apps/web/tests/e2e/readers/requirements.txt
export REPORT_READER_PYTHON="$PWD/.superpowers/scratch/report-readers/bin/python"
cd apps/web
bunx playwright test reports.spec.ts --project=desktop --project=tablet --project=mobile
```

The Playwright stack starts its worker and API against the isolated E2E database. Both use a private report directory under the run's scratch folder. Install the Chromium revision from the API workspace’s pinned playwright-core, or set REPORT_CHROMIUM_PATH to that executable, for PDF generation.
