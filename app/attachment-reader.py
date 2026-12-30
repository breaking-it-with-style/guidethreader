# Reads Word, Excel, PDF and other files. The only Python the app itself uses.
"""Read bounded uploaded files from stdin and return source units on stdout."""
import base64
import csv
import io
import json
import re
import sys
import zipfile
import xml.etree.ElementTree as ET

MAX_TEXT = 8_000_000
KIND = sys.argv[1]

def unit(label, text, **fields):
    return {"label": label, "text": text, **fields}

def read_text(raw):
    return raw.decode("utf-16" if raw.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig")

def local(tag):
    return tag.rsplit("}", 1)[-1]

def descendants(node, name):
    return (item for item in node.iter() if local(item.tag) == name)

def attribute(node, name, default=None):
    return next((value for key, value in node.attrib.items() if local(key) == name), default)

def archive(raw):
    document = zipfile.ZipFile(io.BytesIO(raw))
    entries = document.infolist()
    if len(entries) > 4000 or sum(item.file_size for item in entries) > 48_000_000:
        raise ValueError("The document expands beyond the processing limit.")
    if len({item.filename for item in entries}) != len(entries):
        raise ValueError("The document has duplicate internal parts.")
    return document

def xml_part(document, name):
    value = document.read(name)
    if "\x00" in value.decode("utf-8-sig") or b"<!DOCTYPE" in value.upper() or b"<!ENTITY" in value.upper():
        raise ValueError("The XML contains an unsupported declaration.")
    return ET.fromstring(value)

def documents(raw):
    with archive(raw) as document:
        names = document.namelist()
        root = xml_part(document, "word/document.xml")
        body = next(descendants(root, "body"))
        segments = []
        paragraph_count = table_count = 0
        checks = []

        def paragraph(row):
            return "".join(item.text or "" if local(item.tag) in {"t", "delText", "instrText"} else
                           "\t" if local(item.tag) == "tab" else "\n"
                           for item in row.iter() if local(item.tag) in {"t", "delText", "instrText", "tab", "br"})

        def checkboxes(node, label, locator):
            for control in descendants(node, "checkbox"):
                state = next(descendants(control, "checked"), None)
                if state is not None:
                    checks.append({"locator": locator, "label": label,
                                   "state": attribute(state, "val", "1").lower() not in {"0", "off", "false"}})

        def walk(node):
            nonlocal paragraph_count, table_count
            for child in node:
                tag = local(child.tag)
                if tag == "p":
                    paragraph_count += 1
                    content = paragraph(child)
                    if content:
                        row = next(descendants(child, "pStyle"), None)
                        label = attribute(row, "val", "") if row is not None else ""
                        segments.append(unit("Paragraph " + str(paragraph_count), content, style=label))
                    checkboxes(child, content.strip(), "Paragraph " + str(paragraph_count))
                elif tag == "tbl":
                    table_count += 1
                    locator = "Table " + str(table_count)
                    table = []
                    for row in (item for item in child if local(item.tag) == "tr"):
                        cells = ["\n".join(paragraph(p) for p in descendants(cell, "p"))
                                 for cell in row if local(cell.tag) == "tc"]
                        table.append(cells)
                        checkboxes(row, " ".join(cell for cell in cells if cell.strip()).strip(),
                                   locator + " · row " + str(len(table)))
                    segments.append(unit(locator, "\n".join("\t".join(row) for row in table), rows=table))
                else:
                    walk(child)

        walk(body)
        links = [attribute(item, "Target") for name in names if re.match(r"word/_rels/.+\.rels$", name)
                 for item in xml_part(document, name) if attribute(item, "Type", "").endswith("/hyperlink")
                 and attribute(item, "TargetMode") == "External"]
        ancillary = []
        for name in names:
            if re.fullmatch(r"word/(?:header\d+|footer\d+|comments|footnotes|endnotes)\.xml", name):
                ancillary.append(unit(name, "\n".join(paragraph(item) for item in descendants(xml_part(document, name), "p"))))
        visuals = [name for name in names if name.startswith("word/media/") and not name.endswith("/")]
        return {"description": "Word document" + (" with checklist controls" if checks else ""),
                "units": segments + ancillary, "checks": checks, "links": sorted(set(filter(None, links))),
                "visuals": visuals, "limits": ["Embedded visuals are preserved in the original and have not been interpreted."] if visuals else []}

def spreadsheet(raw):
    with archive(raw) as document:
        root = xml_part(document, "xl/workbook.xml")
        names = document.namelist()
        shared = []
        if "xl/sharedStrings.xml" in names:
            shared = ["".join(row.text or "" for row in descendants(item, "t"))
                      for item in descendants(xml_part(document, "xl/sharedStrings.xml"), "si")]
        targets = {attribute(item, "Id"): attribute(item, "Target") for item in xml_part(document, "xl/_rels/workbook.xml.rels")}
        units = []
        limits = ["Formulas are retained as written. The app does not execute them."]
        for sheet in descendants(root, "sheet"):
            title = attribute(sheet, "name")
            target = targets.get(attribute(sheet, "id"), "")
            target = target.removeprefix("/") if target.startswith("/") else "xl/" + target
            if not re.fullmatch(r"xl/worksheets/[^/]+\.xml", target):
                limits.append("Unsupported sheet type: " + title)
                continue
            grid = []
            for row in descendants(xml_part(document, target), "row"):
                cells = {}
                for cell in (child for child in row if local(child.tag) == "c"):
                    value_node = next(descendants(cell, "v"), None)
                    value = value_node.text if value_node is not None else ""
                    kind = attribute(cell, "t")
                    if kind == "s":
                        value = shared[int(value)]
                    if kind == "inlineStr":
                        value = "".join(item.text or "" for item in descendants(cell, "t"))
                    if kind == "b":
                        value = {"1": True, "0": False}.get(value, value)
                    formula = next(descendants(cell, "f"), None)
                    address = attribute(cell, "r")
                    if not address:
                        raise ValueError("A spreadsheet cell has no address.")
                    cells[address] = {"formula": formula.text, "cached": value} if formula is not None else value
                grid.append(cells)
            links = []
            rel = target.replace("worksheets/", "worksheets/_rels/") + ".rels"
            if rel in names:
                links = [attribute(link, "Target") for link in xml_part(document, rel)
                         if attribute(link, "Type", "").endswith("/hyperlink") and attribute(link, "TargetMode") == "External"]
            units.append(unit("Sheet " + title, "\n".join(" · ".join(key + "=" + str(value) for key, value in row.items())
                                                          for row in grid), rows=grid, links=links))
        visuals = [name for name in names if name.startswith(("xl/media/", "xl/drawings/")) and not name.endswith("/")]
        if visuals:
            limits.append("Spreadsheet visuals and drawing controls are preserved in the original. Unread check states stay unknown.")
        return {"description": "Excel workbook", "units": units, "visuals": visuals, "limits": limits}

def pdf(raw):
    from pypdf import PdfReader
    reader = PdfReader(io.BytesIO(raw), strict=True)
    if reader.is_encrypted:
        raise ValueError("This PDF is encrypted. Upload an unlocked copy for text review.")
    pages = []
    visuals = []
    limits = []
    checks = []
    for index, page in enumerate(reader.pages, start=1):
        if index > 1000:
            raise ValueError("The PDF exceeds the processing limit of 1,000 pages.")
        value = page.extract_text(extraction_mode="layout") or ""
        label = "Page " + str(index)
        if not value.strip():
            limits.append(label + " has no extractable text. It may be scanned or blank.")
        resources = page.get("/Resources")
        objects = resources.get_object().get("/XObject") if resources else None
        if objects:
            visuals.append(label + " has embedded objects")
        links = []
        for ref in page.get("/Annots", ()):
            item = ref.get_object()
            parent = item.get("/Parent")
            parent = parent.get_object() if parent else {}
            action = item.get("/A")
            if action and action.get_object().get("/URI"):
                links.append(str(action.get_object()["/URI"]))
            if item.get("/Subtype") == "/Widget" and item.get("/FT", parent.get("/FT")) == "/Btn":
                flags = int(item.get("/Ff", parent.get("/Ff", 0)))
                if not flags & ((1 << 15) | (1 << 16)):
                    state = str(item.get("/AS", item.get("/V", parent.get("/V", ""))))
                    checks.append({"locator": label, "label": str(item.get("/T", parent.get("/T", ""))),
                                   "state": None if not state else state != "/Off"})
        pages.append(unit(label, value, links=links))
    if visuals:
        limits.append("Local text extraction does not interpret embedded images or visual checkboxes. For connected visual review, choose the pages you want to discuss.")
    return {"description": "PDF document", "units": pages, "limits": limits, "checks": checks, "visuals": visuals}

def process(raw):
    if KIND == "docx":
        return documents(raw)
    if KIND == "xlsx":
        return spreadsheet(raw)
    if KIND == "pdf":
        return pdf(raw)
    if KIND in {"png", "jpg", "jpeg", "webp", "gif"}:
        from PIL import Image
        with Image.open(io.BytesIO(raw)) as image:
            animated = bool(getattr(image, 'is_animated', False))
            image.verify()
            label = image.format + " image · " + str(image.width) + " × " + str(image.height)
        return {"description": label, "units": [], "visuals": ["Original image"], "inlineMedia": not animated,
                "limits": ["Choose a still frame for visual review." if animated else
                           "The original image is saved. Attach it to a connected message to request visual review."]}
    value = read_text(raw)
    if KIND in {"csv", "tsv"}:
        csv.field_size_limit(MAX_TEXT)
        rows = list(csv.reader(io.StringIO(value, newline=""), delimiter="\t" if KIND == "tsv" else ",", strict=True))
        return {"description": "Delimited spreadsheet · " + str(len(rows)) + " rows",
                "units": [unit("Rows " + str(index + 1) + "–" + str(min(index + 100, len(rows))),
                               "\n".join("\t".join(row) for row in rows[index:index + 100]), rows=rows[index:index + 100])
                          for index in range(0, len(rows), 100)]}
    if KIND == "json":
        document = json.loads(value)
        description = "JSON " + ("object" if isinstance(document, dict) else "array" if isinstance(document, list) else "document")
    else:
        description = "Markdown guide or conversation" if KIND in {"md", "markdown"} else "Plain text notes or guide"
    lines = value.splitlines()
    return {"description": description, "units": [unit("Lines " + str(index + 1) + "–" + str(min(index + 120, len(lines))),
                                                                    "\n".join(lines[index:index + 120]), line=index + 1)
                                                  for index in range(0, len(lines), 120)]}

def selected_visual(raw):
    if KIND == 'pdf-part':
        from pypdf import PdfReader, PdfWriter
        reader = PdfReader(io.BytesIO(raw), strict=True)
        start, count = map(int, sys.argv[2:4])
        if reader.is_encrypted or not 0 <= start < len(reader.pages) or not 1 <= count <= 12 or start + count > len(reader.pages):
            raise ValueError('These PDF pages are unavailable for review.')
        writer = PdfWriter()
        for position in range(start, start + count):
            writer.add_page(reader.pages[position], excluded_keys=['/AA', '/Metadata'])
        output = io.BytesIO()
        writer.write(output)
        binary = output.getvalue()
        mime = 'application/pdf'
    else:
        from PIL import Image
        Image.MAX_IMAGE_PIXELS = 20_000_000
        item = sys.argv[2]
        if not re.fullmatch(r'(?:word|xl)/media/[^/]+\.(?:png|jpe?g|webp|gif)', item, re.IGNORECASE):
            raise ValueError('Choose a supported embedded still image.')
        with archive(raw) as document, Image.open(io.BytesIO(document.read(item))) as image:
            if image.width * image.height > Image.MAX_IMAGE_PIXELS or getattr(image, 'is_animated', False):
                raise ValueError('Save a smaller still image to discuss it.')
            normalized = image.convert('RGBA' if 'A' in image.getbands() else 'RGB')
            output = io.BytesIO()
            normalized.save(output, format='PNG')
            binary = output.getvalue()
            mime = 'image/png'
    if not binary or len(binary) > 12 * 1024 * 1024:
        raise ValueError('This visual selection exceeds the per-request limit. The original remains available.')
    return {'mime': mime, 'bytes': base64.b64encode(binary).decode('ascii'), 'units': []}

try:
    raw = sys.stdin.buffer.read()
    result = selected_visual(raw) if KIND in {'pdf-part', 'office-image'} else process(raw)
    rendered = json.dumps(result, ensure_ascii=True)
    if len(rendered) > 32_000_000 or sum(len(row["text"]) for row in result["units"]) > MAX_TEXT:
        raise ValueError("The extracted content exceeded the processing limit. Split the document into smaller files to review it.")
    print(rendered)
except ImportError:
    print(json.dumps({"error": "Reading attached files needs Python with pypdf and Pillow. The manual says how, under When something goes wrong. The original is saved."}))
except UnicodeError:
    print(json.dumps({"error": "Text encoding could not be read. Save the file as UTF-8 or UTF-16 and upload it again."}))
except ValueError as error:
    print(json.dumps({"error": str(error) if not isinstance(error, json.JSONDecodeError) else "The JSON file is invalid."}))
except Exception:
    print(json.dumps({"error": "The parser could not read this file. It may be damaged, encrypted, or use unsupported features."}))
