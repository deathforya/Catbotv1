import fs from 'node:fs/promises';
import { createWriteStream, existsSync } from 'node:fs';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { downloadMediaMessage } from '@whiskeysockets/baileys';
import { mediaOf } from './media.js';
import { fileTypeFromFile } from 'file-type';

const limit = 32 * 1024 * 1024;
const localPython = fileURLToPath(new URL(process.platform==='win32'?'../.venv/Scripts/python.exe':'../.venv/bin/python',import.meta.url));
const worker = fileURLToPath(new URL('../workers/main.py',import.meta.url));
const active = new Set();
const uploads = new Set();
const directories = new Set();
export const lowResourceMode = process.env.CATBOT_LOW_RESOURCE === '1' ||
    (process.env.CATBOT_LOW_RESOURCE !== '0' && Boolean(process.env.RENDER));
let processingActive = false;

export function acquireProcessingSlot() {
    if (!lowResourceMode) return () => {};
    if (processingActive) return null;
    processingActive = true;
    return () => { processingActive = false; };
}

export const pythonExecutable = () => process.env.UTILITY_PYTHON ||
    (existsSync(localPython) ? localPython : null) ||
    (process.platform === 'win32' ? 'python' : 'python3');
const budget = {
    UTILITY_MEMORY_MB: process.env.UTILITY_MEMORY_MB || (lowResourceMode ? '448' : '1536'),
    UTILITY_MAX_PIXELS: process.env.UTILITY_MAX_PIXELS || (lowResourceMode ? '8000000' : '20000000'),
    UTILITY_MAX_PAGE_PIXELS: process.env.UTILITY_MAX_PAGE_PIXELS || (lowResourceMode ? '4000000' : '12000000')
};
const maxUtilityJobs = Math.max(1, Number(process.env.UTILITY_MAX_JOBS) || (lowResourceMode ? 1 : 2));
export const utilityConcurrencyLimit = maxUtilityJobs;
export const problem = publicMessage => Object.assign(new Error(publicMessage),{publicMessage});
const canonical = ext => ({jpeg:'jpg',heif:'heic',m4v:'mp4',oga:'ogg',opus:'ogg',tgz:'gz',aif:'aiff'}[ext] || ext);
const acceptedMimes = {
    zip:['application/x-zip-compressed'],rar:['application/x-rar-compressed','application/vnd.rar'],
    gz:['application/x-gzip'],wav:['audio/wave','audio/x-wav'],m4a:['audio/mp4','audio/x-m4a'],
    mp4:['video/quicktime','audio/mp4'],mov:['video/mp4'],aac:['audio/x-hx-aac-adts'],
    mkv:['video/matroska'],heic:['image/heif','image/heic-sequence','image/heif-sequence']
};
function checkMediaLocation(node) {
    if (node.directPath && (!node.directPath.startsWith('/') || /[\\\r\n]/.test(node.directPath)))
        throw problem('Invalid WhatsApp media location.');
    if (!node.url) return;
    const url = new URL(node.url);
    if (url.protocol!=='https:' || url.username || url.password || url.port ||
        !/(^|\.)(whatsapp\.(net|com)|fbcdn\.net)$/.test(url.hostname))
        throw problem('Upload the file directly through WhatsApp.');
}

