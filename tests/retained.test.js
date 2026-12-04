import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCanvas } from 'canvas';
import { encryptedStream } from '@whiskeysockets/baileys';
import { EdgeTTS } from '@andresaya/edge-tts';
import ffmpegStatic from 'ffmpeg-static';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'catbot-retained-'));
process.env.DATA_DIR=root;
process.env.PAIR_TOKEN='test-fixture';
const {registry}=await import('../Catbotv1.js');
after(()=>fs.rmSync(root,{recursive:true,force:true}));
const ffmpeg=process.env.FFMPEG_PATH || ffmpegStatic;
const audio=cp.execFileSync(ffmpeg,['-v','error','-f','lavfi','-i','sine=frequency=440','-t','0.3','-f','mp3','pipe:1']);
const video=cp.execFileSync(ffmpeg,['-v','error','-f','lavfi','-i','color=c=blue:s=64x64','-t','0.3','-c:v','libx264','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1']);
function context() {
    const delivered=[], replies=[];
    return {chat:'fixture@s.whatsapp.net',sender:'fixture@s.whatsapp.net',raw:{key:{},message:{}},
        react:async()=>{},getQuoted:()=>null,reply:async t=>replies.push(t),bot:{send:async()=>{}},
        sock:{sendMessage:async(j,body)=>{
            const data=body.audio || body.video || body.document || body.sticker || body.image;
            delivered.push({body,bytes:data?.url?fs.readFileSync(data.url):data});
        }},replies,delivered};
}

test('image and video stickers, sticker to PNG, and voice-note encoding',async t=>{
    const c=context();
    async function media(kind,bytes,command) {
        const encrypted=await encryptedStream(bytes,kind);
        const payload=fs.readFileSync(encrypted.encFilePath);
        fs.unlinkSync(encrypted.encFilePath);
        const fetch=t.mock.method(globalThis,'fetch',async()=>new Response(payload));
        try{
            c.raw.message={[kind+'Message']:{mediaKey:encrypted.mediaKey,url:'https://mmg.whatsapp.net/fixture'}};
            await registry.resolve(command).run(c);
        }finally{fetch.mock.restore();}
        return c.delivered.at(-1)?.bytes;
    }
    const sticker=await media('image',createCanvas(64,64).toBuffer('image/png'),'sticker');
    assert.equal(sticker?.toString('ascii',8,12),'WEBP',c.replies.join(' '));
    const png=await media('sticker',sticker,'toimg');
    assert.equal(png?.toString('ascii',1,4),'PNG');
    const animated=await media('video',video,'sticker');
    assert.equal(animated?.toString('ascii',8,12),'WEBP');
    t.mock.method(EdgeTTS.prototype,'synthesize',async()=>{});
    t.mock.method(EdgeTTS.prototype,'toBuffer',async()=>audio);
    c.argText='Voice note fixture'; c.args=c.argText.split(' ');
    await registry.resolve('tts').run(c);
    assert.equal(c.delivered.at(-1)?.bytes.toString('ascii',0,4),'OggS');
});

