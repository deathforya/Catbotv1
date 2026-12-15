import 'dotenv/config';
import fs from 'fs';
import { tmpdir } from 'node:os';
import path from 'path';
import { pathToFileURL } from 'node:url';
import crypto from 'crypto';
import readline from 'readline';
import { spawn, spawnSync, execFileSync } from 'child_process';
import { pipeline } from 'node:stream/promises';
import makeWASocket, {
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    Browsers,
    downloadMediaMessage
} from '@whiskeysockets/baileys';
import pino from 'pino';
import express from 'express';
import { mediaOf } from './hub/media.js';
import { UtilityMenu, videoHeights } from './hub/menu.js';
import {
    runUtility, receiveFile, discardFiles, pythonExecutable, cleanupOrphanedJobs,
    acquireProcessingSlot, lowResourceMode
} from './hub/jobs.js';
import { EdgeTTS } from '@andresaya/edge-tts';
import ffmpegStatic from 'ffmpeg-static';
import { parse as twParse } from 'twemoji-parser';

// ============================================================
//  Catbot - consolidated single-file WhatsApp assistant
//  WhatsApp Utility Hub, media and music tools.
// ============================================================

// ─── module: config.js ───────────────────────────────────────
const env = process.env;

const BOT_NAME = env.BOT_NAME || 'Catbot';
const VERSION = '2.0.0';

const IS_WINDOWS = process.platform === 'win32';
const IS_LINUX = process.platform === 'linux';
const IS_RENDER = Boolean(env.RENDER);

const DATA_DIR = env.DATA_DIR || './store';
const SESSION_DIR = env.SESSION_DIR || './sessions';
const TMP_DIR = path.join(DATA_DIR, 'tmp');

const PORT = Number(env.PORT || 3000);
const DEFAULT_PREFIX = env.BOT_PREFIX || '!';
const LOG_LEVEL = (env.LOG_LEVEL || 'info').toLowerCase();

const COOKIES_PATH = env.COOKIES_PATH || path.join(DATA_DIR, 'cookies.txt');

const PAIR_TOKEN = resolvePairToken();

function resolvePairToken() {
    if (env.PAIR_TOKEN && env.PAIR_TOKEN.trim()) return env.PAIR_TOKEN.trim();
    const file = path.join(DATA_DIR, 'pair-token.txt');
    try {
        if (fs.existsSync(file)) {
            const saved = fs.readFileSync(file, 'utf8').trim();
            if (saved) return saved;
        }
    } catch { /* ignore */ }
    const token = crypto.randomBytes(24).toString('base64url');
    try {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        fs.writeFileSync(file, token, { mode: 0o600 });
    } catch { /* ignore */ }
    return token;
}

// ─── module: lib/logger.js ───────────────────────────────────────
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };
const threshold = LEVELS[LOG_LEVEL] ?? LEVELS.info;

function stamp() {
    return new Date().toISOString();
}

function emit(level, stream, args) {
    if ((LEVELS[level] ?? 20) < threshold) return;
    stream(`[${stamp()}] [${level.toUpperCase()}]`, ...args);
}

const logger = {
    debug: (...args) => emit('debug', console.log, args),
    info: (...args) => emit('info', console.log, args),
    warn: (...args) => emit('warn', console.warn, args),
    error: (...args) => emit('error', console.error, args)
};

// ─── module: lib/store.js ───────────────────────────────────────
function ensureDir(target) {
    const dir = path.dirname(target);
    if (dir && dir !== '.' && !fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
}

function readJson(file, fallback) {
    try {
        if (fs.existsSync(file)) {
            const raw = fs.readFileSync(file, 'utf8').trim();
            if (raw) return JSON.parse(raw);
        }
    } catch (e) {
        logger.warn(`Could not read ${file}: ${e.message}`);
    }
    return typeof fallback === 'function' ? fallback() : structuredClone(fallback);
}

function writeJson(file, data) {
    try {
        ensureDir(file);
        const tmp = `${file}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
        fs.renameSync(tmp, file);
        return true;
    } catch (e) {
        logger.error(`Could not write ${file}: ${e.message}`);
        return false;
    }
}

// ─── module: lib/utils.js ───────────────────────────────────────
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

const numberFromJid = (jid) => String(jid || '').split('@')[0].split(':')[0];

const sameJid = (a, b) => Boolean(a && b) && (a === b || numberFromJid(a) === numberFromJid(b));

const toJid = (number) => `${String(number).replace(/\D/g, '')}@s.whatsapp.net`;

function formatUptime(totalSeconds) {
    const seconds = Math.max(0, Math.floor(totalSeconds));
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    const parts = [];
    if (days) parts.push(`${days}d`);
    if (hours) parts.push(`${hours}h`);
    if (minutes) parts.push(`${minutes}m`);
    parts.push(`${secs}s`);
    return parts.join(' ');
}

function formatBytes(bytes) {
    const units = ['B', 'KB', 'MB', 'GB'];
    let value = Number(bytes) || 0;
    let index = 0;
    while (value >= 1024 && index < units.length - 1) {
        value /= 1024;
        index += 1;
    }
    return `${value.toFixed(value >= 10 || index === 0 ? 0 : 1)} ${units[index]}`;
}

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, c => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
}

function truncate(text, max = 120) {
    const value = String(text || '').replace(/\s+/g, ' ').trim();
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function getMessageText(message) {
    if (!message) return '';
    return (
        message.conversation ||
        message.extendedTextMessage?.text ||
        message.imageMessage?.caption ||
        message.videoMessage?.caption ||
        message.documentMessage?.caption ||
        message.buttonsResponseMessage?.selectedButtonId ||
        message.listResponseMessage?.singleSelectReply?.selectedRowId ||
        ''
    );
}

function getContextInfo(raw) {
    const message = unwrap(raw?.message) || {};
    return (
        message.listResponseMessage?.contextInfo ||
        message.interactiveResponseMessage?.contextInfo ||
        message.buttonsResponseMessage?.contextInfo ||
        message.extendedTextMessage?.contextInfo ||
        message.imageMessage?.contextInfo ||
        message.videoMessage?.contextInfo ||
        message.audioMessage?.contextInfo ||
        message.stickerMessage?.contextInfo ||
        message.documentMessage?.contextInfo ||
        null
    );
}

function getQuoted(raw) {
    const context = getContextInfo(raw);
    if (!context?.quotedMessage) return null;
    return {
        key: {
            remoteJid: raw.key.remoteJid,
            fromMe: false,
            id: context.stanzaId,
            participant: context.participant
        },
        message: context.quotedMessage
    };
}

function getTargetJid(raw) {
    const context = getContextInfo(raw);
    return context?.participant || context?.mentionedJid?.[0] || null;
}

const sleep = delay;

// ─── module: lib/database.js ───────────────────────────────────────
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const GROUPS_FILE = path.join(DATA_DIR, 'groups.json');
const PREFIX_FILE = path.join(DATA_DIR, 'prefix.json');
const CHATS_FILE = path.join(DATA_DIR, 'chats.json');
const NETWORK_FILE = path.join(DATA_DIR, 'network.json');

const users = readJson(USERS_FILE, { owners: [] });
const groups = readJson(GROUPS_FILE, {});
const prefixData = readJson(PREFIX_FILE, { prefix: DEFAULT_PREFIX });
const chats = readJson(CHATS_FILE, {});
const network = readJson(NETWORK_FILE, { count: 0, list: [] });

let PREFIX = prefixData.prefix || DEFAULT_PREFIX;

function defaultGroupSettings() { return { muted: [] }; }

const saveUsers = () => writeJson(USERS_FILE, users);
const saveGroups = () => writeJson(GROUPS_FILE, groups);
const saveNetwork = () => writeJson(NETWORK_FILE, network);

function setPrefix(prefix) {
    PREFIX = prefix;
    prefixData.prefix = prefix;
    writeJson(PREFIX_FILE, prefixData);
}

const isOwner = (jid) => users.owners.some(owner => sameJid(owner, jid));

function addOwner(jid) {
    if (isOwner(jid)) return false;
    users.owners.push(jid);
    saveUsers();
    return true;
}

function removeOwner(jid) {
    const index = users.owners.findIndex(owner => sameJid(owner, jid));
    if (index === -1) return false;
    users.owners.splice(index, 1);
    saveUsers();
    return true;
}

function getGroupSettings(chat) {
    if (!groups[chat]) {
        groups[chat] = defaultGroupSettings();
    }
    const settings = groups[chat];
    if (!Array.isArray(settings.muted)) settings.muted = [];
    return settings;
}

let chatsDirty = false;
let chatsFlushTimer = null;

function touchChat(jid, isGroup) {
    chats[jid] = { type: isGroup ? 'group' : 'dm', lastSeen: Date.now() };
    chatsDirty = true;
    if (!chatsFlushTimer) {
        chatsFlushTimer = setTimeout(() => {
            chatsFlushTimer = null;
            if (chatsDirty) {
                chatsDirty = false;
                writeJson(CHATS_FILE, chats);
            }
        }, 10_000);
        chatsFlushTimer.unref?.();
    }
}

function knownGroups() {
    return Object.entries(chats)
        .filter(([, info]) => info?.type === 'group')
        .map(([jid]) => jid);
}

function ensureOwnerFromEnv(number) {
    const digits = String(number || '').replace(/\D/g, '');
    if (!digits) return false;
    if (users.owners.length > 0) return false;
    const jid = `${digits}@s.whatsapp.net`;
    addOwner(jid);
    logger.info(`Configured owner from OWNER_NUMBER: +${digits}`);
    return true;
}

// ─── module: core/command-registry.js ───────────────────────────────────────
const commands = new Map();
const aliases = new Map();

const CATEGORY_ORDER = ['General', 'Admin', 'Media', 'Downloader'];

export const registry = {
    register(definition) {
        if (!definition?.name || typeof definition.run !== 'function') {
            throw new Error('Command definition requires a name and a run function');
        }
        const name = definition.name.toLowerCase();
        const command = {
            name,
            aliases: (definition.aliases || []).map(a => a.toLowerCase()),
            category: definition.category || 'General',
            description: definition.description || '',
            usage: definition.usage || name,
            ownerOnly: Boolean(definition.ownerOnly),
            adminOnly: Boolean(definition.adminOnly),
            groupOnly: Boolean(definition.groupOnly),
            botAdminRequired: Boolean(definition.botAdminRequired),
            usesMediaProcessing: Boolean(definition.usesMediaProcessing),
            run: definition.run
        };
        commands.set(name, command);
        for (const alias of command.aliases) {
            if (!commands.has(alias)) aliases.set(alias, name);
        }
        return command;
    },

    resolve(name) {
        const key = String(name || '').toLowerCase();
        if (commands.has(key)) return commands.get(key);
        const target = aliases.get(key);
        return target ? commands.get(target) : null;
    },

    all() {
        return [...commands.values()];
    },

    count() {
        return commands.size;
    },

    byCategory() {
        const map = new Map();
        for (const command of commands.values()) {
            if (!map.has(command.category)) map.set(command.category, []);
            map.get(command.category).push(command);
        }
        for (const list of map.values()) {
            list.sort((a, b) => a.name.localeCompare(b.name));
        }
        return [...map.entries()].sort((a, b) => {
            const ai = CATEGORY_ORDER.indexOf(a[0]);
            const bi = CATEGORY_ORDER.indexOf(b[0]);
            return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
        });
    }
};

// ─── module: services/binaries.js ───────────────────────────────────────
function firstExisting(candidates) {
    for (const candidate of candidates) {
        if (candidate && fs.existsSync(candidate)) return candidate;
    }
    return candidates.find(Boolean) || null;
}

const FFMPEG_PATH = firstExisting([
    process.env.FFMPEG_PATH,
    ffmpegStatic,
    IS_WINDOWS ? './ffmpeg.exe' : './bin/ffmpeg'
]);

const YTDLP_PATH = firstExisting([
    process.env.YTDLP_PATH,
    IS_WINDOWS ? './yt-dlp.exe' : './bin/yt-dlp',
    IS_WINDOWS ? './bin/yt-dlp.exe' : null
]);

const HAS_FFMPEG = (() => {
    try {
        return Boolean(FFMPEG_PATH) && spawnSync(FFMPEG_PATH, ['-version'], { timeout: 10_000 }).status === 0;
    } catch {
        return false;
    }
})();

const HAS_YTDLP = Boolean(YTDLP_PATH && fs.existsSync(YTDLP_PATH));

function ensureYtDlp() {
    if (HAS_YTDLP) {
        logger.info(`yt-dlp ready (${YTDLP_PATH})`);
        return true;
    }
    const target = YTDLP_PATH || (IS_WINDOWS ? './bin/yt-dlp.exe' : './bin/yt-dlp');
    const dir = path.dirname(target);
    try {
        fs.mkdirSync(dir, { recursive: true });
    } catch { /* ignore */ }

    logger.warn('yt-dlp not found — downloading it automatically…');
    try {
        if (IS_WINDOWS) {
            const script = `Invoke-WebRequest -Uri 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' -OutFile '${target}'`;
            execFileSync('powershell', ['-NoProfile', '-Command', script], { timeout: 180_000, stdio: 'ignore' });
        } else {
            execFileSync('curl', ['-L', '--fail', '-o', target, 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp'], { timeout: 180_000, stdio: 'ignore' });
            fs.chmodSync(target, 0o755);
        }
        if (fs.existsSync(target)) {
            logger.info(`yt-dlp downloaded to ${target}`);
            return true;
        }
    } catch (e) {
        logger.warn(`yt-dlp auto-download failed: ${e.message}`);
        logger.warn('Download it manually: https://github.com/yt-dlp/yt-dlp/releases/latest');
    }
    return false;
}

const spawnFfmpeg = ({ args, input = null, timeout = 120_000, maxBytes = 32 * 1024 * 1024 }) => new Promise(resolve => {
    let child;
    try {
        const ffmpegArgs = lowResourceMode ? ['-filter_threads', '1', '-filter_complex_threads', '1', ...args] : args;
        child = spawn(FFMPEG_PATH, ffmpegArgs, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
        resolve({ status: null, stdout: Buffer.alloc(0), stderr: '', timedOut: false, error });
        return;
    }
    let settled = false;
    let timedOut = false;
    let outSize = 0;
    let errSize = 0;
    const stdout = [];
    const stderr = [];
    const finish = (status, error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ status, stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr).toString('utf8'), timedOut, error });
    };
    const abort = () => {
        timedOut = true;
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
        finish(null);
    };
    const timer = setTimeout(abort, timeout);
    child.stdout.on('data', chunk => {
        outSize += chunk.length;
        if (outSize <= maxBytes) stdout.push(chunk);
        else abort();
    });
    child.stderr.on('data', chunk => {
        errSize += chunk.length;
        if (errSize <= 8192) stderr.push(chunk);
    });
    child.once('error', error => finish(null, error));
    child.once('close', code => finish(code));
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? undefined);
});

function ensureRuntimeDirs() {
    for (const dir of [DATA_DIR, path.join(DATA_DIR, 'tmp')]) {
        try {
            fs.mkdirSync(dir, { recursive: true });
        } catch { /* ignore */ }
    }
}

// ─── module: services/music.js ───────────────────────────────────────
// ─────────────────────────────────────────────
//  Music download engine
//  YouTube / Spotify / Apple Music → audio
//  Playlist → ZIP archive
// ─────────────────────────────────────────────

const MUSIC_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const MUSIC_MAX_TRACKS = 250;
const MUSIC_DL_TIMEOUT = 120_000;
const MUSIC_TRACK_TIMEOUT = 60_000;
const MUSIC_SEARCH_TIMEOUT = 15_000;
const MUSIC_UPLOAD_TIMEOUT = 20_000;
const MUSIC_NET_TIMEOUT = 20_000;

const MUSIC_MAX_TRACK_FILE = 64 * 1024 * 1024;
const MUSIC_MAX_FILE = MUSIC_MAX_TRACK_FILE;
const MUSIC_MAX_PLAYLIST_ZIP = lowResourceMode ? 256 * 1024 * 1024 : 1024 * 1024 * 1024;
const mediaJobs = new Set();
const maxMediaJobs = Math.max(1, Number(process.env.MUSIC_MAX_JOBS) || (lowResourceMode ? 1 : 2));

export const withMediaSlot = async (ctx, task) => {
    const key = (ctx.bot?.id || '') + '/' + ctx.sender;
    if (mediaJobs.has(key)) {
        await ctx.reply('⏳ You already have a download running.');
        return;
    }
    if (mediaJobs.size >= maxMediaJobs) {
        await ctx.reply('⏳ Download slots are busy. Try again shortly.');
        return;
    }
    const release = acquireProcessingSlot();
    if (!release) {
        await ctx.reply('⏳ The processing slot is busy. Try again shortly.');
        return;
    }
    mediaJobs.add(key);
    try { return await task(); }
    finally {
        mediaJobs.delete(key);
        release();
    }
};

const MUSIC_AUDIO_MIME = {
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
    '.aac': 'audio/aac',
    '.ogg': 'audio/ogg; codecs=opus',
    '.opus': 'audio/ogg; codecs=opus',
    '.wav': 'audio/wav'
};

const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
const COMMONS_HEADERS = { 'User-Agent': 'Catbot/2.0 (https://github.com/deathforya/Catbotv1)' };
const COMMONS_AUDIO_EXT = new Set(['.mp3','.m4a','.aac','.ogg','.opus','.oga','.wav','.flac']);

async function commonsAudio(params) {
    const query = new URLSearchParams({
        action:'query', format:'json', formatversion:'2', prop:'imageinfo',
        iiprop:'url|mime|size|extmetadata', iiextmetadatafilter:'LicenseShortName', ...params
    });
    const response = await musicFetch(`${COMMONS_API}?${query}`,{ headers:COMMONS_HEADERS });
    const data = await response.json();
    if (data.error) throw new Error('Wikimedia Commons audio is temporarily unavailable.');
    const pages = data.query?.pages ?? [];
    return pages.sort((a,b)=>(a.index ?? 0)-(b.index ?? 0)).flatMap(page=>{
        const file = page.imageinfo?.[0];
        if (!Number.isSafeInteger(page.pageid) || page.pageid <= 0 || !URL.canParse(file?.url) || !page.title?.startsWith('File:')) return [];
        const url = new URL(file.url);
        const ext = path.extname(url.pathname).toLowerCase();
        const license = file.extmetadata?.LicenseShortName?.value || '';
        if (url.origin !== 'https://upload.wikimedia.org' || !url.pathname.startsWith('/wikipedia/commons/') ||
            !COMMONS_AUDIO_EXT.has(ext) || !/^(?:audio\/|application\/ogg$)/i.test(file.mime || '') ||
            !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > MUSIC_MAX_FILE ||
            !/^(?:Public domain|CC0(?: 1\.0)?|CC BY(?:-SA)? \d\.\d)$/i.test(license)) return [];
        url.search = '';
        return [{
            id:page.pageid, title:page.title.slice(5,-ext.length), ext, license, url, size:file.size,
            source:`https://commons.wikimedia.org/?curid=${page.pageid}`
        }];
    });
}

async function downloadCommonsAudio(track,filePath) {
    const response = await musicFetch(track.url, { headers:COMMONS_HEADERS,redirect:'error' });
    const mime = response.headers.get('content-type') || '';
    if (!response.body || !/^(?:audio\/|application\/ogg\b)/i.test(mime)) {
        await response.body?.cancel();
        throw new Error('Wikimedia Commons did not return an audio file.');
    }
    let bytes = 0;
    await pipeline(response.body, async function* (chunks) {
        for await (const chunk of chunks) {
            bytes += chunk.length;
            if (bytes > track.size) throw new Error('The audio exceeds its listed size.');
            yield chunk;
        }
    }, fs.createWriteStream(filePath,{flags:'wx'}));
    if (bytes !== track.size) throw new Error('Wikimedia Commons returned an incomplete audio file.');
}

const detectMusicUrl = (input) => {
    try {
        const url = new URL(input);
        const host = (url.hostname || '').replace(/^www\./, '');
        const pathName = url.pathname || '';
        if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
            const v = url.searchParams.get('v');
            if (v) return { platform: 'youtube', kind: 'track', id: v };
            const shortMatch = pathName.match(/^\/(shorts|embed|live)\/([A-Za-z0-9_-]{6,})/);
            if (shortMatch) return { platform: 'youtube', kind: 'track', id: shortMatch[2] };
            const list = url.searchParams.get('list');
            if (pathName === '/playlist' && list) return { platform: 'youtube', kind: 'playlist', id: list };
            return null;
        }
        if (host === 'youtu.be') {
            const id = pathName.slice(1).split('/')[0];
            return id ? { platform: 'youtube', kind: 'track', id } : null;
        }
        if (host === 'open.spotify.com') {
            const parts = pathName.split('/').filter(Boolean);
            if ((parts[0] === 'track' || parts[0] === 'playlist') && parts[1]) {
                return { platform: 'spotify', kind: parts[0] === 'track' ? 'track' : 'playlist', id: parts[1].split('?')[0] };
            }
            return null;
        }
        if (host === 'music.apple.com') {
            const parts = pathName.split('/').filter(Boolean);
            const searchParams = new URLSearchParams(url.search);
            const trackIdFromQuery = searchParams.get('i');
            if (parts[1] === 'playlist' && parts[3]) {
                return { platform: 'apple', kind: 'playlist', id: parts[3].split('?')[0], region: parts[0] || 'us', slug: parts[2] || '' };
            }
            if ((parts[1] === 'song' || parts[1] === 'album') && parts[3]) {
                const trackId = trackIdFromQuery || parts[3].split('?')[0];
                return { platform: 'apple', kind: 'track', id: trackId, region: parts[0] || 'us', slug: parts[2] || '' };
            }
            return null;
        }
        return null;
    } catch {
        return null;
    }
};

const musicFetch = async (url, opts = {}) => {
    const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(MUSIC_NET_TIMEOUT) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
};

const YTPROG_MARKER = 'YTPROG|';
const YTPROG_TEMPLATE = 'download:' + YTPROG_MARKER +
    '%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s|%(progress._downloaded_bytes_str)s|%(progress._total_bytes_str)s';

