import gzip
import os
import re
import shutil
import stat
import tarfile
import tempfile
import zipfile
from contextlib import contextmanager, nullcontext
from pathlib import Path

from common import MAX_EXPANDED, MAX_OUTPUT, MIB, InputError, numbers, require


def archive_lib():
    if os.name == "nt" and "LIBARCHIVE" not in os.environ:
        system_dll = Path(os.environ["SystemRoot"]) / "System32" / "archiveint.dll"
        if system_dll.is_file():
            os.environ["LIBARCHIVE"] = str(system_dll)
    try:
        import libarchive
        return libarchive
    except (OSError, ImportError, AttributeError, TypeError) as exc:
        raise InputError("Install libarchive and its Python binding to process 7Z or RAR.") from exc


def safe_name(value):
    name = str(value).replace("\\", "/").rstrip("/")
    parts = name.split("/")
    require(0 < len(name) <= 240 and len(parts)<=20 and all(
        p and p not in {".",".."} and not p.endswith((".", " ")) and
        not re.search(r'[\x00-\x1f<>:"|?*]',p) and
        not re.fullmatch(r"(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?",p,re.I)
        for p in parts), "Unsafe member name in archive.")
    return name


def chunks(stream):
    while data := stream.read(64*1024):
        yield data


def create(key, files, options):
    names = [safe_name(f["name"]) for f in files]
    require(len(set(n.casefold() for n in names))==len(names), "Duplicate filenames. Rename duplicates and retry.")
    if key in {"ZIP","PASSWORD"}:
        if key == "PASSWORD":
            import pyzipper
            out = pyzipper.AESZipFile("result.zip","w",compression=pyzipper.ZIP_DEFLATED,encryption=pyzipper.WZ_AES)
            out.setpassword(options["password"].encode())
        else:
            out = zipfile.ZipFile("result.zip","w",zipfile.ZIP_DEFLATED)
        with out:
            for f,n in zip(files,names):
                out.write(f["file"],n)
        return ["result.zip"]
    if key == "TAR":
        with tarfile.open("result.tar","w") as out:
            for f,n in zip(files,names):
                out.add(f["file"],arcname=n,recursive=False)
        return ["result.tar"]
    if key == "7Z":
        with archive_lib().file_writer("result.7z","7zip") as out:
            for f,n in zip(files,names):
                out.add_files(f["file"], pathname=n, recursive=False)
        return ["result.7z"]
    require(key == "GZIP", "Unsupported archive format.")
    with gzip.open("result.gz","wb") as out, open(files[0]["file"],"rb") as source:
        shutil.copyfileobj(source,out,64*1024)
    return ["result.gz"]


def members(file, password, kind):
    # Yield a bounded chunk iterator while each reader is still open.
    if kind == "zip":
        if password:
            import pyzipper
            reader = pyzipper.AESZipFile
        else:
            reader = zipfile.ZipFile
        with reader(file) as z:
            if password: z.setpassword(password.encode())
            for item in z.infolist():
                mode = stat.S_IFMT(item.external_attr >> 16)
                require(mode in (0,stat.S_IFREG,stat.S_IFDIR), "Links and special entries are unsupported.")
                yield item.filename, item.is_dir(), item.file_size, lambda i=item: z.open(i)
    elif kind in {"tar","tgz"}:
        with tarfile.open(file,"r|*") as z:
            for item in z:
                require(item.isfile() or item.isdir(), "Only regular files and folders are supported.")
                yield item.name, item.isdir(), item.size, lambda i=item: z.extractfile(i)
    elif kind == "gz":
        yield "uncompressed",False,0,lambda: gzip.open(file,"rb")
    else:
        with archive_lib().file_reader(file,passphrase=password or None) as z:
            for e in z:
                require((e.isfile or e.isdir) and not e.linkpath, "Archive links and special entries are unsupported.")
                yield e.pathname,e.isdir,e.size or 0,lambda: nullcontext(e.get_blocks())


