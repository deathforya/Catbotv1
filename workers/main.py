import json
import os
import sys
from pathlib import Path

from common import InputError, MAX_OUTPUT, MEMORY_MB, require


def set_limits():
    if os.name == "nt":
        from windows_limits import apply
        apply()
    elif os.name == "posix":
        import resource
        for kind, bound in [(resource.RLIMIT_AS, MEMORY_MB * 1024**2), (resource.RLIMIT_FSIZE, MAX_OUTPUT),
                            (resource.RLIMIT_CPU, 110), (resource.RLIMIT_NOFILE, 128)]:
            _, hard = resource.getrlimit(kind)
            limit = bound if hard == resource.RLIM_INFINITY else min(bound, hard)
            resource.setrlimit(kind, (limit, limit))


def main():
    set_limits()
    job = json.load(sys.stdin)
    files = job["files"]
    require(0 < len(files) <= (32 if job["key"] == "JOIN" else 12) and all(Path(f["file"]).parent == Path(".") and
            f["file"].startswith("input-") and Path(f["file"]).is_file() for f in files), "Invalid input files.")
    if job["category"] == "PDF":
        from documents import process
    elif job["category"] == "IMAGE":
        from photos import process
    elif job["category"] == "ARCHIVE":
        from archives import process
    elif job["category"] == "AV":
        from audiovisual import process
    else:
        raise InputError("Unknown operation.")
    outputs = process(job["key"], files, job["options"], job.get("ffmpeg"))
    require(all(0 < Path(p).stat().st_size <= MAX_OUTPUT for p in outputs), "Output is empty or exceeds 32 MiB.")
    print(json.dumps({"outputs": outputs}))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        message = "Processing failed. Check the file, password and selected options."
        if isinstance(exc, InputError):
            message = str(exc)
        elif isinstance(exc, ImportError):
            message = "This host is missing a local processing dependency. See the Catbot installation guide."
        print(json.dumps({"error": message, "kind": type(exc).__name__}))
        sys.exit(1)
