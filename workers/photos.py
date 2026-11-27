import json
import re
import warnings
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageOps, ExifTags
from common import MIB, MAX_PIXELS, output_files, require

Image.MAX_IMAGE_PIXELS = MAX_PIXELS
warnings.simplefilter("error", Image.DecompressionBombWarning)


def open_image(file):
    if Path(file).suffix in {".heic", ".heif"}:
        from pillow_heif import register_heif_opener
        register_heif_opener()
    with Image.open(file) as src:
        require(src.width * src.height <= MAX_PIXELS, "Image exceeds the configured pixel limit.")
        return ImageOps.exif_transpose(src).copy()


def white(im):
    rgba = im.convert("RGBA")
    rgb = Image.new("RGB", im.size, "white")
    rgb.paste(rgba, mask=rgba.getchannel("A"))
    return rgb


def process(key, files, options, _ffmpeg):
    if key == "ZIP":
        from archives import create
        return create("ZIP", files, {})
    outputs = []
    for i, f in enumerate(files, 1):
        im = open_image(f["file"])
        fmt = options.get("format", "png")
        settings = {}
        if key in {"HEIC_JPG", "PNG_JPG", "WEBP_JPG", "JPG_PNG", "WEBP_PNG"}:
            fmt = key.split("_")[-1].lower()
        elif key == "COMPRESS":
            q = int(options["quality"])
            settings = {"quality": q} if fmt != "png" else {"optimize": True}
            if fmt == "png":
                im = im.convert("RGBA").quantize(colors={60:64,80:128,92:256}[q])
        elif key == "PASSPORT":
            fmt = "jpg"
            photo = ImageOps.fit(white(im), (413, 531), Image.Resampling.LANCZOS)
            im = Image.new("RGB", (1800, 1200), "white")
            for row in range(2):
                for col in range(4):
                    im.paste(photo, (38 + 437 * col, 40 + 568 * row))
            settings["dpi"] = (300, 300)
        elif key == "BACKGROUND":
            # Flood-fill connected corner colours. Enclosed foreground stays opaque.
            require(im.width * im.height <= 4_000_000, "Use a photo below 4 megapixels for background removal.")
            rgb = im.convert("RGB")
            alpha = im.convert("RGBA").getchannel("A")
            for corner in [(0, 0), (0, im.height-1), (im.width-1, 0), (im.width-1, im.height-1)]:
                diff = ImageChops.difference(rgb, Image.new("RGB", im.size, rgb.getpixel(corner)))
                channels = diff.split()
                mask = ImageChops.lighter(ImageChops.lighter(channels[0], channels[1]), channels[2]).point(lambda v: 0 if v <= 28 else 255)
                ImageDraw.floodfill(mask, corner, 128)
                alpha = ImageChops.darker(alpha, mask.point(lambda v: 0 if v == 128 else 255))
            im = rgb.convert("RGBA")
            im.putalpha(alpha)
        elif key == "UPSCALE":
            factor = int(options["factor"])
            require(factor in (2, 3, 4) and im.width * im.height * factor**2 <= MAX_PIXELS,
                    "Enlarged output exceeds the configured pixel limit.")
            im = im.resize((im.width * factor, im.height * factor), Image.Resampling.LANCZOS)
        elif key == "RESIZE":
            match = re.fullmatch(r"(\d{1,4})\s*[x×]\s*(\d{1,4})", options["size"].strip(), re.I)
            require(match and min(map(int, match.groups())) > 0, "Use positive dimensions such as 1200x800.")
            im.thumbnail(tuple(map(int, match.groups())), Image.Resampling.LANCZOS)
        elif key == "DPI":
            dpi = int(options["dpi"])
            require(dpi in (72, 150, 300, 600), "Unsupported DPI.")
            settings["dpi"] = (dpi, dpi)
        elif key == "EXIF":
            data = {ExifTags.TAGS.get(k, str(k)): str(v)[:600] for k, v in im.getexif().items()}
            Path("result.txt").write_text(json.dumps(data, indent=2, ensure_ascii=False) if data else "No EXIF metadata.", encoding="utf8")
            return ["result.txt"]
        require(fmt in {"png", "jpg", "webp"}, "Unsupported image output format.")
        if fmt == "jpg":
            im = white(im)
        out = f"result-{i}.{fmt}"
        im.save(out, **settings)
        outputs.append(out)
        require(sum(Path(p).stat().st_size for p in outputs) <= 64*MIB, "Image outputs exceed the job limit.")
    return output_files(outputs)
