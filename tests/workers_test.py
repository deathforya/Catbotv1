"""Run with the worker interpreter and the dependencies in workers/requirements.txt."""
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile
from PIL import Image
import pymupdf

ROOT = Path(__file__).resolve().parents[1]
FFMPEG = str(Path(os.getenv("FFMPEG_PATH") or shutil.which("ffmpeg") or ROOT / "ffmpeg.exe").resolve())


class Workers(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.dir = Path(temp.name)

    def run_job(self, category, key, names, opts=None, fails=False):
        files = [{"file":p,"name":p,"size":(self.dir/p).stat().st_size} for p in names]
        job = dict(category=category,key=key,files=files,options=opts or {},ffmpeg=FFMPEG)
        directory = Path(tempfile.mkdtemp(dir=self.dir))
        for p in set(names): shutil.copy(self.dir/p,directory/p)
        proc = subprocess.run([sys.executable,"-B",ROOT/"workers/main.py"],input=json.dumps(job),text=True,
                              cwd=directory,capture_output=True,timeout=125)
        result = json.loads(proc.stdout)
        if fails:
            self.assertNotEqual(proc.returncode,0)
            return result["error"]
        self.assertEqual(proc.returncode,0,result)
        return [directory/p for p in result["outputs"]]

    def test_pdf(self):
        for i in range(2):
            doc=pymupdf.open()
            doc.new_page().insert_text((30,50),f"Page {i}")
            doc.save(self.dir/f"input-{i}.pdf")
        pdf=lambda k,opts=None,n=1:self.run_job("PDF",k,[f"input-{i}.pdf" for i in range(n)],opts)[0]
        with pymupdf.open(pdf("MERGE",n=2)) as merged:
            self.assertEqual([p.get_text().strip() for p in merged],["Page 0","Page 1"])
        for k,opts in [("SPLIT",{"pages":"1"}),("COMPRESS",{"level":"strong"}),("NUMBERS",{}),
                       ("WATERMARK",{"text":"Draft","position":"center"})]:
            with pymupdf.open(pdf(k,opts)) as doc: self.assertIn("Page 0",doc[0].get_text())
        self.assertTrue(zipfile.is_zipfile(pdf("WORD")))
        self.assertIn("Page 0",pdf("TEXT").read_text())
        self.assertTrue(pdf("IMAGES").read_bytes().startswith(b"\x89PNG"))
        self.assertIn("+Page 1",pdf("COMPARE",n=2).read_text())
        locked=pdf("PROTECT",{"password":"fixture-secret"})
        shutil.copy(locked,self.dir/"input-0.pdf")
        self.run_job("PDF","UNLOCK",["input-0.pdf"],{"password":"wrong"},fails=True)
        with pymupdf.open(pdf("UNLOCK",{"password":"fixture-secret"})) as doc: self.assertFalse(doc.needs_pass)

    def test_ocr(self):
        doc=pymupdf.open()
        doc.new_page().insert_text((48,80),"HELLO CATBOT",fontsize=26)
        doc.save(self.dir/"input-ocr.pdf")
        out=self.run_job("PDF","OCR",["input-ocr.pdf"])[0]
        self.assertIn("CATBOT",out.read_text().upper())

    def test_split_join(self):
        with zipfile.ZipFile(self.dir/"input-packed.zip","w") as z:
            z.writestr("large.bin",bytes(1100000))
        parts=self.run_job("ARCHIVE","SPLIT",["input-packed.zip"],{"part":"1"})
        self.assertEqual(len(parts),2)
        names=[]
        for p in parts:
            name=p.name.replace("result","input-parts")
            shutil.copy(p,self.dir/name)
            names.append(name)
        result=self.run_job("ARCHIVE","JOIN",names,{})[0]
        self.assertEqual(result.read_bytes(),(self.dir/"input-packed.zip").read_bytes())

    def test_heic(self):
        from pillow_heif import register_heif_opener
        register_heif_opener()
        Image.new("RGB",(64,48),"red").save(self.dir/"input-0.heic",format="HEIF")
        with Image.open(self.run_job("IMAGE","HEIC_JPG",["input-0.heic"])[0]) as im:
            self.assertEqual(im.format,"JPEG")

    def test_office(self):
        from docx import Document
        doc=Document()
        doc.add_paragraph("Converted office fixture")
        doc.save(self.dir/"input-0.docx")
        has=bool(shutil.which(os.environ.get("SOFFICE_PATH","soffice")) or (Path(sys.prefix)/"tools/office/program/soffice.exe").is_file())
        result=self.run_job("PDF","DOC",["input-0.docx"],fails=not has)
        if not has:
            self.assertIn("soffice",result)
            self.skipTest("LibreOffice unavailable; missing-tool handling verified")
        with pymupdf.open(result[0]) as pdf: self.assertIn("office fixture",pdf[0].get_text())

    def test_photos(self):
        for i in range(2):
            im=Image.new("RGB",(80,60),"white")
            im.paste("red",(20,20,40,40))
            im.save(self.dir/f"input-{i}.png")
        img=["input-0.png"]
        def photo(k,o=None): return self.run_job("IMAGE",k,img,o)[0]
        with Image.open(photo("PNG_JPG")) as im: self.assertEqual(im.format,"JPEG")
        with Image.open(photo("BACKGROUND")) as im:
            self.assertEqual(im.getpixel((0,0))[3],0)
            self.assertEqual(im.getpixel((30,30))[3],255)
        with Image.open(photo("UPSCALE",{"factor":"2"})) as im: self.assertEqual(im.size,(160,120))
        with Image.open(photo("RESIZE",{"format":"png","size":"40x40"})) as im: self.assertEqual(im.size,(40,30))
        with Image.open(photo("PASSPORT")) as im: self.assertEqual(im.size,(1800,1200))
        with Image.open(photo("DPI",{"dpi":"300"})) as im: self.assertAlmostEqual(im.info["dpi"][0],300,places=0)
        self.assertIn("EXIF",photo("EXIF").read_text())
        img.append("input-1.png")
        with zipfile.ZipFile(photo("COMPRESS",{"quality":"80","format":"webp"})) as z: self.assertEqual(len(z.namelist()),2)
        with pymupdf.open(self.run_job("PDF","FROM_IMAGES",img)[0]) as doc: self.assertEqual(len(doc),2)

    def test_archives(self):
        raw=["input-0.txt","input-1.txt"]
        for name in raw: (self.dir/name).write_text(name)
        def archive(k,n,o=None,**kw): return self.run_job("ARCHIVE",k,n,o,**kw)
        for k in ["ZIP","PASSWORD","TAR","GZIP","7Z"]:
            pw={"password":"fixture-password"} if k=="PASSWORD" else {}
            packed=archive(k,raw[:1] if k=="GZIP" else raw,pw)[0]
            name="input-packed"+packed.suffix
            shutil.copy(packed,self.dir/name)
            self.assertIn("passed",archive("TEST",[name],pw)[0].read_text())
            self.assertIn("1.",archive("LIST",[name],pw)[0].read_text())
            if k=="PASSWORD": archive("EXTRACT",[name],{"password":"wrong"},fails=True)
            got=archive("SELECT",[name],{**pw,"members":"1"})[0]
            self.assertEqual(got.read_text(),raw[0])
        with zipfile.ZipFile(self.dir/"input-unsafe.zip","w") as z: z.writestr("../outside.txt","invalid")
        self.assertIn("Unsafe",archive("EXTRACT",["input-unsafe.zip"],fails=True))
        with zipfile.ZipFile(self.dir/"input-large.zip","w",zipfile.ZIP_DEFLATED) as z:
            with z.open("large","w") as f:
                for _ in range(65): f.write(bytes(1024**2))
        self.assertIn("64 MiB",archive("TEST",["input-large.zip"],fails=True))
        (self.dir/"input-bad.zip").write_bytes(b"PKbroken")
        archive("TEST",["input-bad.zip"],fails=True)
        with zipfile.ZipFile(self.dir/"input-folder.zip","w") as z: z.writestr("folder/item.txt","ok")
        with zipfile.ZipFile(archive("FOLDER",["input-folder.zip"],{"format":"zip"})[0]) as z:
            self.assertEqual(z.read("folder/item.txt"),b"ok")

    def test_av(self):
        p=self.dir/"input-0.mp4"
        subprocess.run([FFMPEG,"-v","error","-f","lavfi","-i","color=c=blue:s=128x96:r=10","-f","lavfi",
                        "-i","sine=frequency=440","-t","1","-c:v","libx264","-c:a","aac",p],check=True)
        for k,o in [("VCOMPRESS",{"level":"balanced"}),("VTRIM",{"trim":"0.1 0.6"}),
                    ("RESOLUTION",{"resolution":"480"}),("THUMB",{}),("GIF",{}),("FRAMES",{}),
                    ("VFORMAT",{"format":"webm"}),("EXTRACT",{})]:
            out=self.run_job("AV",k,[p.name],o)[0]
            self.assertGreater(out.stat().st_size,0)
        shutil.copy(out,self.dir/"input-a.mp3")
        for k,o in [("AFORMAT",{"format":"wav"}),("ACOMPRESS",{"bitrate":"64"}),("ATRIM",{"trim":"0 0.5"})]:
            self.run_job("AV",k,["input-a.mp3"],o)
        self.run_job("AV","AMERGE",["input-a.mp3"]*2)
        self.run_job("AV","VMERGE",[p.name]*2)
        self.run_job("AV","VTRIM",[p.name],{"trim":"2 1"},fails=True)


if __name__=="__main__":
    unittest.main(verbosity=2)
