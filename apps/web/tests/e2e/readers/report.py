"""Verify a downloaded roster independently. Install requirements.txt and set REPORT_READER_PYTHON."""
import csv
import json
import sys
from pathlib import Path

from openpyxl import load_workbook
from pypdf import PdfReader


def verify(filename, expected):
    headings = expected["headers"]
    rows = expected["rows"]
    suffix = filename.suffix
    if suffix == ".csv":
        with filename.open(encoding="utf-8-sig", newline="") as source:
            cells = list(csv.reader(source))
    elif suffix == ".xlsx":
        book = load_workbook(filename, read_only=True, data_only=True)
        cells = [[str(v) for v in row] for row in book.active.values]
        book.close()
    elif suffix == ".txt":
        lines = filename.read_text(encoding="utf-8-sig").splitlines()
        cells = [[line[i:i + 20].strip() for i in range(0, len(line), 20)] for line in lines]
    elif suffix == ".pdf":
        pages = PdfReader(filename).pages
        text = " ".join(" ".join(p.extract_text(extraction_mode="layout") or "" for p in pages).split())
        expected_text = " ".join(" ".join(record) for record in [headings, *rows])
        assert text == expected_text, (text, expected_text)
        return
    else:
        raise ValueError(suffix)
    assert cells == [headings, *rows], (cells, headings, rows)


if __name__ == "__main__":
    verify(Path(sys.argv[1]), json.loads(sys.argv[2]))
