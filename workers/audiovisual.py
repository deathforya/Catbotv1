import math
import subprocess
from pathlib import Path

from common import MAX_EXPANDED, InputError, output_files, require, tool

DEMUX = {"mp4":"mov","m4a":"mov","mov":"mov","webm":"matroska","mkv":"matroska",
         "mp3":"mp3","wav":"wav","aac":"aac","flac":"flac","ogg":"ogg"}
VIDEO = ["-c:v","libx264","-preset","veryfast","-pix_fmt","yuv420p","-c:a","aac"]


def source(file):
    fmt = DEMUX[Path(file).suffix[1:]]
    return ["-protocol_whitelist","file","-threads","2","-max_pixels","20000000","-f",fmt,"-i",file]


def process(key, files, options, ffmpeg):
    tool(ffmpeg, ["-version"], "FFmpeg is unavailable.")
    base = ["-nostdin","-hide_banner","-v","error","-y","-filter_threads","1","-filter_complex_threads","1"]
    def run(args):
        tool(ffmpeg,base+args,"FFmpeg could not process the streams. Check the media format, duration and selected tracks.")
    first = files[0]["file"]
    args = source(first)
    out = "result.mp4"
    video_map = ["-map","0:v:0","-map","0:a:0?"]
    audio_map = ["-map","0:a:0","-vn"]
    if key in {"AMERGE","VMERGE"}:
        parts = []
        total = 0
        for i,f in enumerate(files):
            inputs = source(f["file"])
            if key=="VMERGE":
                part = f"segment-{i}.mp4"
                probe = subprocess.run([ffmpeg,*base,*inputs,"-map","0:a:0","-frames:a","1","-f","null","-"],
                                       stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=15)
                if probe.returncode:
                    inputs += ["-f","lavfi","-i","anullsrc=r=48000:cl=stereo"]
                stream = "1:a:0" if probe.returncode else "0:a:0"
                run(inputs+["-map","0:v:0","-map",stream,"-vf",
                    "scale=640:360:force_original_aspect_ratio=decrease,pad=640:360:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=25",
                    "-ar","48000","-ac","2","-shortest",*VIDEO,"-threads","2",part])
            else:
                part = f"segment-{i}.m4a"
                run(inputs+audio_map+["-ar","48000","-ac","2","-c:a","aac",part])
            parts.append(part)
            total += Path(part).stat().st_size
            require(total<=MAX_EXPANDED, "Intermediate streams exceed the job limit.")
        Path("segments.txt").write_text("".join("file '"+p+"'\n" for p in parts),encoding="ascii")
        out = "result.mp4" if key=="VMERGE" else "result.m4a"
        run(["-protocol_whitelist","file","-f","concat","-safe","1","-i","segments.txt","-c","copy",out])
        return [out]
    if key in {"VTRIM","ATRIM"}:
        values = options["trim"].split()
        require(len(values)==2, "Send start and end times in seconds.")
        try: start,end = map(float,values)
        except ValueError: raise InputError("Use numeric times in seconds.")
        require(math.isfinite(end) and 0<=start<end<=86400, "End must follow start and be within 24 hours.")
        args += ["-ss",str(start),"-t",str(end-start)]
    if key in {"EXTRACT","AFORMAT","ACOMPRESS","ATRIM"}:
        fmt = options.get("format","mp3")
        codec = {"mp3":"libmp3lame","wav":"pcm_s16le","aac":"aac","m4a":"aac","flac":"flac","ogg":"libopus"}[fmt]
        args += audio_map+["-c:a",codec]
        if key=="ACOMPRESS": args += ["-b:a",options["bitrate"]+"k"]
        out = "result."+fmt
    elif key=="SUBTITLES":
        args += ["-map","0:s:0","-c:s","srt"]
        out = "result.srt"
    elif key in {"THUMB","FRAMES","GIF"}:
        filters = {"THUMB":"scale=640:-2","FRAMES":"select='isnan(prev_selected_t)+gte(t-prev_selected_t,5)',scale=640:-2","GIF":"fps=10,scale=480:-2"}
        args += ["-map","0:v:0","-an","-vf",filters[key],"-frames:v",{"THUMB":"1","FRAMES":"30","GIF":"150"}[key]]
        if key=="FRAMES": args += ["-fps_mode","vfr"]
        out = {"THUMB":"result.jpg","FRAMES":"result-frame-%03d.jpg","GIF":"result.gif"}[key]
    else:
        fmt = options.get("format","mp4")
        codecs = ["-c:v","libvpx-vp9","-deadline","realtime","-cpu-used","6","-c:a","libopus"] if fmt=="webm" else VIDEO
        height = options.get("resolution","1080")
        require(height in {"480","720","1080"}, "Unsupported resolution.")
        args += video_map+codecs+["-vf",f"scale=-2:trunc(min(ih\\,{height})/2)*2"]
        if key=="VCOMPRESS":
            args += ["-crf",{"light":"23","balanced":"28","strong":"34"}[options["level"]]]
        out = "result."+fmt
    run(args+["-threads","2",out])
    return output_files(sorted(Path(".").glob("result-frame-*.jpg"))) if key=="FRAMES" else [out]
