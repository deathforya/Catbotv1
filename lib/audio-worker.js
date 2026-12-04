import { createHash, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';

const videoIdPattern = /^[\w-]{11}$/;
const audioExts = new Set(['.mp3','.m4a','.aac','.ogg','.opus','.wav']);
const maxBytes = 64 * 1024 * 1024;
const audioPath = '/audio';
const hash = value => createHash('sha256').update(value).digest();

export function mountAudioWorker(app,{token,download,makeJob,cleanup,log=console.warn}) {
    const expected = hash('Bearer '+token);
    let busy = false;
    app.get('/healthz',(_req,res)=>res.sendStatus(200));
    app.get(audioPath,async(req,res)=>{
        if (!timingSafeEqual(hash(req.get('authorization') || ''),expected)) return res.sendStatus(401);
        const videoId = req.query.id;
        if (typeof videoId !== 'string' || !videoIdPattern.test(videoId)) return res.sendStatus(400);
        if (busy) return res.sendStatus(503);
        busy = true;
        let dir;
        try {
            dir = makeJob();
            const media = await download(videoId,dir);
            if (!audioExts.has(media.ext) || media.size <= 0 || media.size > maxBytes) return res.sendStatus(422);
            const headerValue = value => encodeURIComponent(Array.from(String(value || '')).slice(0,150).join(''));
            res.set({
                'Cache-Control':'no-store',
                'Content-Type':'application/octet-stream',
                'Content-Length':String(media.size),
                'X-Audio-Extension':media.ext,
                'X-Audio-Title':headerValue(media.metadata?.title),
                'X-Audio-Artist':headerValue(media.metadata?.uploader || media.metadata?.channel)
            });
            await pipeline(createReadStream(media.filePath),res,{signal:AbortSignal.timeout(45_000)});
        } catch (error) {
            log('[audio worker] '+(error.reason || error.code || error.name));
            if (!res.headersSent && !res.destroyed) res.sendStatus(502);
        } finally {
            try { if (dir) cleanup(dir); }
            finally { busy = false; }
        }
    });
}

export async function fetchWorkerAudio(baseUrl,token,videoId,output) {
    if (!baseUrl || !token || token.length < 32 || !videoIdPattern.test(videoId)) return null;
    let filePath;
    try {
        const url = new URL(audioPath,baseUrl);
        if (url.protocol !== 'https:' || url.username || url.password) return null;
        url.searchParams.set('id',videoId);
        const signal = AbortSignal.timeout(105_000);
        const response = await fetch(url,{
            headers:{authorization:'Bearer '+token},redirect:'error',signal
        });
        const ext = response.headers.get('x-audio-extension');
        const size = Number(response.headers.get('content-length'));
        if (!response.ok || !response.body || !audioExts.has(ext) || response.headers.get('content-type') !== 'application/octet-stream' ||
            !Number.isSafeInteger(size) || size <= 0 || size > maxBytes) {
            await response.body?.cancel();
            return null;
        }
        const metadata = {
            title:decodeURIComponent(response.headers.get('x-audio-title') || '').slice(0,200),
            uploader:decodeURIComponent(response.headers.get('x-audio-artist') || '').slice(0,200)
        };
        filePath = output+ext;
        let received = 0;
        await pipeline(response.body,async function* (chunks) {
            for await (const chunk of chunks) {
                received += chunk.length;
                if (received > size) throw new Error('Audio exceeds its declared size.');
                yield chunk;
            }
        },createWriteStream(filePath,{flags:'wx'}),{signal});
        if (received !== size) throw new Error('Incomplete audio download.');
        return {filePath,ext,size,metadata};
    } catch {
        if (filePath) await rm(filePath,{force:true}).catch(()=>{});
        return null;
    }
}
