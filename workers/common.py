import os
import re
import shutil
import subprocess
import zipfile
from pathlib import Path

MIB = 1024 * 1024
MAX_OUTPUT = 32 * MIB
MAX_EXPANDED = 64 * MIB


def bounded_env(name, default, low, high):
    try:
        value = int(os.environ.get(name, default))
    except (TypeError, ValueError):
        value = default
    return max(low, min(high, value))


MEMORY_MB = bounded_env("UTILITY_MEMORY_MB", 1536, 192, 2048)
MAX_PIXELS = bounded_env("UTILITY_MAX_PIXELS", 20_000_000, 1_000_000, 20_000_000)
MAX_PAGE_PIXELS = bounded_env("UTILITY_MAX_PAGE_PIXELS", 12_000_000, 1_000_000, 12_000_000)


class InputError(Exception):
    """Message safe to deliver to the sender."""


def require(condition, message):
    if not condition:
        raise InputError(message)


def numbers(text, maximum):
    result = []
    for token in text.split(","):
        match = re.fullmatch(r"\s*(\d+)(?:\s*-\s*(\d+))?\s*", token)
        require(match, "Use page or member numbers such as 1,3-5.")
        lo = int(match[1])
        hi = int(match[2] or lo)
        require(1 <= lo <= hi <= maximum and len(result) + hi - lo < 500,
                "The selection is outside the available range or too long.")
        result.extend(range(lo, hi + 1))
    return result


def tool(binary, arguments, message):
    require(binary and (Path(binary).is_file() or shutil.which(binary)),
            "The host needs the local tool for this operation: " + (Path(binary).stem if binary else "FFmpeg"))
    result = subprocess.run([binary, *arguments], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL, timeout=110, check=False)
    require(result.returncode == 0, message)


def bundle(paths, name="result.zip"):
    total = 0
    with zipfile.ZipFile(name, "w", zipfile.ZIP_DEFLATED) as archive:
        for file in paths:
            p = Path(file)
            total += p.stat().st_size
            require(total <= MAX_EXPANDED, "Generated files exceed the job limit.")
            archive.write(p, p.name)
    return [name]


def output_files(paths):
    paths = list(paths)
    require(paths, "The operation produced no files.")
    return [str(paths[0])] if len(paths) == 1 else bundle(paths)
