# Catbot — WhatsApp Utility Hub

Catbot is a button-driven WhatsApp utility bot built on
[Baileys](https://github.com/WhiskeySockets/Baileys). Users open an interactive
menu by sending `Hi`. Tap **Choose** to open the list, then tap an option.
Send `list` to show the current menu again.
Text commands still work internally and remain available for compatibility.

In **Music & Downloads**, a song name opens a list of search results. Tap a
track to download it. A direct YouTube link starts the audio download immediately.
The bot selects the best available audio stream and preserves its encoding
where WhatsApp supports it. **Download Video** lets you choose a maximum
resolution of 360p, 480p, 720p or 1080p. Videos have a 50 MB limit.

There is no AI, no cloud processing API, and no API key requirement. All file
processing runs locally through a Python worker and FFmpeg.

## What changed from the old bot

**Preserved unchanged**
- Music & downloads: YouTube audio/video, Spotify and Apple Music tracks and
  playlists, search, candidate matching, verification, fallbacks, progress
  messages, playlist ZIP packaging, job cleanup.
- Media tools: image/video stickers, sticker-to-image, text-to-speech, quote
  images.
- Group administration: promote, demote, remove, add, mute, unmute, group info,
  invite link get/revoke, admin list — with the original permission checks.
- Bot management: ping, uptime, menu, about, stats, owner add/remove, prefix,
  sessions, reconnect, broadcast — with owner-only checks intact.

**Removed**
- Moderation: antilink, antispam, bad words, warnings, welcome/goodbye, rules,
  reports, group on/off settings.
- Standalone utilities: QR, calculator, polls, reminders, notes, JID lookup.
- Fun: coin flip, dice, rock-paper-scissors, 8-ball, random choice.
- AI assistant (`ask` / `ai` / `gpt`) and every AI-related environment variable.

**Added**
- PDF & document processing, image/photo processing, compression/archives, and
  audio/video processing, all exposed through the interactive hub.

## Interactive hub

```
Hi -> CATBOT — UTILITY HUB
        1. Music & Downloads      5. PDF & Documents
        2. Media Tools            6. Image & Photos
        3. Group Admin            7. Compression & Archives
        4. Bot Management         8. Audio & Video
```

Every submenu offers **Back**, **Main Menu** and **Cancel**. Multi-file jobs
ask for uploads one at a time in the desired order and offer a **Process files**
button when enough files are present. After each job the bot offers **Run
again**, **Back** and **Main Menu**.

State is per chat + sender, expires after 10 minutes, and is aborted on Cancel.
Each user has an independent upload/job lane; jobs are serialized per user and
globally capped at two concurrent workers.

### Menu operations

| Category | Operations |
| --- | --- |
| Music & Downloads | Download media (music, video, link); Search open audio (Wikimedia Commons) |
| Media Tools | Create sticker, sticker to image, text to speech, quote image |
| Group Admin | Promote, demote, remove, add, mute, unmute, group info, invite link, reset link, list admins |
| Bot Management | Ping (includes uptime), Bot info & stats, claim/add owner, remove owner, change prefix, sessions, reconnect, broadcast |
| PDF & Documents | PDF to Word; Office to PDF (Word/Excel/PowerPoint); PDF to images; images to PDF; merge; extract pages; compress; extract text; OCR; page numbers; watermark; protect; unlock; compare |
| Image & Photos | Optimize images (compress or resize); Convert image (HEIC/WebP/PNG/JPG); passport sheet; solid-background removal; interpolation upscaling; DPI; EXIF (use Create ZIP for images) |
| Compression & Archives | Create ZIP (plain or encrypted), 7Z/TAR/GZIP; repack folder archive; split; join parts; Extract archive (all or selected members); test integrity; list contents |
| Audio & Video | Compress/convert/trim/merge video; video to GIF; extract audio; extract frames; change resolution; extract subtitles; thumbnail; compress/convert/trim/merge audio |

## Requirements

- Node.js 20 or newer (22 recommended).
- `ffmpeg` — bundled via `ffmpeg-static`, or set `FFMPEG_PATH`.
- `yt-dlp` — auto-downloaded on first start, or set `YTDLP_PATH`.
- Python 3.10+ with the packages in `workers/requirements.txt`. `npm install`
  runs a `postinstall` script that creates a project-local `.venv` and installs
  those packages automatically. Catbot discovers that `.venv` at runtime;
  otherwise set `UTILITY_PYTHON`.
- Optional local tools: LibreOffice (Word/Excel/PowerPoint to PDF), Tesseract
  with English tessdata (PDF OCR), and libarchive (7Z/RAR reading and 7Z
  creation).

### Python worker setup

`npm install` (and therefore Render's build step) runs
`scripts/setup-python.js`, which creates `.venv`, installs
`workers/requirements.txt` and verifies the imports. You can re-run it at any
time with `npm run setup:python`. If Python or a package is unavailable it logs
a clear warning and the bot still starts; utility jobs then report a missing
dependency instead of pretending to succeed.

Manual equivalent:

```bash
python -m venv .venv
# Windows
.venv\Scripts\pip install -r workers\requirements.txt
# Linux/macOS
.venv/bin/pip install -r workers/requirements.txt
```

Install LibreOffice and Tesseract with your OS package manager if you need
those operations. On Windows, libarchive is used from
`%SystemRoot%\System32\archiveint.dll` when present; otherwise point
`LIBARCHIVE` at a libarchive DLL.

## Quick start

```bash
npm install
cp .env.example .env      # Windows: copy .env.example .env
# set PAIR_TOKEN and, optionally, OWNER_NUMBER
npm start
```

Open `http://localhost:3000`, pair a device, and send `Hi` to the bot. Send
`!admin` from your own number to claim ownership if `OWNER_NUMBER` is unset.

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | Dashboard HTTP port |
| `PAIR_TOKEN` | generated | Token for the pairing page and API |
| `BOT_NAME` | `Catbot` | Display name |
| `BOT_PREFIX` | `!` | Command prefix (changeable in chat) |
| `OWNER_NUMBER` | — | First owner, digits with country code |
| `DATA_DIR` | `./store` | JSON storage and temp files |
| `SESSION_DIR` | `./sessions` | Baileys auth state |
| `YOUTUBE_COOKIES_BASE64` | — | Optional Base64-encoded UTF-8 Netscape `cookies.txt` secret. Takes precedence over `COOKIES_PATH` when set. |
| `YOUTUBE_STARTUP_PROBE` | `0` | Set to `1` to run the optional YouTube download probe at startup when cookies are configured. |
| `COOKIES_PATH` | `store/cookies.txt` | Optional path to a Netscape cookie file. Also accepts a Render Secret File path. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |
| `FFMPEG_PATH` | auto | FFmpeg binary override |
| `YTDLP_PATH` | auto | yt-dlp binary override |
| `UTILITY_PYTHON` | auto | Python interpreter for the local worker |
| `SOFFICE_PATH` | auto | LibreOffice binary for Office conversion |
| `TESSDATA_PREFIX` | auto | Tesseract language data directory |
| `LIBARCHIVE` | auto | libarchive shared library for 7Z/RAR |
| `UTILITY_MEMORY_MB` | 448 on Render / 1536 else | Worker address-space limit |
| `UTILITY_MAX_PIXELS` | 8M on Render / 20M else | Maximum image pixels |
| `UTILITY_MAX_PAGE_PIXELS` | 4M on Render / 12M else | Maximum PDF page pixels |
| `UTILITY_MAX_JOBS` | 1 on Render / 2 else | Concurrent utility workers |
| `CATBOT_LOW_RESOURCE` | Enabled on Render | Use `1` for small self-hosted servers or `0` to use regular defaults. Shares one slot across downloads, media and file processing. |

No `AI_API_KEY`, `GEMINI_API_KEY` or similar variable is read anywhere.

Set `YOUTUBE_COOKIES_BASE64` in the host's secret settings if supplying the
cookie file as a value. An invalid value is reported without falling back to
the file path. For a mounted secret, leave that variable unset and configure
`COOKIES_PATH` with the filename. Base64 is an encoding, so keep the encoded
value out of Git, logs, and chat. Catbot uses YouTube cookies for public media
downloads and keeps search and playlist listing requests unauthenticated.

## Project structure

```
Catbotv1.js          entry point: config, storage, sessions, commands,
                     preserved music engine, media tools, web dashboard
hub/catalog.js       menu categories and operation definitions
hub/menu.js          interactive message serialization, per-user state, routing
hub/jobs.js          upload/download, validation, isolated jobs, worker runner
hub/media.js         WhatsApp media-node detection helper
workers/main.py      sandboxed Python worker entry point
workers/documents.py PDF and Office operations
workers/photos.py    image operations
workers/archives.py  archive create/extract/inspect operations
workers/audiovisual.py FFmpeg media operations
workers/common.py    shared limits and helpers
workers/windows_limits.py Windows job-object memory limits
tests/               Node and Python test suites
Dockerfile           production image with local processing tools
```

## Safety and limits

- Uploads: 32 MiB per file, 64 MiB per job, up to 12 files (32 archive parts).
- Output: 32 MiB per file, 64 MiB per job; archives expanded to at most 64 MiB.
- Content, extension and declared MIME are cross-checked with `file-type`.
- Uploaded filenames are sanitized; files live in isolated temporary dirs.
- Archive members are name-checked before extraction (no ZIP Slip / traversal),
  links are rejected, and expansions are byte-counted.
- Passwords are used in-process, never logged, and password operations are
  restricted to private chats.
- Workers run with timeouts, OS-level memory limits and minimal environments.
- Temporary files are removed on success, failure, cancel and expiry.

## Deployment

### Docker

```bash
docker build -t catbot .
docker run -d --name catbot -p 3000:3000 \
  -e PAIR_TOKEN=change-me \
  -v catbot-data:/app/store \
  -v catbot-sessions:/app/sessions \
  catbot
```

Build with `--build-arg WITH_OFFICE=0` to skip LibreOffice and reduce image
size; Office-to-PDF operations then report the missing tool instead of failing
silently.

### Render Free (Node.js Web Service, no Docker)

1. Build command: `npm install` (the default). The `postinstall` script creates
   `.venv` and installs the Python worker packages. Never disable install
   scripts — use `npm install`, not `npm ci --ignore-scripts`.
2. Start command: `npm start`.
3. Set `PAIR_TOKEN` to a fixed value in the dashboard. Without a persistent
   disk, `store/pair-token.txt` is regenerated after every restart and the
   pairing URL changes.
4. Set `OWNER_NUMBER` to your number so ownership survives a lost `store/`.
5. Add a persistent disk if sessions must survive redeploys, and point both
   `SESSION_DIR` and `DATA_DIR` at it. Render Free has no persistent disk, so
   **re-pairing is required after each restart/redeploy**. The bot logs a clear
   warning when saved sessions have no local auth state.
6. `RENDER` is set by the platform and automatically lowers worker memory,
   image/pixel and concurrency limits to free-tier levels.
7. `/healthz` returns HTTP 200 when the Python worker dependencies import,
   including before WhatsApp pairing. If the imports fail, it returns 503 with
   `status: "degraded"` and reports optional tools as booleans — no tokens,
   paths or other secrets are exposed. The keepalive workflow fails on HTTP
   errors; set the repository variable `RENDER_URL` to your service origin
   (default `https://catbotv1.onrender.com`).
8. LibreOffice, Tesseract and the native libarchive library cannot be installed
   by `npm install`. Office-to-PDF, OCR and 7Z/RAR operations report a missing
   dependency on Render Free.

Keepalive pings do not guarantee permanent availability: the free plan can
still spin down, and a degraded bot is intentionally reported as failing.

## Testing

```bash
npm run check
npm test
npm run setup:python
```

Worker tests need the Python environment with `workers/requirements.txt`
installed:

```bash
# Windows, with the project venv
.venv\Scripts\python.exe -B -m unittest discover -s tests -p workers_test.py -v
# Linux/macOS
.venv/bin/python -B -m unittest discover -s tests -p workers_test.py -v
```

The suites cover menu navigation and message serialization, retained command
permissions and group actions, the music engine, upload validation, worker
timeouts and cleanup, PDF/Office/OCR operations, image operations, archive
security and FFmpeg operations.

## Known limitations

- RAR **extraction** is supported through libarchive; RAR **creation** is not
  offered because no compatible bundled tool is available.
- Background removal handles solid/flat backgrounds by flood fill, not
  subject segmentation. Complex backgrounds are not removed.
- Upscaling is Lanczos interpolation. It enlarges pixels and does not recover
  genuine detail.
- PDF OCR requires Tesseract English data; without it the operation reports the
  missing dependency.
- Office conversion requires LibreOffice; encrypted or macro-bearing Office
  files are rejected.
- Passport sheets use a fixed 413x531 px (35x45 mm at 300 DPI) layout with eight copies.
- Archive tests and extraction are bounded to 500 members and 64 MiB expanded.
- Free-tier hosting may lack LibreOffice/Tesseract or enough memory for large
  jobs; the bot returns a clear error instead of claiming success.

## License

MIT — see [LICENSE](LICENSE).
