"""Stream and check the actual detail rows using Python ZIP/XML or Poppler."""
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
import zipfile

fmt, path, count, width = sys.argv[1:]
count, width = int(count), int(width)
if fmt == "pdf":
    text = subprocess.check_output(["pdftotext", "-layout", path, "-"], text=True)
    assert [int(v) for v in re.findall(r"row(\d+)-col0-fixture", text)] == list(range(1, count + 1))
else:
    with zipfile.ZipFile(path) as archive, archive.open("xl/worksheets/sheet1.xml") as sheet:
        assert "xl/sharedStrings.xml" not in archive.namelist()
        rows = 0
        for _, row in ET.iterparse(sheet):
            if row.tag.rsplit("}", 1)[-1] != "row":
                continue
            if rows:
                assert len(row) == width
                for col, cell in enumerate(row):
                    assert "".join(cell.itertext()) == f"row{rows}-col{col}-fixture"
            rows += 1
            row.clear()
        assert rows == count + 1
print(f"{count} detail rows verified")