def detect(file):
    with open(file,"rb") as src:
        magic = src.read(8)
    if magic.startswith(b"PK"): return "zip"
    if magic.startswith(b"7z\xbc\xaf\x27\x1c"): return "7z"
    if magic.startswith(b"Rar!\x1a\x07"): return "rar"
    if magic.startswith(b"\x1f\x8b"): return "tgz" if tarfile.is_tarfile(file) else "gz"
    require(tarfile.is_tarfile(file), "Invalid or unsupported archive.")
    return "tar"


def inspect(file, options, action):
    seen = set()
    listing = []
    extracted = []
    declared = actual = 0
    chosen = set(numbers(options["members"],500)) if action=="SELECT" else None
    for idx,(raw,is_dir,size,reader) in enumerate(members(file,options.get("password"),detect(file)),1):
        require(idx <= 500, "Archives are limited to 500 members.")
        name = safe_name(raw)
        require(name.casefold() not in seen, "Duplicate archive member name.")
        seen.add(name.casefold())
        declared += size
        require(0<=size and declared<=MAX_EXPANDED, "Archive expansion exceeds 64 MiB.")
        listing.append(f"{idx}. {name}{'/' if is_dir else ''} ({size} bytes)")
        if action=="LIST" or (chosen is not None and idx not in chosen): continue
        if is_dir:
            if action!="TEST":
                directory = tempfile.mkdtemp(dir=".",prefix="directory-")
                extracted.append({"file":directory,"name":name,"directory":True})
            continue
        target = Path(f"member-{idx}")
        sink = nullcontext(None) if action=="TEST" else target.open("xb")
        with sink as out, reader() as source:
            for block in (chunks(source) if hasattr(source,"read") else source):
                actual += len(block)
                require(actual<=MAX_EXPANDED, "Archive expansion exceeds 64 MiB.")
                if out: out.write(block)
        extracted.append({"file":str(target),"name":name})
    require(chosen is None or chosen.issubset(range(1,len(listing)+1)), "Selected member is outside the archive.")
    return listing,extracted


def process(key, files, options, _ffmpeg):
    file = files[0]["file"]
    if key in {"ZIP","7Z","TAR","GZIP","PASSWORD"}: return create(key,files,options)
    if key=="SPLIT":
        size = int(options["part"])
        require(size in (1,5,10), "Invalid part size.")
        kind = detect(file)
        inspect(file,options,"TEST")
        outputs = []
        with open(file,"rb") as src:
            while data := src.read(size*MIB):
                name = f"result.{kind}.{len(outputs)+1:03}"
                Path(name).write_bytes(data)
                outputs.append(name)
        return outputs
    if key=="JOIN":
        ordered = sorted(files,key=lambda f:f["name"])
        stem = ordered[0]["name"].rsplit(".",1)[0]
        require(all(f["name"]==f"{stem}.{i:03}" for i,f in enumerate(ordered,1)),
                "Upload a complete set of parts with the same name, beginning at .001.")
        require(sum(Path(f["file"]).stat().st_size for f in ordered)<=MAX_OUTPUT, "Merged archive exceeds 32 MiB.")
        with open("joined","xb") as out:
            for f in ordered:
                with open(f["file"],"rb") as src: shutil.copyfileobj(src,out)
        inspect("joined",options,"TEST")
        name = "result."+detect("joined")
        Path("joined").rename(name)
        return [name]
    listing,extracted = inspect(file,options,key)
    if key in {"TEST","LIST"}:
        text = "Archive passed integrity testing." if key=="TEST" else "\n".join(listing) or "Empty archive."
        Path("result.txt").write_text(text,encoding="utf8")
        return ["result.txt"]
    require(extracted, "No regular files selected.")
    if key=="FOLDER": return create(options["format"].upper(),extracted,{})
    if len(extracted)==1 and not extracted[0].get("directory") and "/" not in extracted[0]["name"]:
        suffix = Path(extracted[0]["name"]).suffix.lower()
        name = "result"+(suffix if re.fullmatch(r"\.[a-z0-9]{1,8}",suffix) else ".bin")
        Path(extracted[0]["file"]).replace(name)
        return [name]
    return create("ZIP",extracted,{})