async function openStream(raw,readMedia,signal) {
    signal.throwIfAborted();
    let abort;
    const timeout = new Promise((_,reject)=>{
        abort = () => reject(problem('Upload timed out or was cancelled.'));
        signal.addEventListener('abort',abort,{once:true});
    });
    try {
        return await Promise.race([timeout,readMedia(raw,'stream',{}).then(stream=>{
            if (signal.aborted) { stream.destroy(); signal.throwIfAborted(); }
            return stream;
        })]);
    } finally { signal.removeEventListener('abort',abort); }
}
export async function receiveFile(ctx,s,readMedia = downloadMediaMessage) {
    if (uploads.size>=4 || (!s.dir && directories.size>=12)) throw problem('Upload slots are busy. Try again shortly.');
    const source = [ctx.raw,ctx.getQuoted()].filter(Boolean).map(raw=>{
        return {raw,node:mediaOf(raw,['document','image','video','audio','sticker'])?.node};
    }).find(x=>x.node);
    if (!source) throw problem('Upload a file or reply to one.');
    const {raw,node} = source;
    checkMediaLocation(node);
    const used = s.files.reduce((sum,f)=>sum+f.size,0);
    const max = Math.min(limit,2*limit-used);
    const fileLimit = s.op.key==='JOIN'?32:12;
    if (s.files.length>=fileLimit || Number(node.fileLength)>max) throw problem('Limit reached. Use up to '+fileLimit+' files, 32 MiB each and 64 MiB total.');
    uploads.add(s);
    let dest;
    try {
        if (!s.dir) {
            s.dir = await fs.mkdtemp(path.join(os.tmpdir(),'catbot-job-'));
            directories.add(s.dir);
        }
        const signal = AbortSignal.any([s.controller.signal,AbortSignal.timeout(90_000)]);
        signal.throwIfAborted();
        dest = path.join(s.dir,'input-'+s.files.length);
        const stream = await openStream(raw,readMedia,signal);
        let size = 0;
        await pipeline(stream,new Transform({transform(chunk,enc,cb) {
            size+=chunk.length;
            cb(size>max?problem('Upload exceeds the size limit.'):null,chunk);
        }}),createWriteStream(dest,{flags:'wx',mode:0o600}),{signal});
        if (!size) throw problem('The uploaded file is empty.');
        const name = String(node.fileName || '').normalize('NFC');
        const given = path.extname(name).slice(1).toLowerCase();
        const part = s.op.accepts.includes('part');
        const any = s.op.accepts.includes('any');
        const type = part ? null : await fileTypeFromFile(dest);
        const mime = (node.mimetype || '').split(';')[0].toLowerCase();
        const ext = type?.ext==='mp4' && (given==='m4a' || mime==='audio/mp4') ? 'm4a' : canonical(type?.ext);
        if (part && !/^\d{3}$/.test(given)) throw problem('Use consecutively numbered parts ending in .001, .002 and so on.');
        if (!part && !any && (!ext || !s.op.accepts.map(canonical).includes(ext)))
            throw problem('The file content does not match a supported input format.');
        if (!part && type && given && canonical(given)!==ext && !(given==='m4a' && ext==='mp4'))
            throw problem('The filename extension does not match the file content.');
        if (!part && type && mime && mime!=='application/octet-stream' && mime!==type.mime &&
            !(acceptedMimes[ext]||[]).includes(mime)) throw problem('The declared media type does not match the file.');
        const safe = name.split(/[\\/]/).pop().replace(/[^\p{L}\p{N}_. -]/gu,'_').slice(-100);
        const file = 'input-'+s.files.length+'.'+(part?'part':ext || 'bin');
        await fs.rename(dest,path.join(s.dir,file));
        dest = null;
        s.files.push({file,name:safe || 'file-'+(s.files.length+1)+'.'+(ext||'bin'),size});
    } finally {
        if (dest) await fs.rm(dest,{force:true}).catch(()=>{});
        uploads.delete(s);
        if (s.controller.signal.aborted) await discardFiles(s);
    }
}
export async function discardFiles(s) {
    if (!s.dir || uploads.has(s)) return;
    const dir = s.dir;
    await fs.rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100});
    directories.delete(dir);
    s.dir = null;
}
export async function cleanupOrphanedJobs(dataDir, tmpDir) {
    const roots = [
        [os.tmpdir(), /^catbot-job-[a-z0-9_-]+$/, 60 * 60_000],
        [dataDir, /^music_\d+_[a-z0-9]+$/, 2 * 60 * 60_000],
        [path.join(dataDir, 'tmp'), /^dl_\d+_[a-z0-9]+$/, 60 * 60_000],
        [tmpDir, /^tts_\d+$/, 60 * 60_000]
    ];
    const now = Date.now();
    let removed = 0;
    for (const [rootDir, pattern, maxAge] of roots) {
        let entries;
        try { entries = await fs.readdir(rootDir, { withFileTypes: true }); }
        catch { continue; }
        for (const entry of entries) {
            if (!entry.isDirectory() || !pattern.test(entry.name)) continue;
            const full = path.join(rootDir, entry.name);
            if (directories.has(full)) continue;
            try {
                const stat = await fs.stat(full);
                if (now - stat.mtimeMs < maxAge) continue;
                await fs.rm(full, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
                removed++;
            } catch { /* cleanup must never stop startup */ }
        }
    }
    if (removed) console.warn(`[cleanup] removed ${removed} orphaned Catbot job director${removed === 1 ? 'y' : 'ies'}.`);
    return removed;
}

export function invokeWorker(dir,request,signal,timeout=120_000) {
    return new Promise((resolve,reject)=>{
        signal.throwIfAborted();
        const child = spawn(pythonExecutable(),
            ['-B',worker],{cwd:dir,windowsHide:true,detached:process.platform!=='win32',
                env:{...Object.fromEntries(Object.entries(process.env).filter(([name])=>
                    /^(path|systemroot|windir|lang|lc_all|ld_library_path|libarchive|tessdata_prefix|soffice_path|pythonpath|virtual_env)$/i.test(name))),
                    ...budget, HOME:dir,USERPROFILE:dir,TMPDIR:dir,TEMP:dir,TMP:dir,OMP_THREAD_LIMIT:'1',OPENBLAS_NUM_THREADS:'1'},
                stdio:['pipe','pipe','ignore']});
        let output = '', stopped = false;
        const stop = ()=>{
            stopped = true;
            if (!child.pid) return;
            if (process.platform==='win32') spawn('taskkill.exe',['/pid',String(child.pid),'/t','/f'],{windowsHide:true,stdio:'ignore'}).on('error',()=>child.kill());
            else { try { process.kill(-child.pid,'SIGKILL'); } catch {} }
        };
        const timer = setTimeout(stop,timeout);
        signal.addEventListener('abort',stop,{once:true});
        child.stdout.on('data',data=>{ if (output.length<16_384) output+=data; else stop(); });
        child.stdin.on('error',()=>{});
        child.stdin.end(JSON.stringify(request));
        child.once('error',()=>reject(problem('The local Python worker is unavailable.')));
        child.once('close',code=>{
            clearTimeout(timer);
            signal.removeEventListener('abort',stop);
            if (stopped) return reject(problem('Processing timed out or was cancelled.'));
            try {
                const result = JSON.parse(output);
                if (code || result.error) {
                    console.warn('[utility]',request.category,request.key,result.kind || 'worker failed');
                    reject(problem(result.error || 'Could not process this input.'));
                } else resolve(result.outputs);
            } catch { reject(problem('The worker stopped before completing this job.')); }
        });
    });
}
export async function runUtility(ctx,s,ffmpeg,override) {
    const user = (ctx.bot?.id || '') + '/' + ctx.sender;
    if (active.has(user)) throw problem('Finish your current processing job before starting another.');
    if (active.size>=maxUtilityJobs) throw problem('The processing slot is busy. Try again shortly.');
    const release = acquireProcessingSlot();
    if (!release) throw problem('The processing slot is busy. Try again shortly.');
    active.add(user);
    try {
        const names = await invokeWorker(s.dir,{category:s.op.category,key:override || s.op.key,
            files:s.files,options:s.options,ffmpeg},s.controller.signal);
        if (!Array.isArray(names) || !names.length || names.length>32) throw problem('No usable output was produced.');
        let size = 0;
        for (const name of names) {
            if (!/^[a-zA-Z0-9_.-]+$/.test(name) || !name.startsWith('result')) throw problem('Invalid output.');
            const file = path.join(s.dir,name);
            const st = await fs.lstat(file);
            size+=st.size;
            if (!st.isFile() || !st.size || st.size>limit || size>limit*2) throw problem('Output exceeds the delivery limit or is empty.');
        }
        for (const fileName of names) {
            s.controller.signal.throwIfAborted();
            const ext = path.extname(fileName).slice(1);
            const mimetype = ({pdf:'application/pdf',zip:'application/zip',png:'image/png',jpg:'image/jpeg',txt:'text/plain',
                mp4:'video/mp4',mp3:'audio/mpeg',gif:'image/gif',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'})[ext] || 'application/octet-stream';
            const sent = await ctx.sock.sendMessage(ctx.chat,{document:{url:path.join(s.dir,fileName)},fileName,mimetype});
            ctx.bot._trackSent(sent?.key?.id);
        }
    } finally {
        active.delete(user);
        release();
    }
}