const parseYtProgressLine = (line) => {
    const clean = line.replace(/\x1b\[[0-9;]*m/g, '').trim();
    if (!clean.startsWith(YTPROG_MARKER)) return null;
    const parts = clean.slice(YTPROG_MARKER.length).split('|');
    if (parts.length < 5) return null;
    const num = (s) => { const n = parseFloat(String(s).replace('%', '')); return Number.isFinite(n) ? n : null; };
    const str = (s) => { const v = String(s).trim(); return (!v || v === 'NA' || v === 'Unknown') ? null : v; };
    return {
        percent: num(parts[0]), speed: str(parts[1]), eta: str(parts[2]),
        downloaded: str(parts[3]), total: str(parts[4])
    };
};

const makeMusicProgressLogger = (label = '') => {
    let lastLogAt = 0;
    let lastPct = -1;
    return (p) => {
        if (!p) return;
        const now = Date.now();
        const pct = p.percent;
        const bigJump = typeof pct === 'number' && pct - lastPct >= 25;
        if (!bigJump && now - lastLogAt < 3000) return;
        lastLogAt = now;
        if (typeof pct === 'number') lastPct = pct;
        const bits = [];
        if (typeof pct === 'number') bits.push(`${pct.toFixed(1)}%`);
        if (p.speed) bits.push(p.speed);
        if (p.eta) bits.push(`ETA ${p.eta}`);
        if (p.downloaded && p.total) bits.push(`${p.downloaded}/${p.total}`);
        else if (p.downloaded) bits.push(p.downloaded);
        if (!bits.length) return;
        logger.debug(`[music]${label ? ' ' + label : ''} ${bits.join(' • ')}`);
    };
};

function readMusicCookies() {
    const encoded = env.YOUTUBE_COOKIES_BASE64;
    const source = encoded === undefined ? 'file' : 'environment';
    let bytes;
    try {
        if (source === 'environment') {
            const base64 = encoded.replace(/\s/g,'');
            bytes = Buffer.from(base64,'base64');
            if (!base64 || bytes.toString('base64') !== base64) return {source,status:'invalid_base64'};
        } else {
            bytes = fs.readFileSync(COOKIES_PATH);
        }
    } catch (error) {
        return {source,status:error.code === 'ENOENT' ? 'missing' : 'unreadable'};
    }
    let content;
    try { content = new TextDecoder('utf-8',{fatal:true}).decode(bytes).replace(/\r\n?/g,'\n'); }
    catch { return {source,status:'invalid_utf8'}; }
    const [header,...lines] = content.split('\n');
    const rows = lines.map(line=>line.replace(/^#HttpOnly_/,''))
        .filter(line=>line.trim() && !line.startsWith('#'));
    const valid = rows.every(line=>{
        const [domain,subdomains,cookiePath,secure,expires,name,...values] = line.split('\t');
        return /^\.?[a-z\d-]+(?:\.[a-z\d-]+)+$/i.test(domain) &&
            /^(?:TRUE|FALSE)$/.test(subdomains) && cookiePath?.startsWith('/') &&
            /^(?:TRUE|FALSE)$/.test(secure) && /^\d+$/.test(expires) && Boolean(name) &&
            values.length === 1;
    });
    if (!/^# (?:Netscape )?HTTP Cookie File[ \t]*$/.test(header) || !rows.length || !valid) {
        return {source,status:'invalid_format'};
    }
    return {source,status:'readable',content:content.endsWith('\n') ? content : content+'\n'};
}

function youTubeInput(input) {
    if (/^ytsearch\d+:/.test(input)) return true;
    if (!URL.canParse(input)) return false;
    const {protocol,hostname} = new URL(input);
    return ['https:','http:'].includes(protocol) &&
        /^(?:(?:www\.|m\.|music\.)?youtube\.com|youtu\.be)$/.test(hostname);
}

const PUBLIC_YOUTUBE_FILTER = 'availability=public & age_limit<18';

const YOUTUBE_COOLDOWN_MS = 15 * 60_000;
let youTubeCooldownUntil = 0;

const runYtDlp = (args, timeoutMs = MUSIC_DL_TIMEOUT, useCookies = true, onProgress) => new Promise((resolve) => {
    const trackProgress = typeof onProgress === 'function';
    const isYouTube = youTubeInput(args.at(-1));
    const cooldownMs = youTubeCooldownUntil - Date.now();
    if (isYouTube && cooldownMs > 0) {
        resolve({status:null,stdout:'',stderr:'',cooldownMs,cookiesStatus:'disabled',cookiesSource:'none'});
        return;
    }
    const yargs = ['--js-runtimes', `node:${process.execPath}`,
        '--socket-timeout', '8', '--retries', '1', '--fragment-retries', '1',
        '--extractor-retries', isYouTube ? '0' : '1'];
    if (isYouTube) yargs.push('--ignore-config');
    if (HAS_FFMPEG) yargs.push('--ffmpeg-location', path.resolve(FFMPEG_PATH));
    let cookiesStatus = 'disabled';
    let cookiesSource = 'none';
    let cookieDir;
    const cleanupCookies = () => {
        if (!cookieDir) return;
        try { fs.rmSync(cookieDir,{recursive:true,force:true}); }
        catch { logger.warn('[music] could not remove temporary cookie file'); }
    };
    // Flat searches and playlist listings do not fetch media. Keep them public.
    if (isYouTube && useCookies && !args.includes('--flat-playlist')) {
        const cookies = readMusicCookies();
        cookiesStatus = cookies.status;
        cookiesSource = cookies.source;
        if (cookiesStatus === 'readable') {
            try {
                cookieDir = fs.mkdtempSync(path.join(tmpdir(),'catbot-yt-cookies-'));
                const cookieFile = path.join(cookieDir,'cookies.txt');
                fs.writeFileSync(cookieFile,cookies.content,{mode:0o600,flag:'wx'});
                yargs.push('--cookies',cookieFile,'--match-filters',PUBLIC_YOUTUBE_FILTER);
                cookiesStatus = 'passed';
            } catch {
                cleanupCookies();
                cookiesStatus = 'copy_failed';
            }
        }
    }
    if (trackProgress) yargs.push('--progress', '--newline', '--progress-delta', '1', '--progress-template', YTPROG_TEMPLATE);
    yargs.push(...args);

    const started = Date.now();
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;
    let child;

    try {
        child = spawn(YTDLP_PATH, yargs, { windowsHide: true, detached: !IS_WINDOWS, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
        cleanupCookies();
        resolve({ status: null, stdout: '', stderr: String(e.message || e), signal: null, error: e, cookiesStatus, cookiesSource });
        return;
    }

    const killTree = () => {
        try {
            if (IS_WINDOWS) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
                .once('error', () => child.kill('SIGKILL'));
            else if (child.pid) process.kill(-child.pid, 'SIGKILL');
        } catch {
            try { child.kill('SIGKILL'); } catch { /* ignore */ }
        }
    };

    const timer = setTimeout(() => {
        timedOut = true;
        logger.warn(`[music] yt-dlp timeout after ${timeoutMs}ms — killing process`);
        killTree();
        setTimeout(() => {
            if (!settled) finish(null, 'FORCED', null);
        }, 2000).unref?.();
    }, timeoutMs);

    const finish = (status, signal, error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (trackProgress) { flushProgress('out'); flushProgress('err'); }
        cleanupCookies();
        const cooldownMs = isYouTube && youTubeRateLimit.test(stderr) ? YOUTUBE_COOLDOWN_MS : 0;
        if (cooldownMs) youTubeCooldownUntil = Date.now() + cooldownMs;
        logger.debug(`[music] yt-dlp finished: status=${status} in ${Date.now() - started}ms`);
        resolve({ status, stdout, stderr, signal, timedOut, error: error || null, cookiesStatus, cookiesSource, cooldownMs });
    };

    const progBuf = { out: '', err: '' };
    const feedProgress = (key, chunk) => {
        progBuf[key] += chunk;
        if (progBuf[key].length > 64 * 1024) progBuf[key] = progBuf[key].slice(-4096);
        const lines = progBuf[key].split('\n');
        progBuf[key] = lines.pop();
        for (const line of lines) emitProgress(line);
    };
    const flushProgress = (key) => {
        const rest = progBuf[key];
        progBuf[key] = '';
        if (rest) emitProgress(rest);
    };
    const emitProgress = (line) => {
        const p = parseYtProgressLine(line);
        if (!p) return;
        try { onProgress(p); } catch { /* ignore */ }
    };

    if (child.stdout) child.stdout.on('data', (d) => {
        stdout += d;
        if (trackProgress) feedProgress('out', String(d));
        if (stdout.length > 20 * 1024 * 1024) killTree();
    });
    if (child.stderr) child.stderr.on('data', (d) => {
        stderr = (stderr + d).slice(-16384);
        if (trackProgress) feedProgress('err', String(d));
    });
    child.on('error', (e) => finish(null, null, e));
    child.on('close', (code, signal) => finish(code, signal, null));
});

const staleMusicCookies = (result) => result.cookiesStatus === 'passed' &&
    /cookies? (?:are |is )?(?:no longer valid|expired|invalid)|could not (?:load|read).*cookies?|does not look like a Netscape format cookies file/i.test(result.stderr || '');

const youTubeBotVerification = /confirm (?:you(?:'|’)re|you are) not a bot/i;
const youTubeRateLimit = /^(?:ERROR:|WARNING:|yt_dlp\.networking\.exceptions\.HTTPError:).*\b(?:HTTP (?:error )?429|too many requests)\b/im;
const youTubeChallengeFailure = /no supported javascript runtime|challenge solver.*(?:missing|unavailable)|challenge solving failed/i;
const knownYouTubeProbeClients = new Set([
    'tv_samsung', 'tv', 'tv_downgraded', 'tv_simply', 'web', 'web_embedded', 'web_creator',
    'web_music', 'web_safari', 'mweb', 'android', 'android_vr', 'ios', 'ios_producer', 'visionos'
]);

function ytDlpHttpFailure(detail) {
    // Verbose format notices can mention a possible 403 without making a request.
    const lines = detail.split('\n').filter(line=>
        /^(?:ERROR:|WARNING:|yt_dlp\.networking\.exceptions\.HTTPError:)/.test(line) &&
        !/\b(?:may|might|could|can)\s+(?:yield|return|cause|result in|fail with)\s+HTTP/i.test(line));
    const status = /\bHTTP\s+(?:error\s+)?([45]\d\d)\b/i;
    const line = lines.findLast(line=>line.startsWith('ERROR:') && status.test(line)) ||
        lines.findLast(line=>status.test(line));
    return {status:line?.match(status)?.[1], line:line || ''};
}

function youTubeResponseReason(stderr) {
    // yt-dlp can surface YouTube's API error message as an alert. Log only labels.
    const alerts = stderr.split('\n').filter(line=>/^(?:WARNING|ERROR): \[youtube\].*\bYouTube said:/i.test(line));
    for (const alert of alerts.reverse()) {
        if (youTubeBotVerification.test(alert)) return 'bot_verification';
        if (/\b(?:IP address|network)\b.*\b(?:blocked|banned)\b/i.test(alert)) return 'network_blocked';
        if (/\bAPI key\b/i.test(alert)) return 'api_key';
        if (/\b(?:authentication credentials?|invalid credentials?|unauthenticated)\b/i.test(alert)) return 'authentication';
        if (/\b(?:quota exceeded|too many requests|rate limit(?:ed| exceeded)?)\b/i.test(alert)) return 'rate_limited';
        if (/\b(?:permission denied|does not have permission|access denied|forbidden)\b/i.test(alert)) return 'access_denied';
    }
    return alerts.length ? 'unclassified' : 'not_reported';
}

function summarizeYouTubeProbe(result) {
    const trace = `${result.stdout}\n${result.stderr}`;
    const {line} = ytDlpHttpFailure(result.stderr);
    const clients = new Set();
    const requests = /^\[youtube\] [\w-]+: Downloading ([a-z0-9_ ]{1,32}) player API JSON\s*$/gm;
    for (const [,name] of result.stdout.matchAll(requests)) {
        const client = name.trim().replaceAll(' ','_');
        clients.add(knownYouTubeProbeClients.has(client) ? client : 'other');
    }
    let httpPhase = 'unknown';
    if (/\bDownload of [a-f0-9]{8,}(?:-[\w.-]+)? failed/i.test(line)) httpPhase = 'player_script';
    else if (/player API JSON/i.test(line)) httpPhase = 'player_api';
    else if (/Unable to download API page/i.test(line)) httpPhase = 'youtube_api';
    else if (/unable to download video data/i.test(line)) httpPhase = 'media';
    return {
        clients: [...clients], httpPhase, deadline: Boolean(result.timedOut),
        verification: youTubeBotVerification.test(result.stderr),
        invalidPlayerResponses: /All player responses are invalid/i.test(result.stderr),
        nodeDetected: /^\[debug\] JS runtimes:.*\bnode[- ]\d/m.test(result.stderr) || /\[jsc:node\]/.test(trace),
        challengeStarted: /Solving JS challenges/i.test(trace),
        challengeFailed: youTubeChallengeFailure.test(result.stderr),
        gvsPoTokenMissing: /formats require a GVS PO Token which was not provided/i.test(result.stderr),
        responseReason: youTubeResponseReason(result.stderr)
    };
}

export async function checkConfiguredYouTubeSession({ testDownload = true } = {}) {
    if (env.YOUTUBE_COOKIES_BASE64 === undefined && !env.COOKIES_PATH) return;
    const {source,status} = readMusicCookies();
    logger.info(`[music] configured YouTube cookie file: source=${source}; status=${status}`);
    if (status === 'readable' && testDownload) await probeYouTubeSession();
}

async function probeYouTubeSession() {
    const dir = fs.mkdtempSync(path.join(tmpdir(),'catbot-yt-probe-'));
    // NASA's 59-second Artemis I overview keeps the complete audio test small.
    const clip = 'https://www.youtube.com/watch?v=rrf8zhxd2rY';
    try {
        const result = await runYtDlp([
            '--verbose','--no-quiet','--no-simulate','--no-playlist','--max-filesize','3M',
            '--print','before_dl:CATBOT_AUDIO_START:%(format_id)s',
            '-f','bestaudio','-o',path.join(dir,'sample.%(ext)s'),
            clip
        ],25_000);
        const accountCookies = /\[debug\] \[youtube\] Found YouTube account cookies\b/i.test(result.stderr);
        const cookiesRejected = staleMusicCookies(result);
        const sample = result.status === 0 && fs.readdirSync(dir).find(name=>
            name.startsWith('sample.') && !/\.(?:part|ytdl)$/i.test(name));
        const bytes = sample ? fs.statSync(path.join(dir,sample)).size : 0;
        const failure = musicBackendError(result,'Public download test failed.');
        const outcome = bytes > 0 ? 'public_audio_downloaded' : result.status === 0 ? 'no_audio_file' : failure.reason;
        const trace = `${result.stdout}\n${result.stderr}`;
        let stage = 'starting';
        if (bytes > 0 || /\[download\] Destination:/.test(trace)) stage = 'download';
        else if (failure.streamId) stage = 'format_selected';
        else if (/Solving JS challenges|Downloading player [a-f0-9]{8}\b/i.test(trace)) stage = 'player_javascript';
        else if (/Downloading .*player API JSON/i.test(trace)) stage = 'player_api';
        else if (/Downloading webpage/i.test(trace)) stage = 'watch_page';
        const diagnostics = summarizeYouTubeProbe(result);
        logger.info(`[music] YouTube session probe: source=${result.cookiesSource}; file=${result.cookiesStatus}; account_cookies=${accountCookies}; cookies_rejected=${cookiesRejected}; result=${outcome}; stage=${stage}; http=${failure.http || 'none'}; bytes=${bytes}; diagnostics=${JSON.stringify(diagnostics)}`);
        if (failure.http === '403' && result.cookiesStatus === 'passed' && !diagnostics.verification &&
            ['youtube_api', 'player_api'].includes(diagnostics.httpPhase) &&
            ['not_reported', 'unclassified', 'access_denied'].includes(diagnostics.responseReason)) {
            // A metadata-only public control helps distinguish a signed-session failure from a wider rejection.
            const control = await runYtDlp([
                '--verbose', '--no-quiet', '--no-playlist', '--skip-download',
                '--match-filters', PUBLIC_YOUTUBE_FILTER, '--print', 'CATBOT_PUBLIC_CONTROL:%(availability)s', clip
            ],15_000,false);
            const controlFailure = musicBackendError(control,'Public metadata check failed.');
            const publicMetadata = control.status === 0 && /^CATBOT_PUBLIC_CONTROL:public\r?$/m.test(control.stdout);
            const controlOutcome = publicMetadata ? 'public_metadata_read' : control.status === 0 ? 'no_public_metadata' : controlFailure.reason;
            logger.info(`[music] YouTube public metadata control: result=${controlOutcome}; http=${controlFailure.http || 'none'}; diagnostics=${JSON.stringify(summarizeYouTubeProbe(control))}`);
        }
    } finally {
        fs.rmSync(dir,{recursive:true,force:true});
    }
}

function musicBackendError(result, fallback) {
    const detail = result.stderr || result.error?.message || '';
    const terminalError = detail.split('\n').findLast(line=>line.startsWith('ERROR:')) || detail;
    const http = ytDlpHttpFailure(detail).status;
    const botVerification = youTubeBotVerification.test(detail);
    const rateLimited = result.cooldownMs > 0 || youTubeRateLimit.test(detail);
    const runtimeMissing = youTubeChallengeFailure.test(detail);
    const downloaderMissing = result.error?.code === 'ENOENT';
    const restricted = /age.restricted|confirm your age|private video|members.only|login required|sign in|not available in your country|copyright|DRM.protected/i.test(terminalError) || http === '401';
    const unavailable = /video (?:is )?(?:unavailable|removed|not available)|premieres? in|live event will begin/i.test(terminalError) || http === '404';
    const missingFormats = /requested format is not available|no (?:video|audio) formats|no suitable formats|only images are available/i.test(detail);
    const ioFailure = /permission denied|no space left|could not write|unable to open for writing/i.test(detail);
    const timeout = result.timedOut || /timed out/i.test(detail);
    const streamId = result.stdout?.match(/^CATBOT_AUDIO_START:([\w.-]+)\r?$/m)?.[1];
    const providerUnavailable = botVerification || rateLimited || (http === '403' && !streamId) ||
        runtimeMissing || downloaderMissing;
    let message = fallback;
    let reason = 'extractor_error';
    if (botVerification) [reason,message] = ['bot_verification','YouTube is asking this server to verify its sign-in.'];
    else if (rateLimited) {
        reason = 'rate_limited';
        const retryIn = result.cooldownMs > 0 ? ` Try again in about ${Math.ceil(result.cooldownMs / 60_000)} min.` : ' Try again later.';
        message = 'YouTube is limiting downloads from this server.' + retryIn;
    }
    else if (restricted) [reason,message] = ['restricted','YouTube has restricted access to this video.'];
    else if (unavailable) [reason,message] = ['unavailable','This video is unavailable from the server.'];
    else if (http === '403' && !streamId) [reason,message] = ['http_error','The media provider returned HTTP 403.'];
    else if (runtimeMissing) [reason,message] = ['challenge_failed','The server’s YouTube downloader could not read this video.'];
    else if (downloaderMissing) [reason,message] = ['missing_binary','The server’s music downloader is unavailable.'];
    else if (ioFailure) [reason,message] = ['file_error','The server could not save the download.'];
    else if (timeout) [reason,message] = ['timeout','This request timed out. Try again shortly.'];
    else if (http) [reason,message] = ['http_error',`The media provider returned HTTP ${http}.`];
    else if (missingFormats) reason = 'no_formats';
    else if (result.signal) reason = 'process_terminated';

    return Object.assign(new Error(message), {
        reason, providerUnavailable, streamId, http, timedOut: timeout,
        canRetryFormats: !timeout && !result.signal && !restricted && !unavailable &&
            !providerUnavailable && !ioFailure && (missingFormats || streamId || result.status === 1)
    });
}

const searchYouTube = async (query, maxResults = 5) => {
    const args = [`ytsearch${maxResults}:${query}`, '--dump-json', '--flat-playlist'];
    const result = await runYtDlp(args, MUSIC_SEARCH_TIMEOUT);
    if (result.status !== 0) throw musicBackendError(result, 'YouTube search failed.');
    return (result.stdout || '').split('\n').filter(l => l.trim())
        .map(l => { try { return JSON.parse(l); } catch { return null; } })
        .filter(e => e && e.id);
};

// ── multi-stage matching engine ───────────────
const MUSIC_SEARCH_FIRST = 12;
const MUSIC_SEARCH_NEXT = 10;
const MUSIC_PRIMARY_SEARCHES = 4;
const MUSIC_MAX_SEARCHES = 6;
const MUSIC_MAX_POOL = 60;
const MUSIC_STRONG_SCORE = 0.70;
const MUSIC_ACCEPT_SCORE = 0.50;
const MUSIC_LAST_RESORT_SCORE = 0.36;
const MUSIC_PRIMARY_DOWNLOADS = 5;
const MUSIC_MAX_DOWNLOADS = 8;
const MUSIC_MAX_SEARCH_FAILURES = 3;

const clamp01 = (n) => (n < 0 ? 0 : n > 1 ? 1 : n);
const round2 = (n) => Math.round(n * 100) / 100;
const lightWs = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const resolveError = (msg, stats) => { const e = new Error(msg); e.stats = stats; return e; };

const MUSIC_NOISE_PHRASES = [
    /\bofficial\s+(music\s+)?video\b/g,
    /\bofficial\s+audio\b/g,
    /\blyric\s+video\b/g,
    /\bmusic\s+video\b/g,
    /\bm\/v\b/g,
    /\bvisuali[sz]er\b/g,
    /\b(full\s+hd|hd|4k|1080p?|60fps|hq)\b/g,
    /\blyrics?\b/g,
    /\bofficial\b/g
];

const stripMusicNoise = (t) => {
    let out = t;
    for (const re of MUSIC_NOISE_PHRASES) out = out.replace(re, ' ');
    return out.replace(/\b(audio|video)\b/g, (m, _g, off) => (off === 0 ? m : ' '));
};

const MUSIC_VERSION_RE = {
    remaster: /\bremaster(s|ed|ing)?\b/,
    remix: /\bremix(ed|es)?\b/,
    live: /\blive\b|\bin concert\b/,
    acoustic: /\bacoustic\b/,
    instrumental: /\binstrumental\b/,
    radioEdit: /\bradio\s+(edit|version)\b/,
    extended: /\bextended\b|\bclub mix\b/,
    deluxe: /\bdeluxe\b/,
    originalMix: /\b(original (mix|version)|album version|single version)\b/,
    edit: /\b(single edit|radio edit|edit)\b/,
    explicit: /\bexplicit\b/,
    clean: /\bclean\b/,
    spedUp: /\b(sped up|speed up|speeded up)\b/,
    slowed: /\b(slowed|reverb)\b/,
    nightcore: /\bnightcore\b/,
    demo: /\bdemo\b/,
    unplugged: /\bunplugged\b/,
    cover: /\bcover(s|ed|ing)?\b/
};
const MUSIC_SEGMENT_KEYS = ['live', 'acoustic', 'instrumental', 'cover', 'clean'];
const MUSIC_VERSION_PHRASES = {
    live: /\b(live at|live in|live from|live version|live performance|live session|in concert)\b/,
    acoustic: /\bacoustic (version|cover|session|guitar)\b/,
    instrumental: /\binstrumental (version|cover)\b/,
    cover: /\bcover (by|of|version)\b|\bcovered by\b|\bcover\s*$/,
    clean: /\bclean (version|edit)\b/
};
const MUSIC_VERSION_WORDS = {
    remaster: 'remastered', remix: 'remix', live: 'live', acoustic: 'acoustic',
    instrumental: 'instrumental', radioEdit: 'radio edit', extended: 'extended',
    spedUp: 'sped up', slowed: 'slowed', nightcore: 'nightcore', demo: 'demo', unplugged: 'unplugged'
};
const MUSIC_QUERY_VERSION_KEYS = ['remaster', 'remix', 'live', 'acoustic', 'instrumental', 'radioEdit', 'extended', 'spedUp', 'slowed', 'nightcore'];
const MUSIC_MATCH_VERSION_KEYS = MUSIC_QUERY_VERSION_KEYS.concat(['demo', 'unplugged']);

const MUSIC_NOISE_CHUNK_WORDS = new Set([
    'remaster', 'remastered', 'remastering', 'remix', 'remixed', 'remixes', 'live', 'acoustic',
    'instrumental', 'radio', 'edit', 'version', 'extended', 'club', 'mix', 'deluxe', 'edition',
    'original', 'album', 'single', 'explicit', 'clean', 'sped', 'speed', 'speeded', 'up', 'slowed',
    'reverb', 'nightcore', 'demo', 'unplugged', 'feat', 'ft', 'featuring', 'and', 'the', 'official',
    'audio', 'video', 'lyrics', 'lyric', 'hd', '4k', 'topic', 'music', 'visualizer', 'visualiser',
    'bonus', 'track', 'mono', 'stereo', 'from', 'by'
]);

const splitTitleSegments = (raw) => {
    const s = String(raw || '');
    const paren = [];
    const re = /\(([^()]*)\)|\[([^[\]]*)\]/g;
    let m;
    while ((m = re.exec(s))) {
        const inner = String(m[1] != null ? m[1] : (m[2] || '')).trim();
        if (inner) paren.push(inner);
    }
    const dash = s.split(/\s+[-–—]\s+/).map(x => lightWs(x)).filter(Boolean);
    return { paren, dash };
};

const segMentionsKey = (segLower, re) => {
    const m = segLower.match(re);
    if (!m) return false;
    const idx = segLower.indexOf(m[0]);
    const end = idx + m[0].length;
    const before = segLower.slice(0, idx).trim();
    const after = segLower.slice(end).trim();
    return before === '' || after === '' || /^\d{1,4}$/.test(before) || /^\d{1,4}$/.test(after);
};

const extractVersionFlags = (raw) => {
    const s = String(raw || '');
    const low = s.toLowerCase();
    const seg = splitTitleSegments(s);
    const dash = seg.dash.length > 1 ? seg.dash : [];
    const flags = {};
    for (const key of Object.keys(MUSIC_VERSION_RE)) {
        const re = MUSIC_VERSION_RE[key];
        if (MUSIC_SEGMENT_KEYS.includes(key)) {
            let hit = seg.paren.some(p => re.test(String(p).toLowerCase()));
            if (!hit) hit = dash.some(d => segMentionsKey(String(d).toLowerCase(), re));
            if (!hit && MUSIC_VERSION_PHRASES[key]) hit = MUSIC_VERSION_PHRASES[key].test(low);
            flags[key] = hit;
        } else {
            flags[key] = re.test(low);
        }
    }
    return flags;
};

const segMentionsAnyVersion = (normChunk) => {
    for (const key of Object.keys(MUSIC_VERSION_RE)) {
        if (segMentionsKey(normChunk, MUSIC_VERSION_RE[key])) return true;
    }
    return false;
};

const isNoiseChunk = (normChunk) => {
    const words = normChunk.split(' ').filter(Boolean);
    if (!words.length) return true;
    if (words.length > 6) return false;
    return words.every(w => MUSIC_NOISE_CHUNK_WORDS.has(w) || /^\d{2,4}$/.test(w));
};

const coreText = (raw, artists) => {
    let s = String(raw || '');
    if (!s.trim()) return '';
    s = s.replace(/\([^()]*\)/g, ' ').replace(/\[[^[\]]*\]/g, ' ');
    const chunks = s.split(/\s+[-–—]\s+/).map(x => lightWs(x)).filter(Boolean);
    if (chunks.length > 1) {
        const kept = chunks.filter((ch, i) => {
            const n = normalizeStr(ch);
            if (!n) return false;
            if (isNoiseChunk(n)) return false;
            if (artists && artists.length && artists.some(a => n === a || (a.length >= 4 && n.includes(a)) || (n.length >= 4 && a.includes(n)))) return false;
            if (i > 0 && segMentionsAnyVersion(n)) return false;
            return true;
        });
        s = (kept.length ? kept : chunks).join(' ');
    }
    return lightWs(normalizeStr(s).replace(/\s*\bfeat\b.*$/, ''));
};

const splitArtists = (s) => {
    const raw = String(s || '').trim();
    if (!raw) return [];
    const parts = raw.split(/\s+(?:feat\.?|ft\.?|featuring|vs\.?|x)\s+|\s*[,;&]\s*/i);
    const out = [];
    for (const p of parts) {
        const n = normalizeStr(p);
        if (n && !out.includes(n)) out.push(n);
        if (out.length >= 4) break;
    }
    if (!out.length) {
        const n = normalizeStr(raw);
        if (n) out.push(n);
    }
    return out;
};

const analyzeTrackMeta = (track) => {
    const rawTitle = String(track?.title || '').trim();
    const rawArtist = String(track?.artist || '').trim();
    const artists = splitArtists(rawArtist);
    const versions = extractVersionFlags(rawTitle);
    const core = coreText(rawTitle, artists) || normalizeStr(rawTitle);
    const versionWords = MUSIC_QUERY_VERSION_KEYS.filter(k => versions[k])
        .map(k => MUSIC_VERSION_WORDS[k]).filter(Boolean);
    return {
        rawTitle,
        rawArtist,
        artists,
        versions,
        core,
        versionWords,
        queryTitle: lightWs(core || normalizeStr(rawTitle) || rawTitle.toLowerCase()),
        duration: typeof track?.duration === 'number' && track.duration > 0 ? Math.round(track.duration) : null
    };
};

const generateYouTubeQueries = (target) => {
    const title = target.queryTitle;
    const artist = target.artists.find(a => a.length >= 3) || '';
    const out = [];
    const push = (q) => {
        q = lightWs(q);
        if (q && !out.some(x => x.toLowerCase() === q.toLowerCase())) out.push(q);
    };
    if (artist && title) {
        push(`${artist} ${title}`);
        push(`${title} ${artist}`);
        push(`${artist} ${title} official audio`);
        push(`${title} ${artist} audio`);
        if (target.versionWords.length) push(`${artist} ${title} ${target.versionWords.join(' ')}`);
        else push(`${title} ${artist} official`);
        push(title);
    } else {
        push(title);
        push(`${title} official audio`);
        push(`${title} audio`);
        push(`${title} music`);
        const rawQ = lightWs(String(target.rawTitle || '').toLowerCase());
        if (rawQ && rawQ !== title) push(rawQ);
        push(title);
    }
    return out.slice(0, MUSIC_MAX_SEARCHES);
};

const musicCandidateRichness = (c) =>
    (c.duration ? 2 : 0) + (c.uploader || c.channel ? 1 : 0) + (c.description ? 1 : 0) +
    (c.view_count ? 1 : 0) + (c.webpage_url ? 1 : 0) + (c.upload_date ? 1 : 0);

const mergeMusicCandidates = (pool, list) => {
    for (const c of list || []) {
        if (!c || !c.id) continue;
        const prev = pool.get(c.id);
        if (!prev) {
            if (pool.size < MUSIC_MAX_POOL) pool.set(c.id, c);
        } else if (musicCandidateRichness(c) > musicCandidateRichness(prev)) {
            pool.set(c.id, c);
        }
    }
};

const MUSIC_NEG_RE = {
    karaoke: /\bkaraoke\b/,
    mashup: /\b(mashup|megamix|dj mix|mixtape|medley|compilation|playlist|full album|album mix|non[- ]?stop|1 hour|one hour|10 hours)\b/,
    reaction: /\b(reactions?|reacts?|reacting)\b/,
    interview: /\b(interview|q&a|press conference|talk show)\b/,
    tutorial: /\b(tutorial|how to|lesson|walkthrough|playthrough|teach)\b/,
    scene: /\b(movie scene|film scene|scene from|official trailer|behind the scenes|soundtrack)\b/,
    nonMusic: /\b(audiobook|podcast|stand-?up comedy|lecture|speech|book summary|guided meditation)\b/,
    boosted: /\b(8d|bass boosted|bassboosted|chipmunk)\b/
};

const scoreYouTubeCandidate = (c, target) => {
    const rawTitle = String(c.title || '');
    const uploaderRaw = String(c.uploader || c.channel || '');
    const cDur = typeof c.duration === 'number' && c.duration > 0 ? c.duration : null;
    let reject = '';

    const cCore = coreText(rawTitle, target.artists);
    let titleScore = 0;
    if (target.core) {
        if (cCore === target.core) titleScore = 1;
        else if (cCore.includes(target.core) && cCore.length <= target.core.length * 1.7) titleScore = 0.95;
        else if (target.core.includes(cCore) && cCore.length >= 3 && cCore.length >= target.core.length * 0.3) {
            titleScore = Math.min(0.9, 0.55 + 0.35 * (cCore.length / target.core.length));
        } else {
            titleScore = clamp01(levSim(target.core, cCore) * 0.5 + tokenSim(target.core, cCore) * 0.5);
            const tTok = target.core.split(' ').filter(Boolean);
            const cTok = new Set(cCore.split(' ').filter(Boolean));
            if (tTok.length >= 2 && tTok.every(t => cTok.has(t)) && titleScore < 0.65) {
                const extra = cTok.size - tTok.length;
                titleScore = Math.max(titleScore, extra <= 4 ? 0.85 : 0.65);
            }
        }
    }
    const parts = { title: round2(titleScore) };

    const cNormTitle = normalizeStr(rawTitle);
    const upNorm = normalizeStr(uploaderRaw);
    const upCore = lightWs(upNorm.replace(/\b(vevo|topic|official|music|records|label|entertainment|llc|gmbh|channel)\b/g, ' '));
    let artistScore = 0;
    let uploaderIsArtist = false;
    if (target.artists.length) {
        let best = 0;
        for (const a of target.artists) {
            let s = 0;
            if (upCore) {
                if (upCore === a || (upCore.length >= 4 && upCore.includes(a)) || (a.length >= 4 && a.includes(upCore))) s = 1;
                else s = Math.max(levSim(a, upCore), tokenSim(a, upCore)) * 0.9;
                if (s >= 0.9) uploaderIsArtist = true;
            }
            if (cNormTitle.includes(a) && a.length >= 4) s = Math.max(s, 0.95);
            else {
                const aTok = a.split(' ').filter(Boolean);
                const cTok = new Set(cNormTitle.split(' ').filter(Boolean));
                if (aTok.length >= 1 && aTok.every(t => cTok.has(t))) s = Math.max(s, a.length >= 4 ? 0.9 : 0.7);
            }
            if (s > best) best = s;
        }
        artistScore = clamp01(best);
    }
    parts.artist = round2(artistScore);

    let durationBonus = 0;
    if (target.duration && cDur) {
        const diff = Math.abs(cDur - target.duration);
        if (diff <= 5) durationBonus = 0.14;
        else if (diff <= 10) durationBonus = 0.11;
        else if (diff <= 20) durationBonus = 0.06;
        else if (diff <= 45) durationBonus = 0;
        else if (diff <= 90) durationBonus = -0.06;
        else durationBonus = -0.15;
    }
    parts.duration = round2(durationBonus);

    const low = rawTitle.toLowerCase();
    const upLow = uploaderRaw.toLowerCase();
    let quality = 0;
    if (/\bofficial\s+audio\b/.test(low)) quality += 0.08;
    if (/\bofficial\s+(music\s+)?video\b/.test(low)) quality += 0.09;
    else if (/\bofficial\b/.test(low)) quality += 0.04;
    if (/\btopic\b/.test(upLow)) quality += 0.07;
    else if (/\bvevo\b/.test(upLow)) quality += 0.05;
    if (/\b(lyrics?|lyric video)\b/.test(low)) quality += 0.04;
    else if (/\b(audio|music)\b/.test(low)) quality += 0.02;
    if (artistScore >= 0.9 && /\b(official|vevo|topic)\b/.test(upLow)) quality += 0.03;
    if (uploaderIsArtist) quality += 0.04;
    quality = Math.min(quality, 0.12);
    parts.quality = round2(quality);

    const srcFlags = target.versions;
    const cFlags = extractVersionFlags(rawTitle);
    let version = 0;
    for (const k of MUSIC_MATCH_VERSION_KEYS) {
        if (srcFlags[k]) {
            if (cFlags[k]) version += 0.07;
            else version -= 0.05;
        }
    }
    if (srcFlags.cover && cFlags.cover) version += 0.08;
    const anySrcVersion = MUSIC_MATCH_VERSION_KEYS.some(k => srcFlags[k]) || srcFlags.cover;
    if (!anySrcVersion && !cFlags.cover) version += 0.02;
    version = Math.max(-0.12, Math.min(0.16, version));
    parts.version = round2(version);

    let penalty = 0;
    if (cFlags.cover && !srcFlags.cover) penalty -= 0.3;
    if (MUSIC_NEG_RE.karaoke.test(low) && !srcFlags.karaoke) penalty -= 0.4;
    if (cFlags.instrumental && !srcFlags.instrumental) penalty -= 0.3;
    if (cFlags.remix && !srcFlags.remix) penalty -= 0.2;
    if (cFlags.live && !srcFlags.live) penalty -= 0.25;
    if (cFlags.acoustic && !srcFlags.acoustic) penalty -= 0.15;
    if (cFlags.spedUp && !srcFlags.spedUp) penalty -= 0.3;
    if (cFlags.slowed && !srcFlags.slowed) penalty -= 0.3;
    if (cFlags.nightcore && !srcFlags.nightcore) penalty -= 0.3;
    if (cFlags.demo && !srcFlags.demo) penalty -= 0.12;
    if (cFlags.extended && !srcFlags.extended) penalty -= 0.08;
    if (cFlags.radioEdit && !srcFlags.radioEdit) penalty -= 0.06;
    if (MUSIC_NEG_RE.mashup.test(low)) penalty -= 0.35;
    if (MUSIC_NEG_RE.reaction.test(low)) penalty -= 0.6;
    if (MUSIC_NEG_RE.interview.test(low)) penalty -= 0.6;
    if (MUSIC_NEG_RE.tutorial.test(low)) penalty -= 0.5;
    if (MUSIC_NEG_RE.scene.test(low)) penalty -= 0.35;
    if (MUSIC_NEG_RE.nonMusic.test(low)) penalty -= 0.6;
    if (MUSIC_NEG_RE.boosted.test(low)) penalty -= 0.25;
    parts.penalty = round2(penalty);

    let score = clamp01(titleScore * 0.55 + artistScore * 0.25 + durationBonus + quality + version + penalty);

    if (target.core && titleScore < 0.25) reject = 'unrelated title';
    else if (target.core && titleScore < 0.5 && artistScore < 0.15) reject = 'title and artist mismatch';
    else if ((MUSIC_NEG_RE.reaction.test(low) || MUSIC_NEG_RE.tutorial.test(low) || MUSIC_NEG_RE.interview.test(low) || MUSIC_NEG_RE.nonMusic.test(low)) && titleScore < 0.75) reject = 'non-music content';
    else if (target.duration && cDur) {
        const diff = Math.abs(cDur - target.duration);
        if (cDur < 25 && target.duration > 70) reject = 'duration too short';
        else if (diff > Math.max(75, target.duration * 0.6) && titleScore < 0.6 && artistScore < 0.6) reject = 'extreme duration mismatch';
    }

    return {
        item: c,
        score: round2(score),
        titleScore: round2(titleScore),
        artistScore: round2(artistScore),
        parts,
        reject,
        accepted: !reject && score >= MUSIC_ACCEPT_SCORE && titleScore >= 0.45
    };
};

const rankYouTubeCandidates = (candidates, target) => {
    const out = [];
    for (const c of candidates || []) {
        if (!c || !c.id) continue;
        out.push(scoreYouTubeCandidate(c, target));
    }
    out.sort((a, b) => (b.score - a.score) || (b.titleScore - a.titleScore));
    return out;
};

const logMusicMatch = (target, query, ranked, poolSize) => {
    const label = `${target.rawArtist ? target.rawArtist + ' - ' : ''}${target.rawTitle}`;
    logger.debug(`[music] match "${label}" query="${query || '(none)'}" candidates=${poolSize} top=${ranked[0]?.score ?? 'n/a'}`);
};

const logMusicMatchFailed = (target, stats, reason) => {
    const label = `${target.rawArtist ? target.rawArtist + ' - ' : ''}${target.rawTitle}`;
    logger.warn(`[music] no match for "${label}" (queries=${stats.queries} candidates=${stats.candidates} downloads=${stats.downloads}): ${reason}`);
};

const probeAudioDuration = async (file) => {
    try {
        const r = await spawnFfmpeg({ args: ['-i', file], timeout: 20_000, maxBytes: 0 });
        const m = String(r.stderr || '').match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
        if (!m) return null;
        return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + Math.round(parseFloat(m[3]));
    } catch {
        return null;
    }
};

const verifyMusicDownload = async (res, targetDuration) => {
    if (!res || !res.filePath) return 'no downloaded file';
    if (!fs.existsSync(res.filePath)) return 'downloaded file missing';
    let size = 0;
    try { size = fs.statSync(res.filePath).size; } catch { return 'cannot read downloaded file'; }
    if (size <= 0) return 'downloaded file is empty';
    if (size > MUSIC_MAX_FILE) return `file exceeds ${fmtSize(MUSIC_MAX_FILE)} track limit`;
    if (targetDuration && targetDuration >= 30) {
        const actual = await probeAudioDuration(res.filePath);
        if (actual && actual >= 5) {
            const diff = Math.abs(actual - targetDuration);
            if (diff > 75 && diff > targetDuration * 0.4) return `duration mismatch (${actual}s vs expected ${targetDuration}s)`;
        }
    }
    return null;
};

const musicCandidateOut = (outPathNoExt, attempt) => {
    const { dir, base } = splitDirFile(outPathNoExt);
    if (attempt <= 1) return outPathNoExt;
    const sub = `${dir}/_cand${attempt}`;
    try { fs.mkdirSync(sub, { recursive: true }); } catch { /* ignore */ }
    return `${sub}/${base}`;
};

const cleanupMusicCandidate = (outPathNoExt, attempt) => {
    const { dir, base } = splitDirFile(outPathNoExt);
    try {
        if (attempt <= 1) {
            if (fs.existsSync(dir)) {
                for (const f of fs.readdirSync(dir)) {
                    if (f.startsWith(base + '.')) fs.unlinkSync(`${dir}/${f}`);
                }
            }
        } else {
            const sub = `${dir}/_cand${attempt}`;
            if (fs.existsSync(sub)) fs.rmSync(sub, { recursive: true, force: true });
        }
    } catch { /* ignore */ }
};

const resolveMusicTrack = async (track, outPathNoExt, opts = {}) => {
    const download = typeof opts.download === 'function' ? opts.download : downloadYouTubeAudio;
    const search = typeof opts.search === 'function' ? opts.search : searchYouTube;
    const target = analyzeTrackMeta(track);
    const stats = {
        queries: 0, searchFailures: 0, candidates: 0, downloads: 0,
        searchFallbacks: 0, downloadFallbacks: 0, progress: null
    };
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : makeMusicProgressLogger(String(track && track.title ? track.title : '').slice(0, 40));
    const queries = generateYouTubeQueries(target);
    if (!target.core || !queries.length) throw resolveError('track has no usable title', stats);

    const pool = new Map();
    const tried = new Set();
    let qi = 0;
    let ranked = [];
    let lastQuery = '';

    const canSearch = () =>
        qi < queries.length && pool.size < MUSIC_MAX_POOL && stats.searchFailures < MUSIC_MAX_SEARCH_FAILURES;

    const runSearch = async (count) => {
        if (!canSearch()) return false;
        const q = queries[qi++];
        lastQuery = q;
        stats.queries++;
        if (stats.queries > 1) stats.searchFallbacks++;
        try {
            const results = await search(q, count);
            mergeMusicCandidates(pool, results || []);
        } catch (e) {
            stats.searchFailures++;
            if (e.providerUnavailable) throw e;
            logger.debug(`[music] search failed for "${q}": ${e.message}`);
        }
        return true;
    };
    const rerank = () => {
        ranked = rankYouTubeCandidates([...pool.values()], target);
        stats.candidates = pool.size;
        return ranked;
    };
    const topScore = () => (ranked.length ? ranked[0].score : 0);
    const acceptedList = () => ranked.filter(r => r.accepted);

    await runSearch(MUSIC_SEARCH_FIRST);
    rerank();
    logMusicMatch(target, lastQuery, ranked, pool.size);
    while (qi < Math.min(MUSIC_PRIMARY_SEARCHES, queries.length) && topScore() < MUSIC_STRONG_SCORE && canSearch()) {
        await runSearch(MUSIC_SEARCH_NEXT);
        rerank();
    }

    let candidates = acceptedList();
    while (!candidates.length && canSearch()) {
        await runSearch(MUSIC_SEARCH_NEXT);
        rerank();
        candidates = acceptedList();
    }

    if (!candidates.length) {
        candidates = ranked.filter(r => !r.reject && r.titleScore >= 0.6 && r.score >= MUSIC_LAST_RESORT_SCORE);
    }

    if (!candidates.length) {
        const reason = !pool.size ? (stats.searchFailures > 0 ? 'YouTube search failed' : 'no YouTube results found')
            : 'no suitable YouTube match found';
        logMusicMatchFailed(target, stats, reason);
        throw resolveError(reason, stats);
    }

    let attempts = 0;
    let trackWideFailure = false;
    const attemptList = async (list) => {
        for (const cand of list) {
            if (attempts >= MUSIC_MAX_DOWNLOADS) return null;
            if (tried.has(cand.item.id)) continue;
            attempts++;
            stats.downloads++;
            tried.add(cand.item.id);
            const out = musicCandidateOut(outPathNoExt, attempts);
            const url = `https://www.youtube.com/watch?v=${cand.item.id}`;
            const progressCb = (p) => {
                const snap = { ...p, attempt: attempts };
                stats.progress = snap;
                try { onProgress(snap); } catch { /* ignore */ }
            };
            try {
                const r = await download(url, out, { onProgress: progressCb });
                const vErr = await verifyMusicDownload(r, target.duration);
                if (vErr) throw new Error(`verification failed: ${vErr}`);
                r.candidate = cand.item;
                r.score = cand.score;
                r.stats = stats;
                return r;
            } catch (e) {
                cleanupMusicCandidate(outPathNoExt, attempts);
                stats.downloadFallbacks++;
                if (e.providerUnavailable) throw e;
                trackWideFailure = /50mb|exceeds/i.test(String(e.message || ''));
                logger.debug(`[music] candidate ${attempts} failed: ${e.message}`);
                if (trackWideFailure) return null;
            }
        }
        return null;
    };

    let result = await attemptList(candidates.slice(0, MUSIC_PRIMARY_DOWNLOADS));

    while (!result && !trackWideFailure && attempts < MUSIC_MAX_DOWNLOADS && canSearch()) {
        await runSearch(MUSIC_SEARCH_NEXT);
        rerank();
        const base = acceptedList().length ? acceptedList() : ranked;
        const fresh = base.filter(r => !tried.has(r.item.id));
        result = await attemptList(fresh);
    }

    if (!result) {
        const reason = attempts ? `download failed for all ${attempts} candidate(s)` : 'no downloadable candidate';
        logMusicMatchFailed(target, stats, reason);
        throw resolveError(reason, stats);
    }
    return result;
};

const downloadYouTubeAudio = async (url, outPathNoExt, opts = {}) => {
    if (!url || typeof url !== 'string' || !url.trim()) {
        throw new Error('YouTube URL is missing');
    }
    url = url.trim();
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : makeMusicProgressLogger();
    const { dir, base: rawBase } = splitDirFile(outPathNoExt);
    const base = rawBase.replace(/%/g, '');
    outPathNoExt = (dir === '.' ? '' : dir + '/') + base;

    const metadataPrefix = 'CATBOT_TRACK:';
    const deadline = Date.now() + MUSIC_TRACK_TIMEOUT;
    const remaining = () => Math.max(1, deadline - Date.now());

    const clearPartial = () => {
        try {
            if (!fs.existsSync(dir)) return;
            for (const f of fs.readdirSync(dir)) {
                if (f.startsWith(base + '.')) { try { fs.unlinkSync(`${dir}/${f}`); } catch { /* ignore */ } }
            }
        } catch { /* ignore */ }
    };
    const download = async ({ useCookies = true, checkFormats = false, unavailableFormat } = {}) => {
        clearPartial();
        const filter = unavailableFormat ? `[format_id!='${unavailableFormat}']` : '';
        return runYtDlp([
            '--no-playlist',
            '--max-filesize', '55m',
            '--abort-on-unavailable-fragments',
            ...(!useCookies ? ['--match-filters', PUBLIC_YOUTUBE_FILTER] : []),
            ...(checkFormats ? ['--check-formats'] : []),
            '-f', `bestaudio${filter}/best[acodec!=none]${filter}`,
            '--print', 'before_dl:CATBOT_AUDIO_START:%(format_id)s',
            '--print', `after_move:${metadataPrefix}%(.{title,uploader,channel,acodec})j`,
            '--no-simulate',
            '-o', outPathNoExt + '.%(ext)s',
            url
        ], remaining(), useCookies, onProgress);
    };

    const failureFor = failed => {
        const error = musicBackendError(failed,'YouTube did not provide downloadable audio for this video.');
        logger.warn(`[music] audio attempt failed: ${error.reason}; exit=${failed.status ?? 'none'}; stage=${error.streamId ? 'download' : 'extract'}; cookies=${failed.cookiesStatus}; source=${failed.cookiesSource}`);
        return error;
    };
    let result = await download();
    if (result.status !== 0) {
        const failure = failureFor(result);
        const anonymousRetry = result.cookiesStatus === 'passed' && !result.timedOut && !result.signal &&
            !failure.streamId && !failure.http && !failure.providerUnavailable &&
            (failure.reason === 'timeout' ||
                (['extractor_error', 'no_formats'].includes(failure.reason) && staleMusicCookies(result)));
        if (remaining() <= 1 || (!anonymousRetry && !failure.canRetryFormats)) throw failure;
        const unavailableFormat = failure.http === '403' ? failure.streamId : undefined;
        result = await download({ useCookies: !anonymousRetry, checkFormats: !anonymousRetry, unavailableFormat });
        if (result.status !== 0) throw failureFor(result);
    }

    const metadataLine = result.stdout.split('\n').find(line => line.startsWith(metadataPrefix));
    let metadata;
    try { if (metadataLine) metadata = JSON.parse(metadataLine.slice(metadataPrefix.length)); } catch { /* Optional metadata. */ }
    const found = fs.readdirSync(dir).find(f => f.startsWith(base + '.') && !/\.(part|ytdl)$/i.test(f));
    if (!found) throw new Error('audio file not found after download');
    let filePath = (dir === '.' ? '' : dir + '/') + found;
    let ext = found.slice(found.lastIndexOf('.')).toLowerCase();
    if (ext === '.webm' || (!MUSIC_AUDIO_MIME[ext] && /^(?:opus|vorbis)$/i.test(metadata?.acodec || ''))) {
        const oggPath = outPathNoExt + '.ogg';
        const r = await spawnFfmpeg({ args: ['-y', '-i', filePath, '-map', '0:a:0', '-c:a', 'copy', oggPath], timeout: remaining(), maxBytes: 0 });
        try { fs.unlinkSync(filePath); } catch { /* ignore */ }
        if (r.status === 0 && fs.existsSync(oggPath)) { filePath = oggPath; ext = '.ogg'; }
        else throw new Error('audio remux failed');
    }
    if (!MUSIC_AUDIO_MIME[ext]) {
        const m4aPath = outPathNoExt + '.m4a';
        const audioCodec = /^(?:aac|mp4a)/i.test(metadata?.acodec || '') ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '256k'];
        const r = await spawnFfmpeg({ args: ['-y', '-i', filePath, '-map', '0:a:0', ...audioCodec, m4aPath], timeout: remaining(), maxBytes: 0 });
        try { fs.unlinkSync(filePath); } catch { /* ignore */ }
        if (r.status === 0 && fs.existsSync(m4aPath)) { filePath = m4aPath; ext = '.m4a'; }
        else throw new Error('audio conversion failed');
    }
    const size = fs.statSync(filePath).size;
    if (size > MUSIC_MAX_FILE) {
        try { fs.unlinkSync(filePath); } catch { /* ignore */ }
        throw new Error(`track exceeds ${fmtSize(MUSIC_MAX_FILE)} limit`);
    }
    return { filePath, ext, size, metadata };
};

const getYouTubeMeta = async (url, kind) => {
    const args = ['--dump-json'];
    args.push(kind === 'playlist' ? '--flat-playlist' : '--no-playlist');
    args.push(url);
    const fallback = 'Could not read YouTube metadata for that link.';
    let result = await runYtDlp(args, 60_000);
    if (result.status !== 0 && staleMusicCookies(result)) {
        const failure = musicBackendError(result, fallback);
        if (!failure.timedOut && !failure.providerUnavailable) result = await runYtDlp(args, 60_000, false);
    }
    if (result.status !== 0) throw musicBackendError(result, fallback);
    const entries = (result.stdout || '').split('\n').filter(l => l.trim())
        .map(l => { try { return JSON.parse(l); } catch { return null; } })
        .filter(e => e && e.id);
    if (!entries.length) throw new Error('no metadata returned');
    if (kind === 'track') {
        const e = entries[0];
        return { title: e.title || 'Unknown', artist: e.uploader || e.channel || '', duration: typeof e.duration === 'number' ? e.duration : null };
    }
    const name = entries[0].playlist_title || entries[0].title || 'YouTube Playlist';
    const tracks = entries.slice(0, MUSIC_MAX_TRACKS).map(e => ({
        title: e.title || 'Unknown',
        artist: e.uploader || e.channel || '',
        duration: typeof e.duration === 'number' ? e.duration : null,
        url: e.webpage_url || `https://www.youtube.com/watch?v=${e.id}`
    }));
    return { name, tracks };
};

const extractAppleServerData = (html) => {
    const marker = 'serialized-server-data">';
    const i = html.indexOf(marker);
    if (i < 0) throw new Error('apple music page data not found');
    const start = i + marker.length;
    const end = html.indexOf('</script>', start);
    if (end < 0) throw new Error('apple music page data truncated');
    return JSON.parse(html.slice(start, end));
};

const getAppleMeta = async (url, det, kind) => {
    const res = await musicFetch(url, { headers: { 'User-Agent': MUSIC_UA } });
    const json = extractAppleServerData(await res.text());
    const data = json?.data?.[0]?.data;
    if (!data?.sections) throw new Error('apple music page structure not found');
    if (kind === 'track') {
        const header = data.sections.find(s => s.itemKind === 'songDetailHeader');
        const inner = header?.items?.[0] || {};
        let title = inner.title || '';
        let artist = inner.artists || '';
        let album = '';
        let duration = null;
        try {
            const r = await musicFetch(`https://itunes.apple.com/lookup?id=${det.id}&entity=song`);
            const j = await r.json();
            const t = j?.results?.[0];
            if (t) {
                if (!title) title = t.trackName || '';
                if (!artist) artist = t.artistName || '';
                album = t.collectionName || '';
                if (typeof t.trackTimeMillis === 'number') duration = Math.round(t.trackTimeMillis / 1000);
            }
        } catch { /* ignore */ }
        return { title, artist, album, duration };
    }
    const header = data.sections.find(s => s.itemKind === 'containerDetailHeaderLockup');
    const hInner = header?.items?.[0] || {};
    const name = hInner.title || 'Apple Music Playlist';
    const trackSection = data.sections.find(s => s.itemKind === 'trackLockup');
    const items = trackSection?.items || [];
    const tracks = items.slice(0, MUSIC_MAX_TRACKS).map((t, i) => ({
        title: t.title || `Track ${i + 1}`,
        artist: t.subtitleLinks?.[0]?.title || t.artistName || '',
        album: '',
        duration: typeof t.duration === 'number' ? Math.round(t.duration / 1000) : null,
        trackNumber: typeof t.trackNumber === 'number' ? t.trackNumber : i + 1
    }));
    return { name, tracks };
};

const extractSpotifyEmbed = (html) => {
    const marker = '__NEXT_DATA__"';
    const i = html.indexOf(marker);
    if (i < 0) throw new Error('spotify embed data not found');
    const start = html.indexOf('>', i) + 1;
    const end = html.indexOf('</script>', start);
    if (end < 0) throw new Error('spotify embed data truncated');
    return JSON.parse(html.slice(start, end));
};

const getSpotifyMeta = async (url, det, kind) => {
    if (kind === 'track') {
        let title = '', artist = '', duration = null;
        try {
            const r = await musicFetch(`https://open.spotify.com/embed/track/${det.id}`, { headers: { 'User-Agent': MUSIC_UA } });
            const json = extractSpotifyEmbed(await r.text());
            const e = json?.props?.pageProps?.state?.data?.entity;
            if (e) {
                title = e.title || '';
                artist = (e.artists || []).map(a => a.name).join(', ');
                if (typeof e.duration === 'number') duration = Math.round(e.duration / 1000);
            }
        } catch { /* ignore */ }
        if (!title) {
            try {
                const r = await musicFetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`);
                const j = await r.json();
                title = j.title || '';
            } catch { /* ignore */ }
        }
        return { title, artist, album: '', duration };
    }
    const r = await musicFetch(`https://open.spotify.com/embed/playlist/${det.id}`, { headers: { 'User-Agent': MUSIC_UA } });
    const json = extractSpotifyEmbed(await r.text());
    const e = json?.props?.pageProps?.state?.data?.entity;
    const name = e?.name || 'Spotify Playlist';
    const list = e?.trackList || [];
    const tracks = list.slice(0, MUSIC_MAX_TRACKS).map((t, i) => ({
        title: t.title || `Track ${i + 1}`,
        artist: t.subtitle || '',
        album: '',
        duration: typeof t.duration === 'number' ? Math.round(t.duration / 1000) : null,
        trackNumber: i + 1
    }));
    return { name, tracks };
};

const normalizeStr = (s) => {
    let t = String(s || '')
        .toLowerCase()
        .replace(/[‘’ʼ´`]/g, "'")
        .replace(/[“”«»]/g, '"')
        .replace(/[‐-―−]/g, ' ')
        .replace(/\u00A0/g, ' ')
        .replace(/(\p{L})'(?=\p{L})/gu, '$1')
        .replace(/\b(feat\.?|ft\.?|featuring)\b/g, ' feat ')
        .replace(/\s+/g, ' ')
        .trim();
    t = stripMusicNoise(t);
    return lightWs(t.replace(/[^\p{L}\p{N}]+/gu, ' '));
};

const levSim = (a, b) => {
    if (!a || !b) return 0;
    if (a === b) return 1;
    const m = a.length, n = b.length;
    if (Math.abs(m - n) > Math.max(m, n) * 0.5) return 0;
    let prev = Array.from({ length: n + 1 }, (_, i) => i);
    for (let i = 1; i <= m; i++) {
        const cur = [i];
        for (let j = 1; j <= n; j++) {
            cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        }
        prev = cur;
    }
    return 1 - prev[n] / Math.max(m, n);
};

const tokenSim = (a, b) => {
    const ta = new Set(a.split(' ').filter(Boolean));
    const tb = new Set(b.split(' ').filter(Boolean));
    if (!ta.size || !tb.size) return 0;
    let inter = 0;
    for (const t of ta) if (tb.has(t)) inter++;
    return inter / (ta.size + tb.size - inter);
};

const splitDirFile = (p) => {
    const i = p.lastIndexOf('/');
    return i < 0 ? { dir: '.', base: p } : { dir: p.slice(0, i), base: p.slice(i + 1) };
};

const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
        t[n] = c >>> 0;
    }
    return t;
})();

const crc32 = (buf) => {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
};

const crc32File = async (file) => {
    let c = 0xFFFFFFFF;
    for await (const chunk of fs.createReadStream(file)) {
        for (let i = 0; i < chunk.length; i++) c = CRC_TABLE[(c ^ chunk[i]) & 0xFF] ^ (c >>> 8);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
};

const createZip = async (files, zipPath, maxBytes = MUSIC_MAX_PLAYLIST_ZIP) => {
    const central = [];
    let offset = 0;
    const now = new Date();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
    const date = (((now.getFullYear() - 1980) & 0x7F) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    async function* parts() {
        for (const f of files) {
            const nameBuf = Buffer.from(f.name, 'utf8');
            const size = (await fs.promises.stat(f.path)).size;
            const crc = await crc32File(f.path);
            const local = Buffer.alloc(30);
            local.writeUInt32LE(0x04034B50, 0);
            local.writeUInt16LE(20, 4);
            local.writeUInt16LE(0, 6);
            local.writeUInt16LE(0, 8);
            local.writeUInt16LE(time, 10);
            local.writeUInt16LE(date, 12);
            local.writeUInt32LE(crc, 14);
            local.writeUInt32LE(size, 18);
            local.writeUInt32LE(size, 22);
            local.writeUInt16LE(nameBuf.length, 26);
            local.writeUInt16LE(0, 28);
            yield local;
            yield nameBuf;
            for await (const chunk of fs.createReadStream(f.path)) yield chunk;
            const cen = Buffer.alloc(46);
            cen.writeUInt32LE(0x02014B50, 0);
            cen.writeUInt16LE(20, 4);
            cen.writeUInt16LE(20, 6);
            cen.writeUInt16LE(0, 8);
            cen.writeUInt16LE(0, 10);
            cen.writeUInt16LE(time, 12);
            cen.writeUInt16LE(date, 14);
            cen.writeUInt32LE(crc, 16);
            cen.writeUInt32LE(size, 20);
            cen.writeUInt32LE(size, 24);
            cen.writeUInt16LE(nameBuf.length, 28);
            cen.writeUInt16LE(0, 30);
            cen.writeUInt16LE(0, 32);
            cen.writeUInt16LE(0, 34);
            cen.writeUInt16LE(0, 36);
            cen.writeUInt32LE(0, 38);
            cen.writeUInt32LE(offset, 42);
            central.push(Buffer.concat([cen, nameBuf]));
            offset += 30 + nameBuf.length + size;
            if (offset > maxBytes) throw new Error('playlist archive is too large');
        }
        const cdBuf = Buffer.concat(central);
        const eocd = Buffer.alloc(22);
        eocd.writeUInt32LE(0x06054B50, 0);
        eocd.writeUInt16LE(0, 4);
        eocd.writeUInt16LE(0, 6);
        eocd.writeUInt16LE(files.length, 8);
        eocd.writeUInt16LE(files.length, 10);
        eocd.writeUInt32LE(cdBuf.length, 12);
        eocd.writeUInt32LE(offset, 16);
        eocd.writeUInt16LE(0, 20);
        yield cdBuf;
        yield eocd;
    }
    try {
        await pipeline(parts(), fs.createWriteStream(zipPath, { flags: 'wx' }));
    } catch (error) {
        try { fs.unlinkSync(zipPath); } catch { /* ignore */ }
        throw error;
    }
    return fs.statSync(zipPath).size;
};

const sanitizeFile = (name) => {
    const clean = (name || '')
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/[. ]+$/, '');
    const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
    let result = (clean || 'music').slice(0, 80);
    if (reserved.test(result.split('.')[0])) result = '_' + result;
    return result;
};

const cleanupMusicJob = (dir) => {
    try { if (dir && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
};

const newMusicJobDir = () => {
    let dir;
    for (let i = 0; i < 5; i++) {
        dir = path.join(DATA_DIR, `music_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);
        try { fs.mkdirSync(path.join(dir, 'tracks'), { recursive: true }); return dir; }
        catch { /* retry */ }
    }
    throw new Error('could not create unique temp directory');
};

const fmtSize = (bytes) => {
    const mb = bytes / 1024 / 1024;
    return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

// ─── module: services/downloader.js ───────────────────────────────────────
const VIDEO_EXT = new Set(['.mp4', '.mkv', '.webm', '.mov', '.m4v']);

async function downloadVideo(url,height) {
    const jobDir = path.join(DATA_DIR, 'tmp', `dl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    fs.mkdirSync(jobDir, { recursive: true });
    const base = path.join(jobDir, 'media');

    const maxHeight = height ? `[height<=${height}]` : '';
    const sort = height ? `res:${height},vcodec:h264,acodec:m4a` : 'vcodec:h264,res:720,acodec:m4a';
    const titlePrefix = 'CATBOT_VIDEO:';
    const args = [
        '--no-playlist',
        '--max-filesize', '50m',
        '-S', sort,
        '-f', `bestvideo${maxHeight}+bestaudio/best${maxHeight}`,
        '--merge-output-format', 'mp4',
        '--print', `after_move:${titlePrefix}%(title)j`,
        '--no-simulate',
        '-o', `${base}.%(ext)s`,
        url
    ];

    logger.debug(`[downloader] fetching ${url}`);
    const result = await runYtDlp(args, 120_000);
    if (result.status !== 0) {
        cleanupDir(jobDir);
        throw musicBackendError(result, height ? 'No downloadable video at this quality. Try another resolution.' : 'The provider did not return a downloadable file.');
    }

    const file = fs.readdirSync(jobDir).find(name => name.startsWith('media.') && !name.endsWith('.part'));
    if (!file) {
        cleanupDir(jobDir);
        throw new Error('No file was returned within the 50 MB limit.');
    }

    const filePath = path.join(jobDir, file);
    const size = fs.statSync(filePath).size;
    if (size > 50 * 1024 * 1024) {
        cleanupDir(jobDir);
        throw new Error('file is larger than the 50 MB limit');
    }

    let title = 'video';
    const titleLine = result.stdout.split('\n').find(line=>line.startsWith(titlePrefix));
    try { if (titleLine) title = JSON.parse(titleLine.slice(titlePrefix.length)) || title; } catch { /* Optional metadata. */ }
    return {
        filePath,
        size,
        title,
        fileName: file,
        isVideo: VIDEO_EXT.has(path.extname(file).toLowerCase()),
        cleanup: () => cleanupDir(jobDir)
    };
}

function cleanupDir(dir) {
    try {
        if (dir && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    } catch { /* ignore */ }
}

// ─── module: services/sticker.js ───────────────────────────────────────
const STICKER_FILTER = 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000';
const ANIMATED_STICKER_LIMIT = 500 * 1024;
const STATIC_STICKER_LIMIT = 100 * 1024;
const VIDEO_STICKER_PRESETS = [
    { seconds: 6, contentSize: 512, fps: 12, quality: 70 },
    { seconds: 6, contentSize: 384, fps: 10, quality: 55 },
    { seconds: 4, contentSize: 320, fps: 8, quality: 45 },
    { seconds: 2, contentSize: 256, fps: 8, quality: 35 },
];

async function imageToSticker(buffer) {
    if (!HAS_FFMPEG) throw new Error('ffmpeg is required for stickers');
    const result = await spawnFfmpeg({
        args: ['-y', '-i', 'pipe:0', '-vf', STICKER_FILTER, '-c:v', 'libwebp', '-quality', '80', '-f', 'webp', 'pipe:1'],
        input: buffer, maxBytes: 20 * 1024 * 1024
    });
    if (result.status !== 0 || !result.stdout?.length) {
        throw new Error('could not convert image to sticker');
    }
    return result.stdout;
}

async function stickerToImage(buffer) {
    if (!HAS_FFMPEG) throw new Error('ffmpeg is required to convert stickers');
    const result = await spawnFfmpeg({
        args: ['-y', '-i', 'pipe:0',
            '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=white',
            '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1'],
        input: buffer, maxBytes: 20 * 1024 * 1024
    });
    if (result.status !== 0 || !result.stdout?.length) {
        throw new Error('could not convert sticker to image');
    }
    return result.stdout;
}

async function videoToSticker(buffer) {
    if (!HAS_FFMPEG) throw new Error('ffmpeg is required for stickers');
    for (const { seconds, contentSize, fps, quality } of VIDEO_STICKER_PRESETS) {
        const filter = `fps=${fps},scale=${contentSize}:${contentSize}:force_original_aspect_ratio=decrease:force_divisible_by=2,` +
            'format=yuva420p,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000';
        const { status, stdout: sticker } = await spawnFfmpeg({
            args: ['-y', '-i', 'pipe:0', '-t', String(seconds), '-vf', filter, '-an',
                '-c:v', 'libwebp_anim', '-quality', String(quality), '-loop', '0', '-f', 'webp', 'pipe:1'],
            input: buffer, maxBytes: 30 * 1024 * 1024
        });
        if (status !== 0 || sticker.length < 21 || sticker.toString('ascii', 0, 4) !== 'RIFF' ||
            sticker.toString('ascii', 8, 12) !== 'WEBP' || sticker.readUInt32LE(4) + 8 !== sticker.length) {
            throw new Error('could not convert video to a valid WebP sticker');
        }
        // libwebp can collapse identical video frames into a static WebP.
        const isAnimated = sticker.toString('ascii', 12, 16) === 'VP8X' && (sticker[20] & 0x02) !== 0;
        const limit = isAnimated ? ANIMATED_STICKER_LIMIT : STATIC_STICKER_LIMIT;
        if (sticker.length <= limit) return { sticker, isAnimated };
    }
    throw new Error('sticker is too large. Try a shorter clip or one with less motion');
}

// ─── module: services/tts.js ───────────────────────────────────────
const isHindi = (text) => /[\u0900-\u097F]/.test(text);

async function makeTTS(text) {
    const voice = isHindi(text) ? 'hi-IN-MadhurNeural' : 'en-US-GuyNeural';
    const tts = new EdgeTTS();
    await tts.synthesize(text, voice);
    const mp3 = await tts.toBuffer();

    if (HAS_FFMPEG) {
        const pipe = await spawnFfmpeg({
            args: ['-y', '-i', 'pipe:0', '-acodec', 'libopus', '-b:a', '24k',
                '-vbr', 'on', '-compression_level', '10', '-f', 'ogg', 'pipe:1'],
            input: mp3, maxBytes: 10 * 1024 * 1024
        });
        if (pipe.status === 0 && pipe.stdout?.length > 0) {
            return { buffer: pipe.stdout, mimetype: 'audio/ogg; codecs=opus', ptt: true };
        }

        try {
            fs.mkdirSync(TMP_DIR, { recursive: true });
            const base = path.join(TMP_DIR, `tts_${Date.now()}`);
            const tmpMp3 = `${base}.mp3`;
            const tmpOgg = `${base}.ogg`;
            fs.writeFileSync(tmpMp3, mp3);
            const file = await spawnFfmpeg({
                args: ['-y', '-i', tmpMp3, '-acodec', 'libopus', '-b:a', '24k',
                    '-vbr', 'on', '-compression_level', '10', '-f', 'ogg', tmpOgg],
                maxBytes: 10 * 1024 * 1024
            });
            if (file.status === 0 && fs.existsSync(tmpOgg)) {
                const ogg = fs.readFileSync(tmpOgg);
                try { fs.unlinkSync(tmpMp3); } catch { /* ignore */ }
                try { fs.unlinkSync(tmpOgg); } catch { /* ignore */ }
                if (ogg.length > 0) {
                    return { buffer: ogg, mimetype: 'audio/ogg; codecs=opus', ptt: true };
                }
            }
            try { fs.unlinkSync(tmpMp3); } catch { /* ignore */ }
            try { fs.unlinkSync(tmpOgg); } catch { /* ignore */ }
        } catch (e) {
            logger.debug(`[tts] conversion fallback failed: ${e.message}`);
        }
    }
    return { buffer: mp3, mimetype: 'audio/mpeg', ptt: false };
}

// ─── module: services/image.js ───────────────────────────────────────
const PIC_SIZE = 640;

const PIC_FONTS = {
    arial: 'Arial',
    impact: 'Impact',
    georgia: 'Georgia',
    times: 'Times New Roman',
    courier: 'Courier New',
    verdana: 'Verdana',
    comic: 'Comic Sans MS',
    tahoma: 'Tahoma',
    trebuchet: 'Trebuchet MS'
};

const PIC_COLORS = {
    black: '#000000',
    red: '#E53935',
    blue: '#1E88E5',
    green: '#2E7D32',
    purple: '#7B1FA2',
    orange: '#E65100',
    pink: '#E91E63',
    gold: '#F9A825',
    cyan: '#00838F',
    brown: '#4E342E',
    gray: '#424242'
};

const emojiCache = new Map();

const loadEmoji = async (url, loadImage) => {
    if (emojiCache.has(url)) return emojiCache.get(url);
    try {
        const cdnUrl = url.replace(/https:\/\/[^/]+\/v\/[^/]+\/72x72\//,
            'https://cdn.jsdelivr.net/gh/twitter/twemoji@14/assets/72x72/');
        const res = await fetch(cdnUrl);
        if (!res.ok) return null;
        const img = await loadImage(Buffer.from(await res.arrayBuffer()));
        emojiCache.set(url, img);
        return img;
    } catch {
        return null;
    }
};

const tokenize = (text) => {
    const entities = twParse(text, { assetType: 'png' });
    const tokens = [];
    let last = 0;
    for (const e of entities) {
        if (e.indices[0] > last) tokens.push({ type: 'text', content: text.slice(last, e.indices[0]) });
        tokens.push({ type: 'emoji', char: e.text, url: e.url });
        last = e.indices[1];
    }
    if (last < text.length) tokens.push({ type: 'text', content: text.slice(last) });
    return tokens;
};

async function generateTextImage(text, fontKey = 'arial', colorKey = 'black') {
    const { createCanvas, loadImage } = await import('canvas');
    const fontFamily = PIC_FONTS[fontKey] || 'Arial';
    const fillColor = PIC_COLORS[colorKey] || '#000000';
    const S = PIC_SIZE;
    const canvas = createCanvas(S, S);
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, S, S);

    const fontStr = (fs) => `bold ${fs}px '${fontFamily}'`;
    const pad = 60;
    const maxW = S - pad * 2;

    const tokens = tokenize(text);
    const hasEmoji = tokens.some(t => t.type === 'emoji');

    if (!hasEmoji) {
        const wrap = (txt, maxWidth, fontSize) => {
            ctx.font = fontStr(fontSize);
            const words = txt.split(' ');
            const lines = [];
            let cur = '';
            for (const w of words) {
                const test = cur ? cur + ' ' + w : w;
                if (ctx.measureText(test).width > maxWidth && cur) { lines.push(cur); cur = w; }
                else cur = test;
            }
            if (cur) lines.push(cur);
            return lines;
        };
        let fs = 90;
        let lines = [];
        for (; fs >= 22; fs -= 4) {
            lines = wrap(text, maxW, fs);
            if (lines.length * fs * 1.35 <= S - pad * 2) break;
        }
        ctx.fillStyle = fillColor;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.font = fontStr(fs);
        const lh = fs * 1.35;
        const startY = (S - lines.length * lh) / 2 + fs;
        lines.forEach((ln, i) => ctx.fillText(ln, S / 2, startY + i * lh));
    } else {
        const emojiImgs = new Map();
        const emojis = new Map(tokens.filter(t => t.type === 'emoji').map(t => [t.char, t.url]));
        await Promise.all([...emojis].map(async ([char, url]) => {
            const img = await loadEmoji(url, loadImage);
            if (img) emojiImgs.set(char, img);
        }));

        let fs = 80;
        const emojiSz = () => fs * 1.15;

        const buildLines = () => {
            ctx.font = fontStr(fs);
            const lines = [];
            let curLine = [];
            let curW = 0;
            for (const tok of tokens) {
                if (tok.type === 'text') {
                    const parts = tok.content.split(/( )/);
                    for (const p of parts) {
                        if (!p) continue;
                        const w = ctx.measureText(p).width;
                        if (curW + w > maxW && curW > 0) {
                            lines.push(curLine);
                            curLine = [];
                            curW = 0;
                        }
                        curLine.push({ type: 'text', content: p });
                        curW += w;
                    }
                } else {
                    const w = emojiSz();
                    if (curW + w > maxW && curW > 0) {
                        lines.push(curLine);
                        curLine = [];
                        curW = 0;
                    }
                    curLine.push(tok);
                    curW += w;
                }
            }
            if (curLine.length) lines.push(curLine);
            return lines;
        };

        let lineTokens = [];
        for (; fs >= 22; fs -= 4) {
            ctx.font = fontStr(fs);
            lineTokens = buildLines();
            if (lineTokens.length * fs * 1.4 <= S - pad * 2) break;
        }

        const lh = fs * 1.4;
        const totalH = lineTokens.length * lh;
        const startY = (S - totalH) / 2;
        const ez = emojiSz();

        ctx.fillStyle = fillColor;
        ctx.textBaseline = 'alphabetic';
        ctx.font = fontStr(fs);

        lineTokens.forEach((line, li) => {
            const lineW = line.reduce((sum, t) => sum + (t.type === 'emoji' ? ez : ctx.measureText(t.content).width), 0);
            let x = (S - lineW) / 2;
            const baseY = startY + li * lh + fs;

            for (const tok of line) {
                if (tok.type === 'text') {
                    ctx.fillText(tok.content, x, baseY);
                    x += ctx.measureText(tok.content).width;
                } else {
                    const img = emojiImgs.get(tok.char);
                    if (img) ctx.drawImage(img, x, baseY - fs * 0.9, ez, ez);
                    else ctx.fillText(tok.char, x, baseY);
                    x += ez;
                }
            }
        });
    }

    return canvas.toBuffer('image/jpeg', { quality: 0.95 });
}

// ─── module: commands/general.js ───────────────────────────────────────

registry.register({
    name: 'ping',
    category: 'General',
    description: 'Check that the bot is responsive',
    run: async (ctx) => {
        const started = Date.now();
        const sent = await ctx.reply('🏓 Pinging…');
        const latency = Date.now() - started;
        const text = `🏓 *Pong!*\nLatency: ~${latency} ms\nUptime: ${formatUptime(process.uptime())}`;
        if (sent) {
            await ctx.bot.send(ctx.chat, text, [], sent);
        } else {
            await ctx.reply(text);
        }
    }
});

registry.register({
    name: 'uptime',
    aliases: ['runtime'],
    category: 'General',
    description: 'Show how long the bot has been running',
    run: async (ctx) => {
        await ctx.reply(`⏱️ Uptime: *${formatUptime(process.uptime())}*`);
    }
});

registry.register({
    name: 'menu',
    aliases: ['help', 'commands'],
    category: 'General',
    description: 'List commands or show details for one command',
    usage: 'menu [command]',
    run: async (ctx) => {
        if (ctx.args[0]) {
            const command = registry.resolve(ctx.args[0]);
            if (!command) {
                await ctx.reply(`❌ Unknown command: *${ctx.args[0]}*`);
                return;
            }
            const flags = [
                command.ownerOnly && 'owner only',
                command.adminOnly && 'admins only',
                command.groupOnly && 'groups only',
                command.botAdminRequired && 'bot must be admin'
            ].filter(Boolean);
            const lines = [
                `*${PREFIX}${command.name}*`,
                command.description || 'No description',
                '',
                `📖 Usage: ${PREFIX}${command.usage}`,
                command.aliases.length ? `🔁 Aliases: ${command.aliases.map(a => PREFIX + a).join(', ')}` : null,
                `📂 Category: ${command.category}`,
                flags.length ? `🔒 ${flags.join(', ')}` : null
            ].filter(Boolean);
            await ctx.reply(lines.join('\n'));
            return;
        }

        await ctx.bot.menu.home(ctx);
    }
});

registry.register({
    name: 'about',
    aliases: ['info'],
    category: 'General',
    description: 'Show bot information',
    run: async (ctx) => {
        const online = ctx.bot.hub.getOnline().length;
        const total = ctx.bot.hub.getAll().length;
        await ctx.reply([
            `🤖 *${BOT_NAME}* v${VERSION}`,
            'A modular WhatsApp assistant for downloads, media and local file processing.',
            '',
            `📡 Sessions: ${online}/${total} online`,
            `⌨️ Commands: ${registry.count()}`,
            `🔑 Prefix: ${PREFIX}`
        ].join('\n'));
    }
});

registry.register({
    name: 'stats',
    category: 'General',
    description: 'Show runtime statistics',
    run: async (ctx) => {
        const memory = process.memoryUsage();
        const groups = knownGroups().length;
        await ctx.reply([
            '📊 *Statistics*',
            `Uptime: ${formatUptime(process.uptime())}`,
            `Memory (RSS): ${formatBytes(memory.rss)}`,
            `Commands: ${registry.count()}`,
            `Known groups: ${groups}`,
            `Sessions: ${ctx.bot.hub.getOnline().length}/${ctx.bot.hub.getAll().length} online`,
            `Owners: ${users.owners.length}`
        ].join('\n'));
    }
});

registry.register({
    name: 'admin',
    aliases: ['claim'],
    category: 'General',
    description: 'Claim bot ownership (first user) or add another owner',
    usage: 'admin [@user]',
    run: async (ctx) => {
        const target = ctx.getTarget() || ctx.sender;

        if (!users.owners.length) {
            addOwner(target);
            await ctx.reply(`👑 @${numberFromJid(target)} is now the bot owner.`, [target]);
            return;
        }

        if (!ctx.isOwner) {
            await ctx.reply('🔒 This bot already has an owner.');
            return;
        }

        if (target === ctx.sender) {
            await ctx.reply('👑 You are already an owner.');
            return;
        }

        if (addOwner(target)) {
            await ctx.reply(`👑 @${numberFromJid(target)} was added as an owner.`, [target]);
        } else {
            await ctx.reply('ℹ️ That user is already an owner.');
        }
    }
});

registry.register({
    name: 'unadmin',
    category: 'General',
    description: 'Remove an owner (owners only)',
    usage: 'unadmin [@user]',
    ownerOnly: true,
    run: async (ctx) => {
        const target = ctx.getTarget() || ctx.sender;
        if (!removeOwner(target)) {
            await ctx.reply('ℹ️ That user is not an owner.');
            return;
        }
        await ctx.reply(
            `✅ @${numberFromJid(target)} is no longer an owner.${users.owners.length ? '' : '\nUse the *admin* command to claim ownership.'}`,
            [target]
        );
    }
});

registry.register({
    name: 'setprefix',
    category: 'General',
    description: 'Change the command prefix (owners only)',
    usage: 'setprefix <new prefix>',
    ownerOnly: true,
    run: async (ctx) => {
        const next = ctx.argText.trim();
        if (!next || /\s/.test(next) || next.length > 3) {
            await ctx.reply('❌ Provide a prefix between 1 and 3 characters with no spaces.');
            return;
        }
        setPrefix(next);
        await ctx.reply(`✅ Command prefix changed to *${next}*`);
    }
});

registry.register({
    name: 'sessions',
    category: 'General',
    description: 'List linked WhatsApp sessions (owners only)',
    ownerOnly: true,
    run: async (ctx) => {
        const all = ctx.bot.hub.getAll();
        if (!all.length) {
            await ctx.reply('ℹ️ No sessions are linked.');
            return;
        }
        const lines = all.map(session => {
            const state = session.online ? '🟢 online' : '🔴 offline';
            const number = session.self ? `+${numberFromJid(session.self)}` : (session.phone ? `+${session.phone}` : 'unknown');
            return `• *${session.id}* — ${number} — ${state}`;
        });
        await ctx.reply(`*Sessions*\n${lines.join('\n')}`);
    }
});

registry.register({
    name: 'restart',
    category: 'General',
    description: 'Reconnect all WhatsApp sessions (owners only)',
    ownerOnly: true,
    run: async (ctx) => {
        await ctx.reply('♻️ Restarting all sessions…');
        setTimeout(() => ctx.bot.hub.restartAll(), 1500);
    }
});

registry.register({
    name: 'broadcast',
    category: 'General',
    description: 'Send an announcement to every known group (owners only)',
    usage: 'broadcast <message>',
    ownerOnly: true,
    run: async (ctx) => {
        if (!ctx.argText.trim()) {
            await ctx.reply('❌ Provide the announcement text.');
            return;
        }
        const groups = knownGroups();
        if (!groups.length) {
            await ctx.reply('ℹ️ No groups are known yet.');
            return;
        }
        await ctx.reply(`📢 Broadcasting to ${groups.length} group(s)…`);
        let sent = 0;
        for (const jid of groups) {
            const message = await ctx.bot.send(jid, `📢 *Announcement*\n\n${ctx.argText}`);
            if (message) sent++;
            await delay(1200);
        }
        await ctx.reply(`✅ Broadcast delivered to ${sent}/${groups.length} group(s).`);
    }
});

// ─── module: commands/admin.js ───────────────────────────────────────
const requireTarget = async (ctx, usage) => {
    const target = ctx.getTarget();
    if (!target) {
        await ctx.reply(`❌ Tag or quote the user you want to use this on.\nUsage: ${usage}`);
        return null;
    }
    return target;
};

const isProtected = (ctx, target) =>
    sameJid(target, ctx.bot.self) || sameJid(target, ctx.sender);

registry.register({
    name: 'promote',
    category: 'Admin',
    description: 'Promote a member to group admin',
    usage: 'promote @user',
    groupOnly: true,
    adminOnly: true,
    botAdminRequired: true,
    run: async (ctx) => {
        const target = await requireTarget(ctx, 'promote @user');
        if (!target) return;
        await ctx.sock.groupParticipantsUpdate(ctx.chat, [target], 'promote');
        ctx.bot.invalidateGroupCache(ctx.chat);
        await ctx.reply(`⬆️ @${numberFromJid(target)} is now a group admin.`, [target]);
    }
});

registry.register({
    name: 'demote',
    category: 'Admin',
    description: 'Remove admin rights from a member',
    usage: 'demote @user',
    groupOnly: true,
    adminOnly: true,
    botAdminRequired: true,
    run: async (ctx) => {
        const target = await requireTarget(ctx, 'demote @user');
        if (!target) return;
        if (isProtected(ctx, target)) {
            await ctx.reply('❌ You cannot demote yourself or the bot.');
            return;
        }
        await ctx.sock.groupParticipantsUpdate(ctx.chat, [target], 'demote');
        ctx.bot.invalidateGroupCache(ctx.chat);
        await ctx.reply(`⬇️ @${numberFromJid(target)} is no longer a group admin.`, [target]);
    }
});

registry.register({
    name: 'kick',
    aliases: ['remove'],
    category: 'Admin',
    description: 'Remove a member from the group',
    usage: 'kick @user',
    groupOnly: true,
    adminOnly: true,
    botAdminRequired: true,
    run: async (ctx) => {
        const target = await requireTarget(ctx, 'kick @user');
        if (!target) return;
        if (sameJid(target, ctx.bot.self)) {
            await ctx.reply('❌ I cannot remove myself.');
            return;
        }
        if (sameJid(target, ctx.sender)) {
            await ctx.reply('❌ Use the WhatsApp group menu to leave the group.');
            return;
        }
        await ctx.sock.groupParticipantsUpdate(ctx.chat, [target], 'remove');
        ctx.bot.invalidateGroupCache(ctx.chat);
        await ctx.reply(`🚪 @${numberFromJid(target)} was removed from the group.`, [target]);
    }
});

registry.register({
    name: 'add',
    category: 'Admin',
    description: 'Add a number to the group',
    usage: 'add <number>',
    groupOnly: true,
    adminOnly: true,
    botAdminRequired: true,
    run: async (ctx) => {
        const digits = ctx.argText.replace(/\D/g, '');
        if (digits.length < 8) {
            await ctx.reply('❌ Provide a phone number with country code, e.g. add 919876543210');
            return;
        }
        const jid = toJid(digits);
        const [result] = await ctx.sock.groupParticipantsUpdate(ctx.chat, [jid], 'add');
        ctx.bot.invalidateGroupCache(ctx.chat);
        if (result?.status === '200' || result?.status === 200) {
            await ctx.reply(`✅ +${digits} was added to the group.`);
        } else {
            await ctx.reply(`ℹ️ WhatsApp returned status *${result?.status || 'unknown'}*. The user may need to accept an invite.`);
        }
    }
});

registry.register({
    name: 'mute',
    category: 'Admin',
    description: 'Delete messages from a member and mute them',
    usage: 'mute @user',
    groupOnly: true,
    adminOnly: true,
    run: async (ctx) => {
        const target = await requireTarget(ctx, 'mute @user');
        if (!target) return;
        const settings = getGroupSettings(ctx.chat);
        if (!settings.muted.some(jid => sameJid(jid, target))) {
            settings.muted.push(target);
            saveGroups();
        }
        await ctx.reply(`🔇 @${numberFromJid(target)} is muted.`, [target]);
    }
});

registry.register({
    name: 'unmute',
    category: 'Admin',
    description: 'Allow a muted member to talk again',
    usage: 'unmute @user',
    groupOnly: true,
    adminOnly: true,
    run: async (ctx) => {
        const target = await requireTarget(ctx, 'unmute @user');
        if (!target) return;
        const settings = getGroupSettings(ctx.chat);
        const before = settings.muted.length;
        settings.muted = settings.muted.filter(jid => !sameJid(jid, target));
        if (settings.muted.length === before) {
            await ctx.reply('ℹ️ That user is not muted.');
            return;
        }
        saveGroups();
        await ctx.reply(`🔊 @${numberFromJid(target)} is unmuted.`, [target]);
    }
});

registry.register({
    name: 'groupinfo',
    aliases: ['ginfo'],
    category: 'Admin',
    description: 'Show details about the current group',
    groupOnly: true,
    run: async (ctx) => {
        const meta = await ctx.groupMeta(true);
        const admins = (meta.participants || []).filter(p => p.admin).length;
        const created = meta.creation ? new Date(meta.creation * 1000).toLocaleString('en-US', { dateStyle: 'medium' }) : 'unknown';
        await ctx.reply([
            `📋 *${meta.subject || 'Group'}*`,
            `🆔 ${ctx.chat}`,
            `👥 Members: ${meta.participants?.length ?? 0} (${admins} admin${admins === 1 ? '' : 's'})`,
            `📅 Created: ${created}`,
            meta.owner ? `👑 Owner: @${numberFromJid(meta.owner)}` : null,
            '',
            meta.desc ? `📝 ${meta.desc}` : '_No description_'
        ].filter(v => v !== null).join('\n'));
    }
});

registry.register({
    name: 'invite',
    category: 'Admin',
    description: 'Get the group invite link',
    groupOnly: true,
    adminOnly: true,
    botAdminRequired: true,
    run: async (ctx) => {
        const code = await ctx.sock.groupInviteCode(ctx.chat);
        await ctx.reply(`🔗 https://chat.whatsapp.com/${code}`);
    }
});

registry.register({
    name: 'revoke',
    category: 'Admin',
    description: 'Reset the group invite link',
    groupOnly: true,
    adminOnly: true,
    botAdminRequired: true,
    run: async (ctx) => {
        const code = await ctx.sock.groupRevokeInvite(ctx.chat);
        await ctx.reply(`♻️ Invite link reset:\nhttps://chat.whatsapp.com/${code}`);
    }
});

registry.register({
    name: 'admins',
    category: 'Admin',
    description: 'List the admins of this group',
    groupOnly: true,
    run: async (ctx) => {
        const meta = await ctx.groupMeta();
        const admins = (meta.participants || []).filter(p => p.admin === 'admin' || p.admin === 'superadmin');
        if (!admins.length) {
            await ctx.reply('ℹ️ No admins found for this group.');
            return;
        }
        const jids = admins.map(p => p.id || p.lid || p.jid).filter(Boolean);
        const lines = jids.map((jid, i) => `${i + 1}. @${numberFromJid(jid)}`);
        await ctx.reply(`🛡️ *Group admins (${jids.length})*\n${lines.join('\n')}`, jids.slice(0, 10));
    }
});

// ─── module: commands/media.js ───────────────────────────────────────
const unwrap = (message) =>
    message?.viewOnceMessageV2?.message ||
    message?.viewOnceMessage?.message ||
    message?.ephemeralMessage?.message ||
    message?.documentWithCaptionMessage?.message ||
    message;

const download = (raw) => downloadMediaMessage(raw, 'buffer', {});

registry.register({
    name: 'sticker',
    usesMediaProcessing: true,
    aliases: ['s'],
    category: 'Media',
    description: 'Convert an image or short video into a sticker',
    usage: 'sticker (reply to an image/video)',
    run: async (ctx) => {
        const quoted = ctx.getQuoted();
        const source = mediaOf(quoted) ? quoted : ctx.raw;
        const media = mediaOf(source);
        if (!media || !['image', 'video'].includes(media.kind)) {
            await ctx.reply('❌ Reply to an image or a short video with *sticker*.');
            return;
        }
        await ctx.react('⏳');
        try {
            const buffer = await download(source);
            if (!buffer?.length) throw new Error('empty media');
            if (buffer.length > 30 * 1024 * 1024) throw new Error('media is too large (max 30 MB)');
            const content = media.kind === 'image' ? { sticker: await imageToSticker(buffer) } : await videoToSticker(buffer);
            await ctx.sock.sendMessage(ctx.chat, content, { quoted: ctx.raw });
            await ctx.react('✅');
        } catch (e) {
            await ctx.react('❌');
            await ctx.reply(`❌ Could not create the sticker: ${e.message}`);
        }
    }
});

registry.register({
    name: 'toimg',
    usesMediaProcessing: true,
    aliases: ['toimage'],
    category: 'Media',
    description: 'Convert a sticker back into an image',
    usage: 'toimg (reply to a sticker)',
    run: async (ctx) => {
        const quoted = ctx.getQuoted();
        const source = mediaOf(quoted) ? quoted : ctx.raw;
        const media = mediaOf(source);
        if (media?.kind !== 'sticker') {
            await ctx.reply('❌ Reply to a sticker with *toimg*.');
            return;
        }
        await ctx.react('⏳');
        try {
            const buffer = await download(source);
            const png = await stickerToImage(buffer);
            await ctx.sock.sendMessage(ctx.chat, { image: png, caption: '🖼️ Converted from sticker' }, { quoted: ctx.raw });
            await ctx.react('✅');
        } catch (e) {
            await ctx.react('❌');
            await ctx.reply(`❌ Could not convert the sticker: ${e.message}`);
        }
    }
});

registry.register({
    name: 'tts',
    usesMediaProcessing: true,
    aliases: ['say'],
    category: 'Media',
    description: 'Convert text into a voice note',
    usage: 'tts <text>',
    run: async (ctx) => {
        let text = ctx.argText.trim();
        if (!text) {
            const quoted = ctx.getQuoted();
            if (quoted) text = getMessageText(quoted.message).trim();
        }
        if (!text) {
            await ctx.reply('❌ Provide the text to speak, or reply to a text message.');
            return;
        }
        if (text.length > 500) {
            await ctx.reply('❌ Text is too long (max 500 characters).');
            return;
        }
        await ctx.react('⏳');
        try {
            const audio = await makeTTS(text);
            await ctx.sock.sendMessage(ctx.chat, {
                audio: audio.buffer,
                mimetype: audio.mimetype,
                ptt: audio.ptt
            }, { quoted: ctx.raw });
            await ctx.react('✅');
        } catch (e) {
            await ctx.react('❌');
            await ctx.reply(`❌ Could not generate audio: ${e.message}`);
        }
    }
});

registry.register({
    name: 'pic',
    usesMediaProcessing: true,
    aliases: ['quote'],
    category: 'Media',
    description: 'Render text onto a shareable image',
    usage: 'pic [-f font] [-c color] <text>',
    run: async (ctx) => {
        const args = [...ctx.args];
        let font = 'arial';
        let color = 'black';
        while (args.length >= 2 && (args[0] === '-f' || args[0] === '-c')) {
            const flag = args.shift();
            const value = args.shift().toLowerCase();
            if (flag === '-f') {
                if (!PIC_FONTS[value]) {
                    await ctx.reply(`❌ Unknown font. Options: ${Object.keys(PIC_FONTS).join(', ')}`);
                    return;
                }
                font = value;
            } else {
                if (!PIC_COLORS[value]) {
                    await ctx.reply(`❌ Unknown color. Options: ${Object.keys(PIC_COLORS).join(', ')}`);
                    return;
                }
                color = value;
            }
        }
        const text = args.join(' ').trim();
        if (!text) {
            await ctx.reply('❌ Provide the text to render.\nExample: pic Hello world');
            return;
        }
        if (text.length > 400) {
            await ctx.reply('❌ Text is too long (max 400 characters).');
            return;
        }
        await ctx.react('⏳');
        try {
            const image = await generateTextImage(text, font, color);
            await ctx.sock.sendMessage(ctx.chat, { image, caption: '🖼️ Generated with ' + font }, { quoted: ctx.raw });
            await ctx.react('✅');
        } catch (e) {
            await ctx.react('❌');
            await ctx.reply(`❌ Could not render the image: ${e.message}`);
        }
    }
});

// ─── module: commands/downloader.js ───────────────────────────────────────
const PLAYLIST_LIMIT = 20;

// The preserved music engine accepts forward-slash output paths on every OS.
const musicOutputPath = (dir, name) => path.join(dir, 'tracks', name).replaceAll(path.sep, '/');

const sendAudio = async (ctx, filePath, ext, title, artist) => {
    const caption = [title, artist].filter(Boolean).join(' — ');
    await ctx.sock.sendMessage(ctx.chat, {
        audio: { url: filePath },
        mimetype: MUSIC_AUDIO_MIME[ext] || 'audio/mpeg',
        fileName: `${sanitizeFile(title || 'audio')}${ext}`,
        ptt: false
    }, { quoted: ctx.raw, mediaUploadTimeoutMs: MUSIC_UPLOAD_TIMEOUT });
    if (caption) await ctx.reply(`🎵 ${caption}`);
};

const trackFromInput = async (input) => {
    const det = detectMusicUrl(input);
    if (!det) return { kind: 'lookup', query: input };

    if (det.kind === 'playlist') return { kind: 'playlist', det };

    if (det.platform === 'youtube') {
        return { kind: 'youtube', url: `https://www.youtube.com/watch?v=${encodeURIComponent(det.id)}` };
    }
    if (det.platform === 'spotify') {
        const meta = await getSpotifyMeta(input, det, 'track');
        return { kind: 'search', track: { title: meta.title || input, artist: meta.artist || '', duration: meta.duration } };
    }
    if (det.platform === 'apple') {
        const meta = await getAppleMeta(input, det, 'track');
        return { kind: 'search', track: { title: meta.title || input, artist: meta.artist || '', duration: meta.duration } };
    }
    return { kind: 'search', track: { title: input, artist: '' } };
};

const playlistMeta = async (det, url) => {
    if (det.platform === 'youtube') return getYouTubeMeta(url, 'playlist');
    if (det.platform === 'spotify') return getSpotifyMeta(url, det, 'playlist');
    if (det.platform === 'apple') return getAppleMeta(url, det, 'playlist');
    return null;
};

const handlePlaylist = async (ctx, input, det) => {
    const meta = await playlistMeta(det, input);
    if (!meta?.tracks?.length) throw new Error('no tracks found in that playlist');

    const tracks = meta.tracks.slice(0, PLAYLIST_LIMIT);
    const jobDir = newMusicJobDir();
    try {
        await ctx.reply(`📦 Downloading *${truncate(meta.name, 60)}* — ${tracks.length} track(s)…`);
        const files = [];
        for (let i = 0; i < tracks.length; i++) {
            const track = tracks[i];
            const out = musicOutputPath(jobDir, `${String(i + 1).padStart(2, '0')} ${sanitizeFile(track.title)}`);
            try {
                const result = await resolveMusicTrack(track, out);
                files.push({ path: result.filePath, name: `${String(i + 1).padStart(2, '0')} ${sanitizeFile(track.title)}${result.ext}` });
            } catch (e) {
                if (e.providerUnavailable) throw e;
                await ctx.bot.send(ctx.chat, `⚠️ Skipped *${truncate(track.title, 40)}*: ${e.message}`);
            }
            if ((i + 1) % 5 === 0 && i + 1 < tracks.length) {
                await ctx.bot.send(ctx.chat, `⏳ Progress: ${i + 1}/${tracks.length} tracks downloaded…`);
            }
        }

        if (!files.length) throw new Error('none of the tracks could be downloaded');

        const zipPath = path.join(jobDir, 'playlist.zip');
        const size = await createZip(files, zipPath);
        if (size > MUSIC_MAX_PLAYLIST_ZIP) throw new Error('playlist archive is too large');

        await ctx.sock.sendMessage(ctx.chat, {
            document: { url: zipPath },
            mimetype: 'application/zip',
            fileName: `${sanitizeFile(meta.name)}.zip`,
            caption: `📦 *${truncate(meta.name, 60)}*\n${files.length} track(s) • ${fmtSize(size)}`
        }, { quoted: ctx.raw });
    } finally {
        cleanupMusicJob(jobDir);
    }
};

const handleAudio = async (ctx, input) => {
    let jobDir;
    let selectedUrl;
    try {
        const source = await trackFromInput(input);
        if (source.kind === 'lookup') {
            await ctx.react('🔎');
            const matches = await searchYouTube(source.query,6);
            const tracks = [...new Map(matches.filter(track=>/^[\w-]{11}$/.test(track.id)).map(track=>[track.id,track])).values()];
            if (!tracks.length) throw new Error('No songs found. Try a song and artist name.');
            await ctx.bot.menu.showTrackResults(ctx,tracks);
            return;
        }
        if (source.kind === 'playlist') {
            await handlePlaylist(ctx, input, source.det);
            return;
        }

        jobDir = newMusicJobDir();
        await ctx.react('⏳');
        let result;
        let title;
        let artist;

        if (source.kind === 'youtube') {
            selectedUrl = source.url;
            await ctx.reply('⏳ Downloading the selected track…');
            result = await downloadYouTubeAudio(source.url, musicOutputPath(jobDir, 'audio'));
            title = result.metadata?.title || 'audio';
            artist = result.metadata?.uploader || result.metadata?.channel || '';
        } else {
            title = source.track.title || 'audio';
            artist = source.track.artist || '';
            const out = musicOutputPath(jobDir, sanitizeFile(title));
            result = await resolveMusicTrack(source.track, out);
            title = result.candidate?.title || title;
            artist = result.candidate?.uploader || result.candidate?.channel || artist;
        }

        await sendAudio(ctx, result.filePath, result.ext, title, artist);
        await ctx.react('✅');
    } catch (e) {
        logger.warn(`[music] audio request failed: ${e.message}`);
        await ctx.react('❌');
        const watch = selectedUrl && ['bot_verification','rate_limited'].includes(e.reason) ? `\nWatch the selected recording: ${selectedUrl}\nFor downloadable recordings, try Search open audio in Music & Downloads.` : '';
        await ctx.reply(`❌ Music request failed: ${e.message}${watch}`);
    } finally {
        if (jobDir) cleanupMusicJob(jobDir);
    }
};

registry.register({
    name: 'openaudio',
    category: 'Downloader',
    description: 'Find downloadable recordings from Wikimedia Commons',
    run: async (ctx) => {
        const input = ctx.argText.trim();
        if (!input || input.length > 200) return ctx.reply('Send a song and artist name up to 200 characters.');
        await withMediaSlot(ctx, async () => {
            let jobDir;
            try {
                const pick = /^commons:(\d+)$/.exec(input);
                if (!pick) {
                    const tracks = await commonsAudio({
                        generator:'search', gsrnamespace:'6', gsrlimit:'12',
                        gsrsearch:`${input.replace(/["\\]/g,' ')} filetype:audio`
                    });
                    if (!tracks.length) return ctx.reply('No downloadable recordings found on Wikimedia Commons for that search.');
                    await ctx.bot.menu.showTrackResults(ctx,tracks,'commons');
                    return;
                }
                const [track] = await commonsAudio({pageids:pick[1]});
                if (!track) return ctx.reply('This recording is no longer available to download.');
                jobDir = newMusicJobDir();
                const filePath = musicOutputPath(jobDir,'recording') + track.ext;
                await downloadCommonsAudio(track,filePath);
                const caption = `${track.title}\n${track.license} · Wikimedia Commons\n${track.source}`;
                const filename = sanitizeFile(track.title) + track.ext;
                if (['.mp3','.m4a','.aac','.wav'].includes(track.ext)) {
                    await sendAudio(ctx,filePath,track.ext,track.title,'');
                    await ctx.reply(`${track.license} · Wikimedia Commons\n${track.source}`);
                } else {
                    await ctx.sock.sendMessage(ctx.chat,{
                        document:{url:filePath}, mimetype:track.ext === '.flac' ? 'audio/flac' : 'audio/ogg',
                        fileName:filename, caption
                    },{quoted:ctx.raw,mediaUploadTimeoutMs:MUSIC_UPLOAD_TIMEOUT});
                }
                await ctx.react('✅');
            } catch (error) {
                logger.warn(`[music] open audio request failed: ${error.name}`);
                await ctx.reply('Could not download this recording from Wikimedia Commons. Try another result.');
            } finally {
                if (jobDir) cleanupMusicJob(jobDir);
            }
        });
    }
});

const handleVideo = async (ctx, input, { height, offerQuality = true } = {}) => {
    const det = detectMusicUrl(input);
    if (det?.kind === 'playlist') {
        await ctx.reply('❌ Video downloads do not support playlists.');
        return;
    }

    let url = input;
    if (!det && !/^https?:\/\//i.test(input)) {
        const results = await searchYouTube(input, 1);
        if (!results.length) throw new Error('no video found for that search');
        url = `https://www.youtube.com/watch?v=${results[0].id}`;
    } else if (det && det.platform !== 'youtube') {
        await ctx.reply('❌ Provide a YouTube video or a search term.');
        return;
    }

    if (offerQuality && !height) {
        await ctx.bot.menu.showVideoQuality(ctx,url);
        return;
    }
    await ctx.react('⏳');
    const download = await downloadVideo(url,height);
    const sendOptions = { quoted: ctx.raw, mediaUploadTimeoutMs: MUSIC_UPLOAD_TIMEOUT };
    try {
        if (download.isVideo) {
            await ctx.sock.sendMessage(ctx.chat, {
                video: { url: download.filePath },
                mimetype: 'video/mp4',
                caption: `🎬 *${truncate(download.title, 80)}*`
            }, sendOptions);
        } else {
            await ctx.sock.sendMessage(ctx.chat, {
                document: { url: download.filePath },
                mimetype: 'application/octet-stream',
                fileName: download.fileName,
                caption: `📄 *${truncate(download.title, 80)}*`
            }, sendOptions);
        }
        await ctx.react('✅');
    } finally {
        download.cleanup();
    }
};

registry.register({
    name: 'play',
    aliases: ['song', 'music', 'spotify', 'yt', 'youtube'],
    category: 'Downloader',
    description: 'Download audio from YouTube, Spotify, Apple Music or a search',
    usage: 'play <song name or link>',
    run: async (ctx) => {
        const input = ctx.argText.trim();
        if (!input) {
            await ctx.reply('❌ Provide a song name or a link.\nExample: play Shape of You');
            return;
        }
        await withMediaSlot(ctx, () => handleAudio(ctx, input));
    }
});

registry.register({
    name: 'video',
    aliases: ['vid', 'mp4'],
    category: 'Downloader',
    usage: 'video <search term or YouTube link>',
    description: 'Choose a video resolution and download it (max 50 MB)',
    run: async (ctx) => {
        const input = ctx.argText.trim();
        if (!input) {
            await ctx.reply('❌ Provide a search term or a YouTube link.\nExample: video lofi hip hop');
            return;
        }
        const picked = /^(\d+)p\s+(https?:\/\/\S+)$/i.exec(input);
        const height = Number(picked?.[1]);
        const selected = videoHeights.includes(height);
        await withMediaSlot(ctx, async () => {
            try {
                await handleVideo(ctx, selected ? picked[2] : input, { height: selected ? height : undefined });
            } catch (e) {
                await ctx.react('❌');
                await ctx.reply(`❌ Could not download the video: ${e.message}`);
            }
        });
    }
});

registry.register({
    name: 'dl',
    aliases: ['download'],
    category: 'Downloader',
    description: 'Download media from a link (audio or video)',
    usage: 'dl <link>',
    run: async (ctx) => {
        const input = ctx.argText.trim();
        if (!input) {
            await ctx.reply('❌ Provide a link to download.');
            return;
        }
        await withMediaSlot(ctx, async () => {
            const det = detectMusicUrl(input);
            if (det) {
                await handleAudio(ctx, input);
                return;
            }
            if (!/^https?:\/\//i.test(input)) {
                await ctx.reply('❌ Provide a valid http(s) link.');
                return;
            }
            try {
                await handleVideo(ctx, input, { offerQuality: false });
            } catch (e) {
                await ctx.react('❌');
                await ctx.reply(`❌ Download failed: ${e.message}`);
            }
        });
    }
});

// ─── module: core/session.js ───────────────────────────────────────
const IGNORED_TYPES = new Set([
    'protocolMessage',
    'senderKeyDistributionMessage',
    'reactionMessage',
    'pollUpdateMessage',
    'messageContextInfo'
]);

export class Session {
    constructor(id, phone, hub) {
        this.id = id;
        this.phone = phone;
        this.hub = hub;
        this.socket = null;
        this.online = false;
        this.self = null;
        this.didPair = false;
        this._reconnectTimer = null;

        this.pairingCode = null;
        this.pairingPhone = null;
        this.pairingGeneratedTime = null;
        this.pairingStatus = 'idle';
        this.pairingLastUpdated = new Date();
        this.pairingExpiresAt = null;
        this.pairingReason = null;

        this._seen = new Map();
        this._sentIds = new Map();
        this._groupCache = new Map();
        this.menu = new UtilityMenu({ receiveFile, discardFiles, runUtility, ffmpeg: HAS_FFMPEG && path.resolve(FFMPEG_PATH) });

        this._cleanupTimer = setInterval(() => this._cleanup(), 60_000);
        this._cleanupTimer.unref?.();
    }

    // ── connection ─────────────────────────────
    async init() {
        try {
            const authDir = path.join(SESSION_DIR, this.id);
            fs.mkdirSync(authDir, { recursive: true });
            const { state, saveCreds } = await useMultiFileAuthState(authDir);
            const { version } = await fetchLatestBaileysVersion();
            const pairNeeded = !state.creds.registered;

            if (pairNeeded && this.phone && !this.pairingCode) {
                this.pairingStatus = 'connecting';
                this.pairingPhone = this.phone;
                this.pairingLastUpdated = new Date();
            }

            this.socket = makeWASocket({
                auth: state,
                version,
                logger: pino({ level: 'silent' }),
                browser: Browsers.macOS('Safari'),
                printQRInTerminal: false,
                connectTimeoutMs: 60_000,
                defaultQueryTimeoutMs: 60_000,
                keepAliveIntervalMs: 20_000,
                syncFullHistory: false,
                markOnlineOnConnect: false
            });

            this.socket.ev.on('connection.update', update => this._onConnectionUpdate(update, state, pairNeeded));

            this.socket.ev.on('creds.update', async () => {
                try { fs.mkdirSync(authDir, { recursive: true }); } catch { /* ignore */ }
                await saveCreds();
            });

            this.socket.ev.on('messages.upsert', event => {
                this.receive(event).catch(e => logger.error(`[${this.id}] receive error: ${e.message}`));
            });

            this.socket.ev.on('group-participants.update', event => {
                this.invalidateGroupCache(event.id);
            });
        } catch (e) {
            logger.error(`[${this.id}] init failed: ${e.message}`);
            this._scheduleReconnect(10_000);
        }
    }

    async _onConnectionUpdate(update, state, pairNeeded) {
        const { connection, lastDisconnect } = update;

        if (pairNeeded && this.phone && !this.didPair && !state.creds.registered) {
            this.didPair = true;
            await delay(3000);
            try {
                const code = await this.socket.requestPairingCode(this.phone);
                this.pairingCode = code;
                this.pairingPhone = this.phone;
                this.pairingGeneratedTime = new Date();
                this.pairingStatus = 'pending';
                this.pairingReason = null;
                this.pairingLastUpdated = new Date();
                this.pairingExpiresAt = Date.now() + 10 * 60 * 1000;
                logger.info(`[${this.id}] pairing code generated for +${this.phone}`);
            } catch (e) {
                this.didPair = false;
                this.pairingStatus = 'failed';
                this.pairingReason = `Could not request pairing code: ${e.message}`;
                this.pairingLastUpdated = new Date();
                logger.warn(`[${this.id}] pairing failed: ${e.message}`);
            }
        }

        if (connection === 'close') {
            this.menu.clear();
            const code = lastDisconnect?.error?.output?.statusCode || 500;
            this.online = false;
            this.self = null;

            if (!this.socket?.user && this.pairingCode) {
                if (code === DisconnectReason.loggedOut || code === 401) {
                    this.pairingStatus = 'failed';
                    this.pairingReason = 'Pairing rejected — logged out';
                } else {
                    this.pairingStatus = 'connecting';
                    this.pairingReason = `Connection closed (code ${code}) — retrying`;
                }
                this.pairingLastUpdated = new Date();
            }

            logger.warn(`[${this.id}] connection closed (code ${code})`);
            if (code === DisconnectReason.loggedOut || code === 401) {
                this.hub.unlink(this.id);
                return;
            }
            this._scheduleReconnect(code === 440 ? 10_000 : 4_000);
        } else if (connection === 'open') {
            this.online = true;
            this.self = `${this.socket.user.id.split(':')[0]}@s.whatsapp.net`;
            this.pairingStatus = 'connected';
            this.pairingCode = null;
            this.pairingExpiresAt = null;
            this.pairingReason = null;
            this.pairingLastUpdated = new Date();
            this.didPair = false;
            logger.info(`[${this.id}] connected as ${this.self}`);
        }
    }

    _scheduleReconnect(ms) {
        if (this._reconnectTimer) return;
        this._reconnectTimer = setTimeout(() => {
            this._reconnectTimer = null;
            this.init();
        }, ms);
        this._reconnectTimer.unref?.();
    }

    // ── pairing view for the dashboard ─────────
    _cleanupPairingState() {
        this.pairingCode = null;
        this.pairingPhone = null;
        this.pairingGeneratedTime = null;
        this.pairingStatus = 'idle';
        this.pairingExpiresAt = null;
        this.pairingReason = null;
        this.pairingLastUpdated = new Date();
    }

    isPairingExpired() {
        return Boolean(this.pairingExpiresAt) && Date.now() > this.pairingExpiresAt;
    }

    isPairingActive() {
        return Boolean(this.pairingCode) && this.pairingStatus === 'pending' && !this.isPairingExpired();
    }

    getPairingView() {
        const status = this.online && this.self ? 'connected' : (this.pairingStatus || 'idle');
        if (!this.online && status === 'idle' && !this.pairingCode) return null;
        return {
            id: this.id,
            phone: this.pairingPhone || this.phone || null,
            code: this.pairingCode || null,
            status,
            reason: this.pairingReason || null,
            generatedTime: this.pairingGeneratedTime || null,
            expiresAt: this.pairingExpiresAt || null,
            lastUpdated: this.pairingLastUpdated || null
        };
    }

    // ── message pipeline ───────────────────────
    async receive({ messages, type }) {
        if (type !== 'notify') return;
        for (const raw of messages || []) {
            try {
                await this.processMessage(raw);
            } catch (e) {
                logger.error(`[${this.id}] message error: ${e.message}`);
            }
        }
    }

    async processMessage(raw) {
        if (!raw?.message || !raw.key?.remoteJid) return;
        const chat = raw.key.remoteJid;
        if (chat === 'status@broadcast') return;

        const messageType = Object.keys(unwrap(raw.message)).find(key => key !== 'messageContextInfo');
        if (IGNORED_TYPES.has(messageType)) return;

        if (raw.key.fromMe && this._sentIds.has(raw.key.id)) return;
        if (!this._dedupe(raw.key.id)) return;

        const isGroup = chat.endsWith('@g.us');
        const sender = raw.key.fromMe ? this.self : (isGroup ? raw.key.participant : chat);
        if (!sender) return;

        touchChat(chat, isGroup);

        const text = getMessageText(unwrap(raw.message)).trim();
        const parsed = this._parseCommand(text);
        const settings = isGroup ? getGroupSettings(chat) : null;

        if (settings?.muted.some(jid => sameJid(jid, sender)) && !raw.key.fromMe && !await this.isGroupAdmin(chat, sender)) {
            await this.deleteMessage(chat, raw.key);
            return;
        }
        const ctx = this._buildContext({ raw, chat, sender, isGroup, text,
            parsed: parsed || { args: [], argText: '', name: '' }, settings, senderIsOwner: isOwner(sender) });
        if (await this.menu.handle(ctx, parsed, (name, input) => {
            const next = { name, args: input.trim().split(/\s+/).filter(Boolean), argText: input };
            return this.dispatch(raw, chat, sender, isGroup, text, next, settings);
        })) return;
        if (parsed) await this.dispatch(raw, chat, sender, isGroup, text, parsed, settings);
    }

    async dispatch(raw, chat, sender, isGroup, text, parsed, settings) {
        const command = registry.resolve(parsed.name);
        if (!command) return;

        const senderIsOwner = isOwner(sender);
        if (command.ownerOnly && !senderIsOwner) {
            await this.send(chat, '🔒 This command is restricted to the bot owner.', [], raw);
            return;
        }
        if (command.groupOnly && !isGroup) {
            await this.send(chat, 'ℹ️ This command can only be used in groups.', [], raw);
            return;
        }
        if (command.adminOnly) {
            const allowed = senderIsOwner || (isGroup && await this.isGroupAdmin(chat, sender));
            if (!allowed) {
                await this.send(chat, '🛡️ This command requires group admin permissions.', [], raw);
                return;
            }
        }
        if (command.botAdminRequired && isGroup && !(await this.isBotAdmin(chat))) {
            await this.send(chat, '🤖 I need to be a group admin to do that.', [], raw);
            return;
        }

        const ctx = this._buildContext({ raw, chat, sender, isGroup, text, parsed, settings, senderIsOwner });
        const release = command.usesMediaProcessing ? acquireProcessingSlot() : null;
        if (command.usesMediaProcessing && !release) {
            await ctx.reply('⏳ The processing slot is busy. Try again shortly.');
            return;
        }
        try {
            await command.run(ctx);
        } catch (e) {
            logger.error(`[${this.id}] !${command.name} failed: ${e.message}`);
            await ctx.reply(`❌ Something went wrong while running *${PREFIX}${command.name}*.`);
        } finally {
            release?.();
        }
    }

    _buildContext({ raw, chat, sender, isGroup, text, parsed, settings, senderIsOwner }) {
        return {
            bot: this,
            sock: this.socket,
            raw,
            chat,
            sender,
            isGroup,
            text,
            args: parsed.args,
            argText: parsed.argText,
            command: parsed.name,
            settings,
            isOwner: senderIsOwner,
            isGroupAdmin: () => this.isGroupAdmin(chat, sender),
            isBotAdmin: () => this.isBotAdmin(chat),
            getTarget: () => getTargetJid(raw) || (!isGroup ? chat : null),
            getQuoted: () => getQuoted(raw),
            reply: (message, mentions = []) => this.send(chat, message, mentions, raw),
            send: (message, mentions = []) => this.send(chat, message, mentions),
            react: (emoji) => this.react(raw, emoji),
            groupMeta: (force = false) => this.getGroupMeta(chat, force)
        };
    }

    _parseCommand(text) {
        if (!text || !text.startsWith(PREFIX)) return null;
        const rest = text.slice(PREFIX.length).trim();
        if (!rest) return null;
        const parts = rest.split(/\s+/);
        return {
            name: parts[0].toLowerCase(),
            args: parts.slice(1),
            argText: parts.slice(1).join(' ')
        };
    }

    _dedupe(id) {
        if (!id || this._seen.has(id)) return false;
        this._seen.set(id, Date.now());
        return true;
    }

    _trackSent(id) {
        if (id) this._sentIds.set(id, Date.now());
    }

    _cleanup() {
        this.menu.expire();
        const now = Date.now();
        for (const [id, ts] of this._seen) if (now - ts > 120_000) this._seen.delete(id);
        for (const [id, ts] of this._sentIds) if (now - ts > 300_000) this._sentIds.delete(id);
    }

    async deleteMessage(chat, key) {
        try {
            await this.socket.sendMessage(chat, { delete: key });
        } catch (e) {
            logger.debug(`[${this.id}] delete failed (bot must be admin): ${e.message}`);
        }
    }

    // ── group helpers ──────────────────────────
    async getGroupMeta(chat, force = false) {
        const cached = this._groupCache.get(chat);
        if (!force && cached && Date.now() - cached.ts < 30_000) return cached.meta;
        const meta = await this.socket.groupMetadata(chat);
        this._groupCache.set(chat, { meta, ts: Date.now() });
        return meta;
    }

    async isGroupAdmin(chat, jid) {
        if (isOwner(jid)) return true;
        try {
            const meta = await this.getGroupMeta(chat);
            const senderNumber = numberFromJid(jid);
            for (const participant of meta.participants || []) {
                const ids = [participant.id, participant.lid, participant.jid].filter(Boolean);
                const match = ids.some(id => sameJid(id, jid) || numberFromJid(id) === senderNumber);
                if (match) return participant.admin === 'admin' || participant.admin === 'superadmin';
            }
        } catch (e) {
            logger.debug(`[${this.id}] admin check failed: ${e.message}`);
        }
        return false;
    }

    async isBotAdmin(chat) {
        try {
            const meta = await this.getGroupMeta(chat);
            for (const participant of meta.participants || []) {
                const ids = [participant.id, participant.lid, participant.jid].filter(Boolean);
                if (ids.some(id => sameJid(id, this.self))) {
                    return participant.admin === 'admin' || participant.admin === 'superadmin';
                }
            }
        } catch (e) {
            logger.debug(`[${this.id}] bot admin check failed: ${e.message}`);
        }
        return false;
    }

    invalidateGroupCache(chat) {
        this._groupCache.delete(chat);
    }

    // ── send helpers ───────────────────────────
    async send(jid, text, mentions = [], quoted = null) {
        if (!this.socket || !this.online) return null;
        const content = { text, ...(mentions?.length ? { mentions } : {}) };
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                const sent = await this.socket.sendMessage(jid, content, quoted ? { quoted } : undefined);
                this._trackSent(sent?.key?.id);
                return sent;
            } catch (e) {
                if (attempt < 2 && isRateError(e)) {
                    await sleep(2000 * (attempt + 1));
                    continue;
                }
                logger.error(`[${this.id}] send failed: ${e.message}`);
                return null;
            }
        }
        return null;
    }

    async react(raw, emoji) {
        try {
            await this.socket.sendMessage(raw.key.remoteJid, { react: { text: emoji, key: raw.key } });
        } catch { /* ignore */ }
    }

    async end() {
        this.menu.clear();
        try { this.socket?.end(new Error('shutdown')); } catch { /* ignore */ }
        clearInterval(this._cleanupTimer);
        clearTimeout(this._reconnectTimer);
    }
}

function isRateError(error) {
    const message = (error?.message || '').toLowerCase();
    const code = error?.output?.statusCode;
    return message.includes('rate') || message.includes('overlimit') || message.includes('too many') ||
        message.includes('wait') || code === 429 || code === 503;
}

// ─── module: core/hub.js ───────────────────────────────────────
class Hub {
    constructor() {
        this.sessions = new Map();
        this._pairCleanupTimer = null;
    }

    async boot() {
        for (const entry of network.list || []) {
            if (this.sessions.has(entry.id)) continue;
            const session = new Session(entry.id, entry.phone, this);
            this.sessions.set(entry.id, session);
            logger.info(`[hub] restoring session ${entry.id}`);
            if (entry.sessionDir && !fs.existsSync(entry.sessionDir)) {
                logger.warn(`[hub] session ${entry.id} has no local auth state — re-pairing will be required.`);
            }
            session.init();
        }

        if (this.sessions.size === 0) {
            const phone = await this._askPhone();
            if (phone) {
                await this.link(phone);
            } else {
                logger.info('[hub] no sessions yet — open the dashboard to pair a number');
            }
        }

        this._pairCleanupTimer = setInterval(() => this._cleanupPairings(), 60_000);
        this._pairCleanupTimer.unref?.();
    }

    async _askPhone() {
        if (IS_RENDER || !process.stdin?.isTTY) return null;
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        const answer = await new Promise(resolve => {
            rl.question('Enter WhatsApp number with country code (or press Enter to pair from the dashboard): ', resolve);
        });
        rl.close();
        const digits = String(answer || '').replace(/\D/g, '');
        return digits.length >= 8 ? digits : null;
    }

    async link(phone) {
        const digits = String(phone || '').replace(/\D/g, '');
        if (digits.length < 8) throw new Error('Enter a valid phone number with country code');

        network.count = (network.count || 0) + 1;
        const id = `X${network.count}`;
        network.list = network.list || [];
        network.list.push({ id, phone: digits, sessionDir: path.join(SESSION_DIR, id), createdAt: new Date().toISOString() });
        saveNetwork();

        const session = new Session(id, digits, this);
        this.sessions.set(id, session);
        logger.info(`[hub] pairing new session ${id} (+${digits})`);
        session.init();
        return session;
    }

    unlink(id) {
        const session = this.sessions.get(id);
        if (session) {
            session.end();
            this.sessions.delete(id);
        }
        network.list = (network.list || []).filter(entry => entry.id !== id);
        saveNetwork();
        try {
            fs.rmSync(path.join(SESSION_DIR, id), { recursive: true, force: true });
        } catch (e) {
            logger.warn(`[hub] could not remove session folder ${id}: ${e.message}`);
        }
        logger.info(`[hub] removed session ${id}`);
    }

    restartAll() {
        for (const session of this.sessions.values()) {
            try {
                session.socket?.end(new Error('restart requested'));
            } catch { /* ignore */ }
        }
    }

    get(id) {
        return this.sessions.get(id) || null;
    }

    getAll() {
        return [...this.sessions.values()];
    }

    getOnline() {
        return [...this.sessions.values()].filter(session => session.online);
    }

    getPairings() {
        return [...this.sessions.values()]
            .map(session => session.getPairingView())
            .filter(Boolean);
    }

    _cleanupPairings() {
        for (const session of this.sessions.values()) {
            if (session.isPairingExpired() && session.pairingStatus === 'pending') {
                session.pairingStatus = 'expired';
                session.pairingLastUpdated = new Date();
                session.pairingReason = 'Pairing code expired — request a new one';
            }
        }
    }

    async shutdown() {
        clearInterval(this._pairCleanupTimer);
        for (const session of this.sessions.values()) {
            await session.end();
        }
        this.sessions.clear();
    }
}

// ─── module: web/server.js ───────────────────────────────────────
const STATUS_META = {
    pending: { label: 'PENDING', cls: 'pending' },
    connecting: { label: 'CONNECTING', cls: 'connecting' },
    connected: { label: 'CONNECTED', cls: 'connected' },
    failed: { label: 'FAILED', cls: 'failed' },
    expired: { label: 'EXPIRED', cls: 'expired' },
    closed: { label: 'DISCONNECTED', cls: 'closed' },
    idle: { label: 'DISCONNECTED', cls: 'closed' }
};


const safeEqual = (a, b) => {
    const left = Buffer.from(String(a ?? ''));
    const right = Buffer.from(String(b ?? ''));
    return left.length === right.length && crypto.timingSafeEqual(left, right);
};

const requirePairToken = (req, res, next) => {
    const token = req.query.token || req.get('x-pair-token') || '';
    if (!safeEqual(token, PAIR_TOKEN)) {
        res.status(403).send('Forbidden');
        return;
    }
    next();
};

const BASE_CSS = `
:root{color-scheme:light;--paper:#f6f3ed;--surface:#fffdf9;--ink:#202c3c;--muted:#65707c;--line:#dedbd4;--navy:#24384e;--accent:#a65e3c;--wash:#ede8df;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:var(--ink);background:var(--paper);font-synthesis:none}
*{box-sizing:border-box}body{margin:0}button,input{font:inherit}button,a{-webkit-tap-highlight-color:transparent}a{color:var(--navy)}[hidden]{display:none!important}
.container{max-width:1120px;width:calc(100% - 64px);margin:auto;padding:0 0 32px}
.site-nav{min-height:80px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--line);gap:16px}
.brand{display:flex;align-items:center;gap:10px;font-size:19px;font-weight:700;letter-spacing:-.045em}.brand-mark{width:35px;height:35px;display:grid;place-items:center;border-radius:9px;background:var(--navy);color:#f3d3b7}.brand-mark svg{width:24px;height:24px}.nav-caption{font-size:.8rem;color:var(--muted)}
.header{margin:0;padding:45px 0 28px}.eyebrow{font-size:.72rem;font-weight:700;text-transform:uppercase;letter-spacing:.14em;color:var(--accent);margin:0 0 12px}.header h1{margin:0;font-size:clamp(2.5rem,6vw,4.9rem);line-height:1.02;letter-spacing:-.075em;font-weight:650}.header h1 em{font-family:Georgia,serif;font-weight:400;color:var(--accent);letter-spacing:-.055em}.header .subtitle{margin:16px 0 0;color:var(--muted);font-size:1rem;line-height:1.55;max-width:460px}
.dashboard-hero{display:grid;grid-template-columns:1fr .85fr;gap:48px;align-items:center;padding:25px 0 38px}.dashboard-hero .header{padding:0}.hero-art{position:relative;isolation:isolate;overflow:hidden;min-height:240px;border-radius:20px;background:#203347;color:#efd0b7;display:grid;place-items:center;border:1px solid #172a3d;background-image:radial-gradient(ellipse at 50% 45%,#3d5063 0%,transparent 65%),radial-gradient(circle,#f2d5bd26 1px,transparent 1px);background-size:auto,18px 18px}
.hero-art svg{width:min(88%,330px);height:200px;overflow:visible}.hero-art .ring{transform-origin:160px 100px;animation:orbit-drift 18s linear infinite}.hero-art .ring.reverse{animation-direction:reverse;animation-duration:24s}.hero-art .packet{offset-path:path("M 47 100 C 65 12 255 12 273 100 S 65 188 47 100");animation:packet-flow 5s linear infinite;offset-rotate:0deg}.hero-art .packet.second{animation-delay:-2.5s}.hero-art .core{transform-origin:160px 100px;animation:core-arrive .9s cubic-bezier(.16,1,.3,1) both}.hero-caption{position:absolute;bottom:14px;left:16px;font-size:.68rem;letter-spacing:.12em;text-transform:uppercase;color:#e5d5c7}
@keyframes orbit-drift{to{transform:rotate(360deg)}}@keyframes packet-flow{to{offset-distance:100%}}@keyframes core-arrive{from{opacity:0;transform:scale(.65) rotate(-12deg)}to{opacity:1;transform:scale(1) rotate(0)}}@keyframes enter{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}
.section-title{font-size:.9rem;font-weight:650;margin:26px 0 12px;letter-spacing:-.01em}.stats-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border:1px solid var(--line);border-radius:14px;overflow:hidden;background:var(--surface);margin-bottom:24px}.stat-card{padding:22px 18px;min-height:106px;border-right:1px solid var(--line);border-bottom:1px solid var(--line);display:flex;flex-direction:column;gap:14px;justify-content:space-between;animation:enter .5s ease both}.stat-card:nth-child(4n){border-right:0}.stat-card:nth-child(n+5){border-bottom:0}.stat-card:nth-child(2){animation-delay:40ms}.stat-card:nth-child(3){animation-delay:80ms}.stat-card:nth-child(4){animation-delay:120ms}.stat-card:nth-child(5){animation-delay:160ms}.stat-card:nth-child(6){animation-delay:200ms}.stat-card:nth-child(7){animation-delay:240ms}.stat-card:nth-child(8){animation-delay:280ms}.stat-info{display:flex;align-items:center;gap:7px}.stat-icon{display:none}.stat-label{font-size:.78rem;color:var(--muted)}.stat-value{font-size:clamp(.9rem,1.7vw,1.35rem);font-weight:650;letter-spacing:-.03em;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.status-pill,.status-badge{display:inline-flex;align-items:center;gap:7px;font-size:.8rem;font-weight:650;letter-spacing:0}.status-pill:before,.status-dot{content:"";width:7px;height:7px;border-radius:50%;background:currentColor;flex:none}.online,.connected{color:#267451}.offline,.failed{color:#a54b3d}.hb-degraded,.pending{color:#986020}.connecting{color:#456e9c}.expired,.closed{color:var(--muted)}.connecting .status-dot,.pending .status-dot{animation:signal 1.8s ease-out infinite}@keyframes signal{50%{box-shadow:0 0 0 5px #a65e3c22}}
.btn-group,.actions{display:flex;gap:10px;flex-wrap:wrap}.btn,.btn-generate,.btn-copy{display:inline-flex;align-items:center;justify-content:center;gap:12px;min-height:46px;padding:0 18px;border-radius:9px;border:1px solid transparent;font-size:.9rem;font-weight:650;text-decoration:none;cursor:pointer;transition:background .18s,transform .25s cubic-bezier(.2,.8,.2,1)}.btn-primary,.btn-generate{background:var(--navy);color:white}.btn-primary:hover,.btn-generate:hover{background:#15283d;transform:translateY(-1px)}.btn-secondary,.btn-copy{background:var(--surface);color:var(--ink);border-color:var(--line)}.btn-secondary:hover,.btn-copy:hover{background:var(--wash)}.btn:active,.btn-copy:active,.btn-generate:active{transform:scale(.98)}button:disabled{opacity:.65;cursor:wait;transform:none!important}:focus-visible{outline:2px solid var(--accent);outline-offset:4px}
.footer{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;border-top:1px solid var(--line);margin-top:36px;padding-top:16px;font-size:.75rem;color:var(--muted)}.countdown{font-size:.78rem;color:var(--muted)}.countdown span{font-variant-numeric:tabular-nums;color:var(--accent)}
@media(max-width:760px){.container{width:calc(100% - 32px)}.dashboard-hero{grid-template-columns:1fr;gap:24px;padding:30px 0}.hero-art{min-height:210px}.stats-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.stat-card:nth-child(2n){border-right:0}.stat-card:nth-child(n+5){border-bottom:1px solid var(--line)}.stat-card:nth-child(n+7){border-bottom:0}.stat-card{padding:16px;min-height:92px}.site-nav{min-height:66px}.header{padding-top:30px}}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
`;
const PAIR_CSS = `
.pair-page{max-width:760px}.input-card,.pair-card{border:1px solid var(--line);border-radius:14px;background:var(--surface);padding:24px;margin-bottom:16px}.input-label{display:block;font-weight:650;font-size:.82rem;margin-bottom:10px}.input-wrapper{display:flex;align-items:center;gap:10px;border:1px solid var(--line);background:var(--paper);border-radius:9px;padding:12px;margin-bottom:12px}.input-wrapper:focus-within{border-color:var(--accent)}.input-prefix{color:var(--muted)}.phone-input{width:100%;background:none;border:0;outline:none;color:var(--ink);font-size:16px}.btn-generate{width:100%}.status-msg{font-size:.84rem;line-height:1.45;margin-top:12px;color:var(--muted)}.status-msg:empty{display:none}.status-msg.error,.pair-reason{color:#a54b3d}.status-msg.success{color:#267451}.pair-card-top{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:16px}.session-badge{font-size:.75rem;color:var(--muted);overflow-wrap:anywhere}.phone-display{font-size:1.1rem;font-weight:650;margin-bottom:16px}.code-container{position:relative;overflow:hidden;padding:22px 12px;background:#eae5db;border:1px solid var(--line);border-radius:10px;text-align:center;margin-bottom:16px}.code-label{font-size:.68rem;font-weight:650;letter-spacing:.12em;color:var(--muted);margin-bottom:12px}.code-value{display:flex;justify-content:center;flex-wrap:wrap;gap:4px;min-height:38px;font-size:clamp(1.25rem,5vw,2.3rem);font-weight:650;letter-spacing:.05em;font-variant-numeric:tabular-nums;margin-bottom:12px}.code-digit{display:grid;place-items:center;min-width:.9em;padding:2px 3px;border-radius:5px;background:var(--surface);border:1px solid var(--line);box-shadow:0 2px 0 #24384e12}.code-new .code-digit{animation:digit-arrive .68s cubic-bezier(.16,1,.3,1) both;animation-delay:calc(var(--i)*42ms)}.code-new:after{content:"";position:absolute;inset:0;pointer-events:none;background:linear-gradient(110deg,transparent 30%,#ffffff70 50%,transparent 70%);transform:translateX(-100%);animation:code-sweep 1s .15s ease both}@keyframes digit-arrive{from{opacity:0;transform:perspective(300px) rotateX(-80deg) translateY(12px) scale(.8)}to{opacity:1;transform:none}}@keyframes code-sweep{to{transform:translateX(100%)}}.code-na{color:var(--muted)}.btn-copy{min-height:36px;font-size:.78rem}.meta-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;border-top:1px solid var(--line);padding-top:14px}.meta-label{font-size:.72rem;color:var(--muted);margin-bottom:5px}.meta-val{font-size:.82rem;overflow-wrap:anywhere}.pair-reason{font-size:.85rem;margin-bottom:12px}.empty-state{padding:24px;border:1px dashed var(--line);border-radius:12px;color:var(--muted);font-size:.85rem}.actions{margin:20px 0}.pair-loader{display:none;align-items:center;justify-content:center;height:70px;gap:5px;perspective:300px}.is-generating .pair-loader{display:flex}.pair-loader i{width:12px;height:22px;border-radius:4px;background:var(--navy);animation:pair-wave 1.3s cubic-bezier(.4,0,.2,1) infinite;animation-delay:calc(var(--i)*100ms)}@keyframes pair-wave{0%,100%{transform:rotateY(0) translateY(0);opacity:.4}50%{transform:rotateY(180deg) translateY(-10px);opacity:1;background:var(--accent)}}@media(max-width:480px){.input-card,.pair-card{padding:16px}.meta-grid{grid-template-columns:1fr}}
`;
const brandMarkup = (name, caption) => `<nav class="site-nav"><div class="brand"><span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 14V5l8 5h4l8-5v9c3 8-2 13-10 13S3 22 6 14Z"/><path d="M11 17h1m8 0h1m-7 5 2 1 2-1"/></svg></span>${escapeHtml(name)}</div><span class="nav-caption">${escapeHtml(caption)}</span></nav>`;
const dashboardArt = `<figure class="hero-art" aria-hidden="true"><svg viewBox="0 0 320 200" fill="none"><ellipse class="ring" cx="160" cy="100" rx="117" ry="58" stroke="#e6b994" stroke-opacity=".45" stroke-dasharray="4 8"/><ellipse class="ring reverse" cx="160" cy="100" rx="76" ry="83" stroke="#f0d7bf" stroke-opacity=".24"/><path d="M47 100C65 12 255 12 273 100S65 188 47 100" stroke="#e9c7a9" stroke-opacity=".35"/><g class="core"><rect x="118" y="58" width="84" height="84" rx="22" fill="#f1ddc8" stroke="#fff2df"/><path d="M140 96V76l15 10h10l15-10v20c6 15-4 25-20 25s-26-10-20-25Z" stroke="#24384e" stroke-width="3" stroke-linejoin="round"/><path d="M149 99h2m18 0h2m-15 10 4 2 4-2" stroke="#24384e" stroke-width="3" stroke-linecap="round"/></g><g class="packet"><rect x="-15" y="-9" width="30" height="18" rx="5" fill="#b97551"/><path d="M-7 0H7" stroke="#fff0de" stroke-width="2"/></g><g class="packet second"><rect x="-15" y="-9" width="30" height="18" rx="5" fill="#e9d0b9"/><path d="M-7 0H7" stroke="#24384e" stroke-width="2"/></g></svg><figcaption class="hero-caption">WhatsApp · Utility hub</figcaption></figure>`;

function renderDashboard(hub, req, res) {
    const sessions = hub.getAll();
    const connected = sessions.filter(session => session.online).length;
    const total = sessions.length;
    const pending = hub.getPairings().filter(pairing => pairing.status === 'pending').length;

    let botStatusHtml;
    if (total === 0) botStatusHtml = '<span class="status-pill offline">No Sessions</span>';
    else if (connected === total) botStatusHtml = '<span class="status-pill online">Online</span>';
    else if (connected > 0) botStatusHtml = '<span class="status-pill hb-degraded">Degraded</span>';
    else botStatusHtml = '<span class="status-pill offline">Offline</span>';

    const platform = IS_WINDOWS ? 'Windows' : IS_LINUX ? 'Linux' : process.platform;
    const platformIcon = IS_WINDOWS ? '💻' : '🐧';
    const uptime = process.uptime();
    const uptimeStr = formatUptime(uptime);
    const serverTime = new Date().toLocaleString();
    const bootTimestamp = Date.now() - Math.floor(uptime * 1000);

    res.set('Cache-Control', 'no-store');
    res.send(`<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${escapeHtml(BOT_NAME)} Dashboard</title>
    <style>${BASE_CSS}</style>
</head>
<body>
    <div class="container">
        ${brandMarkup(BOT_NAME, "Control dashboard")}
        <section class="dashboard-hero"><div class="header"><p class="eyebrow">Workspace / Overview</p><h1>Your bot.<br><em>In control.</em></h1><p class="subtitle">Manage connected devices and monitor your WhatsApp utility hub.</p><div class="btn-group" style="margin-top:22px"><a href="/pair?token=${encodeURIComponent(PAIR_TOKEN)}" class="btn btn-primary">Pair a device <span aria-hidden="true">↗</span></a><a href="/" class="btn btn-secondary">Refresh</a></div></div>${dashboardArt}</section>
        <h2 class="section-title">System overview</h2>

        <div class="stats-grid">
            <div class="stat-card">
                <div class="stat-info"><span class="stat-icon">🟢</span><span class="stat-label">Bot Status</span></div>
                <div class="stat-value" id="bot-status-value">${botStatusHtml}</div>
            </div>
            <div class="stat-card">
                <div class="stat-info"><span class="stat-icon">🔑</span><span class="stat-label">Pending Pairings</span></div>
                <div class="stat-value" id="pending-value">${pending}</div>
            </div>
            <div class="stat-card">
                <div class="stat-info"><span class="stat-icon">${platformIcon}</span><span class="stat-label">Platform</span></div>
                <div class="stat-value">${escapeHtml(platform)}</div>
            </div>
            <div class="stat-card">
                <div class="stat-info"><span class="stat-icon">📡</span><span class="stat-label">Connected Sessions</span></div>
                <div class="stat-value" id="sessions-value">${connected} / ${total}</div>
            </div>
            <div class="stat-card">
                <div class="stat-info"><span class="stat-icon">⌨️</span><span class="stat-label">Commands</span></div>
                <div class="stat-value">${registry.count()}</div>
            </div>
            <div class="stat-card">
                <div class="stat-info"><span class="stat-icon">⏱</span><span class="stat-label">Uptime</span></div>
                <div class="stat-value" id="uptime-value">${escapeHtml(uptimeStr)}</div>
            </div>
            <div class="stat-card">
                <div class="stat-info"><span class="stat-icon">🕒</span><span class="stat-label">Server Time</span></div>
                <div class="stat-value" id="server-time-value">${escapeHtml(serverTime)}</div>
            </div>
            <div class="stat-card">
                <div class="stat-info"><span class="stat-icon">📦</span><span class="stat-label">Version</span></div>
                <div class="stat-value">v${escapeHtml(VERSION)}</div>
            </div>
        </div>



        <div class="footer">
            <div>${escapeHtml(BOT_NAME)} v${escapeHtml(VERSION)}</div>
            <div class="countdown">Updating in <span id="timer">5</span>s…</div>
        </div>
    </div>

    <script>
        function formatUptime(sec) {
            const d = Math.floor(sec / 86400);
            const h = Math.floor((sec % 86400) / 3600);
            const m = Math.floor((sec % 3600) / 60);
            const s = Math.floor(sec % 60);
            const parts = [];
            if (d > 0) parts.push(d + 'd');
            if (h > 0) parts.push(h + 'h');
            if (m > 0) parts.push(m + 'm');
            parts.push(s + 's');
            return parts.join(' ');
        }

        let bootTs = ${bootTimestamp};
        const timerEl = document.getElementById('timer');
        const uptimeEl = document.getElementById('uptime-value');
        const timeEl = document.getElementById('server-time-value');
        const sessionEl = document.getElementById('sessions-value');
        const botStatusEl = document.getElementById('bot-status-value');
        const pendingEl = document.getElementById('pending-value');
        let nextPoll = 5;

        function formatBotStatus(total, connected) {
            if (total === 0) return '<span class="status-pill offline">No Sessions</span>';
            if (connected === total) return '<span class="status-pill online">Online</span>';
            if (connected > 0) return '<span class="status-pill hb-degraded">Degraded</span>';
            return '<span class="status-pill offline">Offline</span>';
        }

        async function pollStatus() {
            try {
                const r = await fetch('/api/dashboard/status', { cache: 'no-store' });
                if (!r.ok) return;
                const d = await r.json();
                sessionEl.textContent = d.connected + ' / ' + d.total;
                botStatusEl.innerHTML = formatBotStatus(d.total, d.connected);
                pendingEl.textContent = d.pendingCount;
                uptimeEl.textContent = formatUptime(d.uptime);
                timeEl.textContent = new Date(d.serverTime).toLocaleString();
                bootTs = Date.now() - Math.floor(d.uptime * 1000);
            } catch (e) { /* keep last known state */ }
        }

        setInterval(() => {
            nextPoll--;
            timerEl.textContent = Math.max(nextPoll, 0);
            uptimeEl.textContent = formatUptime(Math.floor((Date.now() - bootTs) / 1000));
            timeEl.textContent = new Date().toLocaleString();
            if (nextPoll <= 0) {
                nextPoll = 5;
                if (!document.hidden) pollStatus();
            }
        }, 1000);

        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) nextPoll = 0;
        });
    </script>
</body>
</html>`);
}

const statusCard = (pairing) => {
    const meta = STATUS_META[pairing.status] || STATUS_META.idle;
    const phone = pairing.phone ? '+' + escapeHtml(pairing.phone) : 'N/A';
    const code = pairing.code || '';
    const generated = pairing.generatedTime ? new Date(pairing.generatedTime).toLocaleString() : 'N/A';
    const updated = pairing.lastUpdated ? new Date(pairing.lastUpdated).toLocaleString() : 'N/A';
    const reason = pairing.reason ? `<div class="pair-reason">${escapeHtml(pairing.reason)}</div>` : '';
    const codeBlock = code
        ? `<div class="code-container">
                <div class="code-label">PAIRING CODE</div>
                <div class="code-value" id="code-${escapeHtml(pairing.id)}">${escapeHtml(code)}</div>
                <button class="btn-copy" type="button" onclick="copyCode(this)" data-code="${escapeHtml(code)}">Copy code</button>
            </div>`
        : `<div class="code-container code-empty">
                <div class="code-label">PAIRING CODE</div>
                <div class="code-value code-na">—</div>
            </div>`;
    return `<article class="pair-card" data-session="${escapeHtml(pairing.id)}">
        <div class="pair-card-top">
            <div class="session-badge">Session: ${escapeHtml(pairing.id)}</div>
            <span class="status-badge ${meta.cls}" role="status">
                <span class="status-dot" aria-hidden="true"></span>${meta.label}
            </span>
        </div>
        <div class="phone-display">${phone}</div>
        ${codeBlock}
        ${reason}
        <div class="meta-grid">
            <div class="meta-item"><div class="meta-label">Generated</div><div class="meta-val">${escapeHtml(generated)}</div></div>
            <div class="meta-item"><div class="meta-label">Last Updated</div><div class="meta-val">${escapeHtml(updated)}</div></div>
        </div>
    </article>`;
};

function renderPairing(hub, req, res) {
    const token = String(req.query.token || '');
    const pairings = hub.getPairings();
    const cards = pairings.map(statusCard).join('');
    const empty = pairings.length === 0
        ? '<div class="empty-state" id="empty-state">No active pairing codes. Generate one above.</div>'
        : '';
    const shouldPoll = pairings.some(p => p.status === 'pending' || p.status === 'connecting');

    res.set('Cache-Control', 'no-store');
    res.send(`<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Link Device · ${escapeHtml(BOT_NAME)}</title>
    <style>${BASE_CSS}${PAIR_CSS}</style>
</head>
<body>
    <div class="container pair-page">
        ${brandMarkup(BOT_NAME, "Device pairing")}
        <div class="header"><p class="eyebrow">Workspace / Devices</p><h1>Link a <em>device.</em></h1><p class="subtitle">Generate a pairing code, then enter it in WhatsApp under Linked devices.</p></div>

        <div class="input-card">
            <label class="input-label" for="phone-input">Phone number with country code</label>
            <div class="input-wrapper">
                <span class="input-prefix">+</span>
                <input type="text" id="phone-input" class="phone-input" placeholder="919876543210" inputmode="numeric" />
            </div>
            <button id="generate-btn" class="btn-generate" onclick="handleGenerate()">Generate pairing code <span aria-hidden="true">↗</span></button>
            <div class="pair-loader" aria-hidden="true"><i style="--i:0"></i><i style="--i:1"></i><i style="--i:2"></i><i style="--i:3"></i><i style="--i:4"></i><i style="--i:5"></i></div>
            <div id="status-msg" class="status-msg" role="status"></div>
        </div>

        <div class="section-title" id="section-title" ${pairings.length ? '' : 'hidden'}>Pairing Codes</div>
        <div id="pair-cards" aria-live="polite">${cards}${empty}</div>

        <div class="actions">
            <a href="/" class="btn btn-primary">← Dashboard</a>
        </div>

        <div class="countdown" id="poll-indicator">Live updates every <span id="timer">2</span>s</div>
    </div>

    <script>
        let generating = false;
        const token = ${JSON.stringify(token)};

        const STATUS_META = {
            pending:    { label: 'PENDING',      cls: 'pending' },
            connecting: { label: 'CONNECTING',   cls: 'connecting' },
            connected:  { label: 'CONNECTED',    cls: 'connected' },
            failed:     { label: 'FAILED',       cls: 'failed' },
            expired:    { label: 'EXPIRED',      cls: 'expired' },
            closed:     { label: 'DISCONNECTED', cls: 'closed' },
            idle:       { label: 'DISCONNECTED', cls: 'closed' }
        };

        function esc(v) {
            return String(v == null ? '' : v).replace(/[&<>"']/g, function(c) {
                return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
            });
        }

        function digitHtml(code) { return Array.from(code).map(function(d,i){return '<span class="code-digit" style="--i:'+i+'">'+esc(d)+'</span>';}).join(''); }
        function cardHtml(v) {
            const meta = STATUS_META[v.status] || STATUS_META.idle;
            const phone = v.phone ? '+' + esc(v.phone) : 'N/A';
            const code = v.code || '';
            const genTime = v.generatedTime ? new Date(v.generatedTime).toLocaleString() : 'N/A';
            const lastUpd = v.lastUpdated ? new Date(v.lastUpdated).toLocaleString() : 'N/A';
            const reasonHtml = v.reason ? '<div class="pair-reason">' + esc(v.reason) + '</div>' : '';
            const codeBlock = code
                ? '<div class="code-container">' +
                      '<div class="code-label">PAIRING CODE</div>' +
                      '<div class="code-value" aria-label="' + esc(code) + '">' + digitHtml(code) + '</div>' +
                      '<button class="btn-copy" type="button" onclick="copyCode(this)" data-code="' + esc(code) + '">Copy code</button>' +
                  '</div>'
                : '<div class="code-container code-empty">' +
                      '<div class="code-label">PAIRING CODE</div>' +
                      '<div class="code-value code-na">—</div>' +
                  '</div>';
            return '<article class="pair-card" data-session="' + esc(v.id) + '">' +
                '<div class="pair-card-top">' +
                    '<div class="session-badge">Session: ' + esc(v.id) + '</div>' +
                    '<span class="status-badge ' + meta.cls + '" role="status">' +
                        '<span class="status-dot" aria-hidden="true"></span>' + meta.label +
                    '</span>' +
                '</div>' +
                '<div class="phone-display">' + phone + '</div>' +
                codeBlock + reasonHtml +
                '<div class="meta-grid">' +
                    '<div class="meta-item"><div class="meta-label">Generated</div><div class="meta-val">' + genTime + '</div></div>' +
                    '<div class="meta-item"><div class="meta-label">Last Updated</div><div class="meta-val">' + lastUpd + '</div></div>' +
                '</div>' +
            '</article>';
        }

        function renderPairings(pairings) {
            const container = document.getElementById('pair-cards');
            const title = document.getElementById('section-title');
            if (pairings.length === 0) {
                container.innerHTML = '<div class="empty-state">No active pairing codes. Generate one above.</div>';
                title.hidden = true;
                return;
            }
            const oldCodes = new Map(Array.from(container.querySelectorAll('.pair-card')).map(function(card){return [card.dataset.session,card.querySelector('.btn-copy')?.dataset.code || ''];}));
            container.innerHTML = pairings.map(cardHtml).join('');
            for (const card of container.querySelectorAll('.pair-card')) { const code=card.querySelector('.btn-copy')?.dataset.code; if(code && oldCodes.get(card.dataset.session)!==code)card.querySelector('.code-container').classList.add('code-new'); }
            title.hidden = false;
        }

        const POLL_MS = 2000;
        let pollTimer = null;
        let countdown = Math.ceil(POLL_MS / 1000);
        let wantPolling = ${shouldPoll ? 'true' : 'false'};
        const indicator = document.getElementById('poll-indicator');

        async function fetchPairings() {
            const r = await fetch('/api/pair/status?token=' + encodeURIComponent(token), { cache: 'no-store' });
            if (!r.ok) throw new Error('status ' + r.status);
            return (await r.json()).pairings || [];
        }

        function scheduleNext(ms) {
            clearTimeout(pollTimer);
            countdown = Math.ceil(ms / 1000);
            pollTimer = setTimeout(pollTick, ms);
        }

        async function pollTick() {
            if (!wantPolling) return;
            if (document.hidden) { clearTimeout(pollTimer); pollTimer = null; return; }
            try {
                const pairings = await fetchPairings();
                renderPairings(pairings);
                const inFlight = pairings.some(function(p) { return p.status === 'pending' || p.status === 'connecting'; });
                if (inFlight) scheduleNext(POLL_MS);
                else stopPolling();
            } catch (e) {
                scheduleNext(5000);
            }
        }

        function stopPolling() {
            wantPolling = false;
            clearTimeout(pollTimer);
            pollTimer = null;
            indicator.innerHTML = 'Status is final — <a href="#" onclick="resumePolling();return false;">check again</a>';
        }

        function resumePolling() {
            wantPolling = true;
            indicator.innerHTML = 'Updating in <span id="timer">' + Math.ceil(POLL_MS / 1000) + '</span>s…';
            scheduleNext(POLL_MS);
        }

        document.addEventListener('visibilitychange', function() {
            if (document.hidden) { clearTimeout(pollTimer); pollTimer = null; }
            else if (wantPolling && !pollTimer) { resumePolling(); }
        });

        setInterval(function() {
            if (!pollTimer || document.hidden) return;
            countdown--;
            const t = document.getElementById('timer');
            if (t) t.textContent = Math.max(countdown, 0);
        }, 1000);

        if (wantPolling) scheduleNext(POLL_MS); else stopPolling();

        async function handleGenerate() {
            if (generating) return;
            const input = document.getElementById('phone-input');
            const btn = document.getElementById('generate-btn');
            const msg = document.getElementById('status-msg');
            const phone = input.value.replace(/\\D/g, '');
            if (!phone || phone.length < 10) {
                msg.className = 'status-msg error';
                msg.textContent = 'Invalid phone number. Enter it with the country code.';
                return;
            }
            generating = true;
            btn.disabled = true;
            btn.textContent = 'Generating…';
            btn.closest('.input-card').classList.add('is-generating');
            msg.className = 'status-msg';
            msg.textContent = '';
            try {
                const res = await fetch('/api/pair/generate?phone=' + phone + '&token=' + encodeURIComponent(token));
                const data = await res.json();
                if (data.success) {
                    msg.className = 'status-msg success';
                    msg.textContent = 'Pairing requested — the code will appear below.';
                    resumePolling();
                } else {
                    msg.className = 'status-msg error';
                    msg.textContent = data.error || 'Generation failed';
                }
            } catch (e) {
                msg.className = 'status-msg error';
                msg.textContent = 'Network error. Please try again.';
            } finally {
                generating = false;
                btn.disabled = false;
                btn.textContent = 'Generate pairing code ↗';
                btn.closest('.input-card').classList.remove('is-generating');
            }
        }

        async function copyCode(btn) {
            const code = btn.getAttribute('data-code') || '';
            try { await navigator.clipboard.writeText(code); } catch { btn.textContent='Copy unavailable'; return; }
            const oldText = btn.textContent;
            btn.textContent = 'Copied';
            btn.style.color = '#34D399';
            btn.style.borderColor = '#34D399';
            setTimeout(function() {
                btn.textContent = oldText;
                btn.style.color = '';
                btn.style.borderColor = '';
            }, 2000);
        }
    </script>
</body>
</html>`);
}

function probe(command, args, timeout, match = null) {
    return new Promise(resolve => {
        let child;
        try {
            child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
        } catch {
            resolve(false);
            return;
        }
        let output = '';
        let done = false;
        const finish = (ok) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            resolve(Boolean(ok));
        };
        const timer = setTimeout(() => {
            try { child.kill('SIGKILL'); } catch { /* ignore */ }
            finish(false);
        }, timeout);
        child.stdout.on('data', data => { if (output.length < 8192) output += data; });
        child.once('error', () => finish(false));
        child.once('close', code => finish(code === 0 && (!match || match.test(output))));
    });
}

const WORKER_IMPORT_PROBE = [
    'import sys',
    'try:',
    '    import pymupdf, PIL, docx, pyzipper',
    '    print("deps-ok")',
    'except Exception:',
    '    sys.exit(1)'
].join('\n');

let healthCache = { at: 0, value: null };
let healthRefresh;

export async function probeHealth() {
    const cached = healthCache.value;
    const healthy = cached?.worker.dependencies;
    const cacheMs = healthy ? 60_000 : 10_000;
    if (cached && Date.now() - healthCache.at < cacheMs) return cached;
    healthRefresh ??= refreshHealth().finally(() => { healthRefresh = null; });
    return healthy ? cached : healthRefresh;
}

async function refreshHealth() {
    const python = pythonExecutable();
    const importTimeout = lowResourceMode ? 15_000 : 5_000;
    const dependencies = await probe(python, ['-B', '-c', WORKER_IMPORT_PROBE], importTimeout, /deps-ok/);
    const value = {
        worker: { interpreterResolved: Boolean(python), dependencies },
        tools: {
            ffmpeg: HAS_FFMPEG,
            ytDlp: Boolean(YTDLP_PATH && fs.existsSync(YTDLP_PATH)),
            office: await probe(process.env.SOFFICE_PATH || 'soffice', ['--version'], 2500),
            tesseract: await probe('tesseract', ['--version'], 2500)
        }
    };
    healthCache = { at: Date.now(), value };
    return value;
}

function startWebServer(hub) {
    const app = express();
    app.disable('x-powered-by');

    app.get('/healthz', async (req, res) => {
        const info = await probeHealth();
        const connected = hub.getOnline().length;
        const ready = info.worker.dependencies;
        res.status(ready ? 200 : 503).json({
            status: ready ? 'ok' : 'degraded',
            uptime: process.uptime(),
            timestamp: Date.now(),
            sessions: { total: hub.getAll().length, connected },
            worker: info.worker,
            tools: info.tools
        });
    });

    app.get('/api/dashboard/status', (req, res) => {
        const sessions = hub.getAll();
        const connected = sessions.filter(session => session.online).length;
        res.json({
            total: sessions.length,
            connected,
            pendingCount: hub.getPairings().filter(pairing => pairing.status === 'pending').length,
            uptime: process.uptime(),
            serverTime: Date.now(),
            sessions: sessions.map(session => ({
                id: session.id,
                number: session.self ? numberFromJid(session.self) : session.phone || null,
                online: Boolean(session.online),
                pairingStatus: session.pairingStatus || 'idle'
            }))
        });
    });

    app.get('/api/pair/generate', requirePairToken, async (req, res) => {
        const phone = String(req.query.phone || '').replace(/\D/g, '');
        if (phone.length < 10 || phone.length > 15) {
            res.json({ success: false, error: 'Invalid phone number. Enter 10–15 digits including the country code.' });
            return;
        }
        if (hub.getAll().length >= 10) {
            res.json({ success: false, error: 'Session limit reached (10).' });
            return;
        }
        try {
            const session = await hub.link(phone);
            res.json({ success: true, sessionId: session.id });
        } catch (e) {
            res.json({ success: false, error: e.message });
        }
    });

    app.get('/api/pair/status', requirePairToken, (req, res) => {
        const pairings = hub.getPairings();
        res.json({
            pairings,
            pending: pairings.filter(pairing => pairing.status === 'pending'),
            connected: pairings.filter(pairing => pairing.status === 'connected'),
            failed: pairings.filter(pairing => ['failed', 'expired', 'closed', 'error'].includes(pairing.status)),
            serverTime: Date.now()
        });
    });

    app.get('/', (req, res) => renderDashboard(hub, req, res));
    app.get('/pair', requirePairToken, (req, res) => renderPairing(hub, req, res));

    app.use((req, res) => res.status(404).send('Not found'));

    app.use((err, req, res, next) => {
        logger.error(`[web] ${err.message}`);
        if (res.headersSent) return next(err);
        res.status(500).send('Internal server error');
    });

    return new Promise(resolve => {
        const server = app.listen(PORT, () => {
            logger.info(`[web] dashboard running at http://localhost:${PORT}`);
            resolve(server);
        });
    });
}

// ─── module: index.js ───────────────────────────────────────
process.on('uncaughtException', (error) => {
    const message = error?.message || String(error);
    if (
        message.includes('Unsupported state or unable to authenticate') ||
        message.includes('aesDecryptGCM') ||
        message.includes('decodeFrame') ||
        message.includes('noise-handler')
    ) {
        logger.warn('WhatsApp crypto decrypt error (socket will reconnect)');
        return;
    }
    logger.error(`Uncaught exception: ${message}`);
});

process.on('unhandledRejection', (reason) => {
    logger.warn(`Unhandled rejection: ${reason?.message || reason}`);
});

async function main() {
    ensureRuntimeDirs();
    try { await cleanupOrphanedJobs(DATA_DIR, TMP_DIR); }
    catch (e) { logger.warn(`Could not clean orphaned job files: ${e.message}`); }
    ensureOwnerFromEnv(process.env.OWNER_NUMBER);

    if (!HAS_YTDLP) {
        logger.info('yt-dlp not found — attempting automatic download');
        try {
            await ensureYtDlp();
        } catch (e) {
            logger.warn(`yt-dlp download failed: ${e.message}. Media commands will not work.`);
        }
    }

    const hub = new Hub();
    await hub.boot();
    checkConfiguredYouTubeSession({testDownload:env.YOUTUBE_STARTUP_PROBE === '1'})
        .catch(()=>logger.warn('[music] YouTube session probe could not run'));

    const server = await startWebServer(hub);

    console.log(`
  ◈  ${BOT_NAME} v${VERSION}
  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  Prefix      : ${PREFIX}
  Dashboard   : http://localhost:${PORT}
  Pairing     : /pair?token=<PAIR_TOKEN>
  Sessions    : ${hub.getAll().length} linked
  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
`);

    let shuttingDown = false;
    const shutdown = async (signal) => {
        if (shuttingDown) return;
        shuttingDown = true;
        logger.info(`${signal} received — shutting down`);
        const force = setTimeout(() => process.exit(0), 8000);
        force.unref?.();
        try {
            server.close();
            await hub.shutdown();
        } finally {
            process.exit(0);
        }
    };

    process.once('SIGINT', () => shutdown('SIGINT'));
    process.once('SIGTERM', () => shutdown('SIGTERM'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main().catch((error) => {
    logger.error(`Fatal startup error: ${error.message}`);
    process.exit(1);
});
