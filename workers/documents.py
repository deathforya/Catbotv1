import difflib
import io
import os
import sys
import shutil
import zipfile
from pathlib import Path
from xml.etree import ElementTree

from common import InputError, MAX_EXPANDED, MAX_PAGE_PIXELS, numbers, output_files, require, tool


def office_binary():
    private = Path(sys.prefix) / "tools" / "office" / "program" / "soffice.exe"
    return os.environ.get("SOFFICE_PATH") or (str(private) if private.is_file() else "soffice")


def office(file, key):
    from archives import safe_name
    prefix = {"DOC":"word/document.xml", "SHEET":"xl/workbook.xml", "SLIDES":"ppt/presentation.xml"}[key]
    with zipfile.ZipFile(file) as z:
        items = z.infolist()
        require(len(items) <= 2000 and sum(i.file_size for i in items) <= MAX_EXPANDED and prefix in z.namelist(),
                "Upload a supported, unencrypted Office document.")
        for item in items:
            name = safe_name(item.filename).lower()
            require(not any(x in name for x in ("vbaproject", "/embeddings/", "/externallinks/", "activex", "connections.xml")),
                    "Embedded programs and external data sources are unsupported.")
            if name.endswith(".rels"):
                require(item.file_size < 1024**2, "Office relationship list is too large.")
                for link in ElementTree.fromstring(z.read(item)):
                    require(link.get("TargetMode", "").lower() != "external", "Remove external links before conversion.")
    profile_dir = Path.cwd() / "office-profile"
    user_dir = profile_dir / "user"
    user_dir.mkdir(parents=True)
    (user_dir/"registrymodifications.xcu").write_text(
        '<oor:items xmlns:oor="http://openoffice.org/2001/registry">'
        '<item oor:path="/org.openoffice.Office.Common/Security/Scripting">'
        '<prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop>'
        '</item></oor:items>', encoding="utf8")
    profile = profile_dir.as_uri()
    tool(office_binary(), ["-env:UserInstallation="+profile,"--headless",
         "--norestore","--convert-to","pdf","--outdir",".",file], "LibreOffice could not convert the document.")
    pdf = Path(file).with_suffix(".pdf")
    require(pdf.is_file(), "LibreOffice did not produce a PDF.")
    pdf.rename("result.pdf")
    return ["result.pdf"]


def process(key, files, options, _ffmpeg):
    paths = [f["file"] for f in files]
    if key in {"DOC","SHEET","SLIDES"}:
        return office(paths[0], key)
    import pymupdf as pdf
    if key == "FROM_IMAGES":
        from photos import open_image, white
        doc = pdf.open()
        for file in paths:
            im = white(open_image(file))
            buf = io.BytesIO()
            im.save(buf, format="JPEG", quality=90)
            page = doc.new_page(width=im.width * .75, height=im.height * .75)
            page.insert_image(page.rect, stream=buf.getvalue())
        doc.save("result.pdf",deflate=True)
        return ["result.pdf"]

    def opened(file):
        doc = pdf.open(file)
        require(doc.is_pdf and 0 < len(doc) <= 250, "Use a PDF with 1 to 250 pages.")
        if doc.needs_pass:
            require(key == "UNLOCK" and options.get("password") and doc.authenticate(options["password"]),
                    "The PDF is locked or its password was incorrect.")
        return doc

    doc = opened(paths[0])
    if key == "MERGE":
        for p in paths[1:]:
            with opened(p) as other:
                require(len(doc)+len(other)<=250, "The merged PDF exceeds 250 pages.")
                doc.insert_pdf(other)
    elif key == "SPLIT":
        doc.select([i-1 for i in numbers(options["pages"],len(doc))])
    elif key == "IMAGES":
        outs = []
        total = 0
        for i,page in enumerate(doc):
            require(0 < page.rect.width * page.rect.height <= MAX_PAGE_PIXELS, "Page dimensions exceed the rendering limit.")
            out = f"result-page-{i+1:03}.png"
            page.get_pixmap().save(out)
            total += Path(out).stat().st_size
            require(total <= MAX_EXPANDED, "Rendered pages exceed the output limit.")
            outs.append(out)
        return output_files(outs)
    elif key in {"WORD","TEXT","OCR","COMPARE"}:
        def pages(source):
            total = 0
            for page in source:
                if key == "OCR":
                    require(page.rect.width*page.rect.height*(150/72)**2 <= MAX_PAGE_PIXELS, "OCR page dimensions exceed the limit.")
                    try:
                        trained = Path(sys.prefix) / "share" / "tessdata"
                        data = os.environ.get("TESSDATA_PREFIX") or (str(trained) if trained.is_dir() else None)
                        tp = page.get_textpage_ocr(language="eng",dpi=150,full=True,tessdata=data)
                    except RuntimeError as exc:
                        raise InputError("English OCR needs a local Tesseract installation and its tessdata directory.") from exc
                    text = page.get_text(textpage=tp)
                else:
                    text = page.get_text(sort=True)
                total += len(text)
                require(total <= 2_000_000, "Extracted text exceeds the job limit.")
                yield text
        if key == "WORD":
            from docx import Document
            word = Document()
            for i,text in enumerate(pages(doc)):
                if i: word.add_page_break()
                word.add_paragraph(text.replace("\x00",""))
            word.save("result.docx")
            return ["result.docx"]
        text = "\n".join(pages(doc))
        if key == "COMPARE":
            with opened(paths[1]) as other:
                diff = difflib.unified_diff(text.splitlines(), "\n".join(pages(other)).splitlines(),
                                            fromfile="First PDF",tofile="Second PDF",lineterm="")
                text = "\n".join(diff) or "The extracted text is identical."
        Path("result.txt").write_text(text.strip() or "No extractable text on these pages.",encoding="utf8")
        return ["result.txt"]
    elif key in {"NUMBERS","WATERMARK"}:
        for i,page in enumerate(doc):
            rect = page.rect
            value = str(i+1) if key=="NUMBERS" else options["text"].strip()
            require(value and len(value)<=100, "Use up to 100 watermark characters.")
            pos = "bottom" if key=="NUMBERS" else options["position"]
            height = {"top":8,"center":rect.height/2-12,"bottom":rect.height-30}[pos]
            area = pdf.Rect(4,height,rect.width-4,min(rect.height,height+28))
            placed = page.insert_textbox(area,value,fontsize=12,color=(.35,.35,.35),align=1,overlay=True)
            require(placed>=0, "The text does not fit this page. Use a shorter watermark.")
    elif key == "PROTECT":
        pw = options["password"]
        require(0 < len(pw.encode()) <= 40, "Use a password of up to 40 UTF-8 bytes.")
        doc.save("result.pdf",encryption=pdf.PDF_ENCRYPT_AES_256,owner_pw=pw,user_pw=pw)
        return ["result.pdf"]
    elif key == "COMPRESS":
        level = options["level"]
        doc.save("result.pdf",garbage={"light":1,"balanced":3,"strong":4}[level],deflate=True,
                 deflate_images=True,deflate_fonts=True,use_objstms=0 if level=="light" else 1)
        if Path("result.pdf").stat().st_size > Path(paths[0]).stat().st_size:
            shutil.copyfile(paths[0],"result.pdf")
        return ["result.pdf"]
    else:
        require(key=="UNLOCK", "Unknown PDF operation.")
    doc.save("result.pdf",garbage=3,deflate=True,encryption=pdf.PDF_ENCRYPT_NONE)
    return ["result.pdf"]