test('music engine produces audio, video and playlist ZIPs from provider fixtures and cleans jobs',async t=>{
    const title='Summer Fixture',artist='Fixture Artist';
    const track={title,artists:[{name:artist}],subtitle:artist,duration:60000};
    const entry={id:'fixture0001',title,uploader:artist,duration:60};
    const muxed=cp.execFileSync(ffmpeg,['-v','error','-f','lavfi','-i','color=c=blue:s=64x64',
        '-f','lavfi','-i','sine=frequency=440','-t','0.3','-c:v','libx264','-c:a','aac',
        '-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1']);
    t.mock.method(globalThis,'fetch',async url=>{
        const host=new URL(url).hostname;
        if(host==='itunes.apple.com') return Response.json({results:[]});
        if(host==='open.spotify.com') {
            const entity={...track,name:'Fixture playlist',trackList:[track]};
            return new Response('<script id="__NEXT_DATA__">'+JSON.stringify({props:{pageProps:{state:{data:{entity}}}}})+'</script>');
        }
        assert.equal(host,'music.apple.com');
        const sections=[{itemKind:'songDetailHeader',items:[{title,artists:artist}]},
            {itemKind:'containerDetailHeaderLockup',items:[{title:'Fixture playlist'}]},
            {itemKind:'trackLockup',items:[{title,artistName:artist,duration:60000}]}];
        return new Response('<script id="serialized-server-data">'+JSON.stringify({data:[{data:{sections}}]})+'</script>');
    });
    const original=cp.spawn;
    let blocked=false;
    let downloadAttempts=0;
    let lookups=0;
    const stub=t.mock.method(cp,'spawn',(bin,args,opts)=>{
        if(!String(bin).includes('yt-dlp')) return original(bin,args,opts);
        const child=new EventEmitter();
        child.stdout=new PassThrough(); child.stderr=new PassThrough();
        queueMicrotask(()=>{
            if(args.includes('--dump-json')) {
                lookups++;
                child.stdout.write(JSON.stringify(entry)+'\n');
            }
            else {
                downloadAttempts++;
                if (blocked) {
                    child.stderr.end("ERROR: Sign in to confirm you're not a bot\n");
                    child.stdout.end();child.emit('close',1,null);
                    return;
                }
                const isVideo=args.includes('--merge-output-format');
                const isMuxed=!isVideo && args.at(-1).endsWith('fixture0002');
                const dest=args[args.indexOf('-o')+1].replace('%(ext)s',isVideo||isMuxed?'mp4':'mp3');
                fs.writeFileSync(dest,isMuxed?muxed:isVideo?video:audio);
                if (args.includes('--print')) {
                    child.stdout.write(isVideo ? 'CATBOT_VIDEO:'+JSON.stringify(title)+'\n' :
                        'CATBOT_TRACK:'+JSON.stringify(isMuxed?{...entry,acodec:'mp4a.40.2'}:entry)+'\n');
                }
            }
            child.stdout.end();child.stderr.end();child.emit('close',0,null);
        });
        return child;
    });
    syncBuiltinESMExports();
    try{
        const search=context();
        search.argText=title;
        search.bot.menu={showTrackResults:async(_ctx,tracks)=>{search.tracks=tracks;}};
        await registry.resolve('play').run(search);
        assert.deepEqual(search.tracks,[entry]);
        assert.equal(lookups,1);
        assert.equal(downloadAttempts,0);
        assert.equal(search.delivered.length,0);

        const videoChoice=context();
        videoChoice.argText='https://youtu.be/fixture0001';
        videoChoice.bot.menu={showVideoQuality:async(_ctx,url)=>{videoChoice.choice=url;}};
        await registry.resolve('video').run(videoChoice);
        assert.equal(videoChoice.choice,videoChoice.argText);
        assert.equal(lookups,1);
        assert.equal(downloadAttempts,0);

        for(const [cmd,input,kind] of [
            ['play','https://youtu.be/fixture0001','audio'],['video','720p https://youtu.be/fixture0001','video'],
            ['play','https://www.youtube.com/watch?v=fixture0001&list=RDfixture0001','audio'],
            ['play','https://open.spotify.com/track/example','audio'],['play','https://open.spotify.com/playlist/example','document'],
            ['play','https://music.apple.com/us/song/example/1','audio'],['play','https://music.apple.com/us/playlist/example/pl.1','document']
        ]){
            const c=context();c.argText=input;c.args=[input];
            const lookupsBefore=lookups;
            const attemptsBefore=downloadAttempts;
            await registry.resolve(cmd).run(c);
            const sent=c.delivered.at(-1);
            assert.ok(sent?.body[kind],input+' '+c.replies.join(' '));
            if(kind==='document') assert.equal(sent.bytes.toString('ascii',0,2),'PK');
            else assert.deepEqual(sent.bytes,kind==='audio'?audio:video);
            if (cmd==='play' && kind==='audio') assert.ok(c.replies.some(reply=>reply.includes(title)));
            if (cmd==='play' && /youtu\.be|youtube\.com/.test(input)) assert.equal(lookups,lookupsBefore);
            if (cmd==='video') {
                const [,args]=stub.mock.calls.at(-1).arguments;
                assert.equal(args[args.indexOf('-f')+1],'bestvideo[height<=720]+bestaudio/best[height<=720]');
                assert.equal(lookups,lookupsBefore);
                assert.equal(downloadAttempts-attemptsBefore,1);
                assert.ok(sent.body.caption.includes(title));
            }
            if (cmd==='play' && input==='https://youtu.be/fixture0001') {
                const [,args]=stub.mock.calls.at(-1).arguments;
                assert.equal(args[args.indexOf('-f')+1],'bestaudio/best[acodec!=none]');
            }
            assert.equal(fs.readdirSync(root).some(n=>n.startsWith('music_')),false);
        }
        const combined=context();
        combined.argText='https://youtu.be/fixture0002';
        const beforeMuxed=downloadAttempts;
        await registry.resolve('play').run(combined);
        assert.equal(downloadAttempts-beforeMuxed,1);
        assert.equal(combined.delivered.at(-1)?.body.mimetype,'audio/mp4');
        assert.ok(stub.mock.calls.some(call=>{
            const [bin,args]=call.arguments;
            return bin===ffmpeg && args.includes('-c:a') && args[args.indexOf('-c:a')+1]==='copy';
        }));
        blocked=true;
        for (const input of ['https://youtu.be/fixture0001','https://www.youtube.com/watch?v=fixture0001']) {
            const c=context();c.argText=input;c.args=[input];
            const attemptsBefore=downloadAttempts;
            await registry.resolve('play').run(c);
            assert.equal(downloadAttempts-attemptsBefore,1);
            assert.match(c.replies.at(-1),/YouTube is limiting downloads/);
            assert.equal(fs.readdirSync(root).some(n=>n.startsWith('music_')),false);
        }
    }finally{stub.mock.restore();syncBuiltinESMExports();}
});
