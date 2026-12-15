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
process.env.YOUTUBE_COOKIES_BASE64='';
process.env.COOKIES_PATH='';
const {registry,checkConfiguredYouTubeSession}=await import('../Catbotv1.js');
delete process.env.YOUTUBE_COOKIES_BASE64;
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

test('open audio searches metadata and streams only the selected licensed original',async t=>{
    const source='https://upload.wikimedia.org/wikipedia/commons/1/12/Recording.mp3';
    const page={
        pageid:1234, index:1, title:'File:Recording.mp3',
        imageinfo:[{url:source,size:audio.length,mime:'audio/mpeg',extmetadata:{LicenseShortName:{value:'CC BY-SA 4.0'}}}]
    };
    const blocked={...page,pageid:1235,imageinfo:[{...page.imageinfo[0],extmetadata:{}}]};
    const requests=[];
    t.mock.method(globalThis,'fetch',async url=>{
        const request = new URL(url);
        requests.push(request);
        if (request.host === 'upload.wikimedia.org') return new Response(audio,{headers:{'content-type':'audio/mpeg'}});
        assert.equal(request.host,'commons.wikimedia.org');
        return Response.json({query:{pages:request.searchParams.has('pageids') ? [page] : [page,blocked]}});
    });
    const c=context();
    c.bot.menu={showTrackResults:async(_ctx,tracks,provider)=>{
        assert.equal(provider,'commons');
        assert.deepEqual(tracks.map(track=>track.id),[1234]);
    }};
    c.argText='Recording';
    await registry.resolve('openaudio').run(c);
    assert.equal(requests.length,1);
    assert.equal(c.delivered.length,0);

    c.argText='commons:1234';
    await registry.resolve('openaudio').run(c);
    assert.equal(requests[1].searchParams.get('pageids'),'1234');
    assert.equal(requests[2].href,source);
    assert.deepEqual(c.delivered.at(-1)?.bytes,audio);
    assert.match(c.replies.at(-1),/CC BY-SA 4\.0.*\nhttps:\/\/commons\.wikimedia\.org\/\?curid=1234/);
    assert.equal(fs.readdirSync(root).some(n=>n.startsWith('music_')),false);
});

test('YouTube cookie probe validates and prioritizes environment input without logging secrets',async t=>{
    const source=path.join(root,'cookies.txt');
    const fileJar='# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tTEST_COOKIE\tfile-secret-fixture\n';
    const envJar='\uFEFF# HTTP Cookie File\r\n#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t0\tTEST_COOKIE\tenvironment-secret-fixture\r\n';
    const expectedEnvJar=envJar.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
    const encode=value=>Buffer.from(value).toString('base64');
    const logs=t.mock.method(console,'log',()=>{});
    const jars=[], temporaryFiles=[];
    let rejected=false, stalls=false, networkError='', metadataControls=0;
    const spawn=t.mock.method(cp,'spawn',(bin,args)=>{
        if (bin==='taskkill') return new EventEmitter();
        assert.equal(args[args.indexOf('--extractor-retries')+1],'0');
        if (args.includes('--skip-download')) {
            assert.ok(!args.includes('--cookies'));
            assert.equal(args[args.indexOf('--match-filters')+1],'availability=public & age_limit<18');
            metadataControls++;
            const child=new EventEmitter();
            child.stdout=new PassThrough();
            child.stderr=new PassThrough();
            queueMicrotask(()=>{
                child.stdout.end('CATBOT_PUBLIC_CONTROL:public\n');
                child.stderr.end();
                child.emit('close',0,null);
            });
            return child;
        }
        const cookieFile=args[args.indexOf('--cookies')+1];
        assert.notEqual(cookieFile,source);
        jars.push(fs.readFileSync(cookieFile,'utf8'));
        temporaryFiles.push(cookieFile);
        if (process.platform!=='win32') assert.equal(fs.statSync(cookieFile).mode & 0o777,0o600);
        const child=new EventEmitter();
        child.stdout=new PassThrough();
        child.stderr=new PassThrough();
        const probing=args.includes('--verbose');
        if (probing) {
            assert.ok(!args.includes('--test'));
            assert.equal(args[args.indexOf('--max-filesize')+1],'3M');
        }
        if (stalls) {
            child.stdout.write('[youtube] fixture0001: Downloading webpage\n');
            child.stdout.write('[youtube] fixture0001: Downloading tv samsung player API JSON\n');
            child.stdout.write('[youtube] fixture0001: Downloading secret fixture player API JSON\n');
            child.stderr.write('[debug] JS runtimes: node-26.14.0\n');
            child.stderr.write('WARNING: formats require a GVS PO Token which was not provided; they may yield HTTP Error 403.\n');
            if (networkError) child.stderr.write(networkError+'\n');
            return child;
        }
        queueMicrotask(()=>{
            child.stderr.write('[debug] [youtube] Found YouTube account cookies\n');
            child.stderr.end('environment-secret-fixture\n');
            if (!probing) child.stdout.write('CATBOT_TRACK:{"title":"Fixture"}\n');
            child.stdout.end();
            const success=!probing || !rejected;
            if (success) fs.writeFileSync(args[args.indexOf('-o')+1].replace('%(ext)s','m4a'),'sample');
            child.emit('close',success?0:1,null);
        });
        return child;
    });
    syncBuiltinESMExports();
    try {
        fs.writeFileSync(source,fileJar);
        await checkConfiguredYouTubeSession();
        assert.equal(jars.length,0);
        for (const [value,status] of [
            ['bad*base64','invalid_base64'],
            [encode(Buffer.from([0xff,0xfe])),'invalid_utf8'],
            [encode('# Netscape HTTP Cookie File\n.youtube.com\\tTRUE\n'),'invalid_format'],
            [encode('# Netscape HTTP Cookie File\n# no rows\n'),'invalid_format']
        ]) {
            process.env.YOUTUBE_COOKIES_BASE64=value;
            await checkConfiguredYouTubeSession();
            assert.equal(jars.length,0);
            assert.match(logs.mock.calls.at(-1).arguments.join(' '),new RegExp('source=environment; status='+status));
        }
        process.env.YOUTUBE_COOKIES_BASE64=encode(envJar);
        await checkConfiguredYouTubeSession({testDownload:false});
        assert.equal(jars.length,0);
        assert.match(logs.mock.calls.at(-1).arguments.join(' '),/source=environment; status=readable/);
        await checkConfiguredYouTubeSession();
        assert.deepEqual(jars,[expectedEnvJar]);
        assert.match(logs.mock.calls.at(-1).arguments.join(' '),/source=environment; file=passed; account_cookies=true; .*result=public_audio_downloaded; stage=download; http=none; bytes=6/);
        rejected=true;
        await checkConfiguredYouTubeSession();
        assert.match(logs.mock.calls.at(-1).arguments.join(' '),/result=extractor_error/);
        stalls=true;
        t.mock.timers.enable({apis:['setTimeout']});
        const expireProbe=async()=>{
            const pending=checkConfiguredYouTubeSession();
            assert.ok(fs.existsSync(temporaryFiles.at(-1)));
            await new Promise(resolve=>setImmediate(resolve));
            t.mock.timers.tick(25_000);
            t.mock.timers.tick(2_000);
            await pending;
        };
        await expireProbe();
        let summary=logs.mock.calls.at(-1).arguments.join(' ');
        assert.match(summary,/result=timeout; stage=player_api; http=none; bytes=0/);
        assert.match(summary,/"clients":\["tv_samsung","other"\],"httpPhase":"unknown","deadline":true/);
        assert.match(summary,/"nodeDetected":true/);
        assert.match(summary,/"gvsPoTokenMissing":true/);
        networkError='WARNING: [youtube] Download of abcd1234-main failed: HTTP Error 403: Forbidden';
        await expireProbe();
        summary=logs.mock.calls.at(-1).arguments.join(' ');
        assert.match(summary,/result=http_error; stage=player_api; http=403; bytes=0/);
        assert.match(summary,/"httpPhase":"player_script","deadline":true/);
        const refusedApi='WARNING: [youtube] Unable to download API page: HTTP Error 403: Forbidden';
        networkError='WARNING: [youtube] YouTube said: ERROR - Invalid authentication credentials: private-fixture\n'+refusedApi;
        await expireProbe();
        assert.match(logs.mock.calls.at(-1).arguments.join(' '),/"responseReason":"authentication"/);
        assert.equal(metadataControls,0);
        networkError=refusedApi;
        await expireProbe();
        assert.match(logs.mock.calls.at(-1).arguments.join(' '),/YouTube public metadata control: result=public_metadata_read; http=none/);
        assert.equal(metadataControls,1);
        t.mock.timers.reset();
        stalls=false;
        delete process.env.YOUTUBE_COOKIES_BASE64;
        const command=context();
        command.argText='https://youtu.be/fixture0001';
        await registry.resolve('play').run(command);
        assert.deepEqual(jars,[...Array(6).fill(expectedEnvJar),fileJar]);
        assert.equal(command.delivered.at(-1)?.bytes.toString(),'sample');
        assert.ok(temporaryFiles.every(file=>!fs.existsSync(file)));
        assert.equal(fs.readFileSync(source,'utf8'),fileJar);
        assert.doesNotMatch(logs.mock.calls.flatMap(call=>call.arguments).join('\n'),/secret-fixture|secret fixture|private-fixture|abcd1234-main/);
    } finally {
        spawn.mock.restore();
        syncBuiltinESMExports();
        delete process.env.YOUTUBE_COOKIES_BASE64;
        fs.rmSync(source,{force:true});
    }
});

test('image and video stickers, sticker to PNG, and voice-note encoding',async t=>{
    const c=context();
    async function media(kind,bytes,command) {
        const previousDeliveries=c.delivered.length;
        const encrypted=await encryptedStream(bytes,kind);
        const payload=fs.readFileSync(encrypted.encFilePath);
        fs.unlinkSync(encrypted.encFilePath);
        const fetch=t.mock.method(globalThis,'fetch',async()=>new Response(payload));
        try{
            c.raw.message={[kind+'Message']:{mediaKey:encrypted.mediaKey,url:'https://mmg.whatsapp.net/fixture'}};
            await registry.resolve(command).run(c);
        }finally{fetch.mock.restore();}
        assert.equal(c.delivered.length,previousDeliveries+1,c.replies.at(-1));
        return c.delivered.at(-1)?.bytes;
    }
    const sticker=await media('image',createCanvas(64,64).toBuffer('image/png'),'sticker');
    assert.equal(sticker?.toString('ascii',8,12),'WEBP',c.replies.join(' '));
    const png=await media('sticker',sticker,'toimg');
    assert.equal(png?.toString('ascii',1,4),'PNG');
    const animated=await media('video',video,'sticker');
    assert.equal(animated?.toString('ascii',8,12),'WEBP');
    // This high-motion clip exceeds the sticker limit at the default quality.
    const noisyVideo=cp.execFileSync(ffmpeg,['-v','error','-f','lavfi','-i',
        'testsrc2=size=512x512:rate=12:duration=3,noise=alls=70:allf=t+u:all_seed=12345',
        '-c:v','libx264','-preset','ultrafast','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1'],
    {maxBuffer:16*1024*1024});
    const compressed=await media('video',noisyVideo,'sticker');
    assert.equal(c.delivered.at(-1).body.isAnimated,true);
    assert.equal(compressed.toString('ascii',0,4),'RIFF');
    assert.equal(compressed.readUInt32LE(4)+8,compressed.length);
    assert.ok(compressed.length<=500*1024);
    assert.equal(compressed.toString('ascii',8,16),'WEBPVP8X');
    assert.equal(compressed.readUIntLE(24,3)+1,512);
    assert.equal(compressed.readUIntLE(27,3)+1,512);
    let frames=0;
    for(let offset=12;offset+8<=compressed.length;){
        if(compressed.toString('ascii',offset,offset+4)==='ANMF') frames++;
        const size=compressed.readUInt32LE(offset+4);
        offset+=8+size+(size%2);
    }
    assert.ok(frames>1);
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
    let blocked='';
    let signedFailure='';
    let recoverableFailures=0;
    let downloadAttempts=0;
    let lookups=0;
    const stub=t.mock.method(cp,'spawn',(bin,args,opts)=>{
        if(!String(bin).includes('yt-dlp')) return original(bin,args,opts);
        if (args.includes('--cookies')) {
            const cookieFile=args[args.indexOf('--cookies')+1];
            const contents=fs.readFileSync(cookieFile,'utf8');
            assert.match(contents,/^# Netscape HTTP Cookie File\n/);
            assert.doesNotMatch(contents,/\r/);
            fs.appendFileSync(cookieFile,'# downloader can write its cookie jar\n');
        }
        const child=new EventEmitter();
        child.stdout=new PassThrough(); child.stderr=new PassThrough();
        queueMicrotask(()=>{
            if(args.includes('--dump-json')) {
                lookups++;
                child.stdout.write(JSON.stringify(entry)+'\n');
            }
            else {
                downloadAttempts++;
                const failure=blocked || (args.includes('--cookies') && signedFailure);
                if (failure) {
                    child.stderr.end('ERROR: '+failure+'\n');
                    child.stdout.end();child.emit('close',1,null);
                    return;
                }
                const template=args[args.indexOf('-o')+1];
                if (args.at(-1).endsWith('fixture0003')) {
                    const partial=template.replace('%(ext)s','webm.part');
                    if (!args.includes('--check-formats')) {
                        recoverableFailures++;
                        fs.writeFileSync(partial,'partial audio');
                        child.stdout.end('CATBOT_AUDIO_START:251\n');
                        child.stderr.end('ERROR: unable to download video data: HTTP Error 403: Forbidden\n');
                        child.emit('close',1,null);
                        return;
                    }
                    assert.equal(fs.existsSync(partial),false);
                }
                const isVideo=args.includes('--merge-output-format');
                const isMuxed=!isVideo && args.at(-1).endsWith('fixture0002');
                const dest=template.replace('%(ext)s',isVideo||isMuxed?'mp4':'mp3');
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

        const cookieSource=path.join(root,'cookies.txt');
        const cookieContents='\uFEFF# Netscape HTTP Cookie File\r\n.youtube.com\tTRUE\t/\tTRUE\t0\tTEST_COOKIE\tsynthetic\r\n';
        fs.writeFileSync(cookieSource,cookieContents);
        const signed=context();
        signed.argText='https://youtu.be/fixture0001';
        await registry.resolve('play').run(signed);
        const [,signedArgs]=stub.mock.calls.at(-1).arguments;
        const cookieCopy=signedArgs[signedArgs.indexOf('--cookies')+1];
        assert.ok(signedArgs.includes('--cookies'));
        assert.equal(signedArgs[signedArgs.indexOf('--match-filters')+1],'availability=public & age_limit<18');
        assert.notEqual(cookieCopy,cookieSource);
        assert.equal(fs.existsSync(cookieCopy),false);
        assert.equal(fs.readFileSync(cookieSource,'utf8'),cookieContents);
        assert.deepEqual(signed.delivered.at(-1)?.bytes,audio);
        fs.unlinkSync(cookieSource);
        downloadAttempts=0;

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
        const recovered=context();
        recovered.argText='https://youtu.be/fixture0003';
        const beforeRecovery=downloadAttempts;
        await registry.resolve('play').run(recovered);
        assert.equal(recoverableFailures,1);
        assert.equal(downloadAttempts-beforeRecovery,2);
        const [initial,retry]=stub.mock.calls.slice(-2).map(({arguments:[,args]})=>args);
        assert.equal(initial.at(-1),retry.at(-1));
        assert.ok(retry.includes('--check-formats'));
        assert.equal(retry[retry.indexOf('-f')+1],"bestaudio[format_id!='251']/best[acodec!=none][format_id!='251']");
        assert.deepEqual(recovered.delivered.at(-1)?.bytes,audio);

        fs.writeFileSync(cookieSource,cookieContents);
        signedFailure='Unable to download API page: The read operation timed out';
        const anonymousRetry=context();
        anonymousRetry.argText='https://youtu.be/fixture0001';
        const beforeAnonymousRetry=downloadAttempts;
        await registry.resolve('play').run(anonymousRetry);
        assert.equal(downloadAttempts-beforeAnonymousRetry,2);
        const [signedAttempt,anonymousAttempt]=stub.mock.calls.slice(-2).map(call=>call.arguments[1]);
        assert.equal(signedAttempt.at(-1),anonymousAttempt.at(-1));
        assert.ok(signedAttempt.includes('--cookies'));
        assert.ok(!anonymousAttempt.includes('--cookies') && !anonymousAttempt.includes('--check-formats'));
        assert.equal(anonymousAttempt[anonymousAttempt.indexOf('--match-filters')+1],'availability=public & age_limit<18');
        assert.deepEqual(anonymousRetry.delivered.at(-1)?.bytes,audio);
        assert.equal(fs.existsSync(signedAttempt[signedAttempt.indexOf('--cookies')+1]),false);
        fs.unlinkSync(cookieSource);
        signedFailure='';

        for (const [message,expected] of [
            ["Sign in to confirm you're not a bot",/verify its sign-in/],
            ["The provided YouTube account cookies are no longer valid.\nERROR: Sign in to confirm you're not a bot",/verify its sign-in/],
            ['HTTP Error 403: Forbidden',/HTTP 403/],
            ['Unable to download API page: The read operation timed out',/timed out/],
            ['Sign in to confirm your age',/restricted access/]
        ]) {
            blocked=message;
            if (!message.includes('timed out')) fs.writeFileSync(cookieSource,cookieContents);
            const input='https://youtu.be/fixture0001';
            const c=context();c.argText=input;c.args=[input];
            const attemptsBefore=downloadAttempts;
            await registry.resolve('play').run(c);
            assert.equal(downloadAttempts-attemptsBefore,1);
            assert.match(c.replies.at(-1),expected);
            assert.equal(fs.readdirSync(root).some(n=>n.startsWith('music_')),false);
            fs.rmSync(cookieSource,{force:true});
        }

        t.mock.timers.enable({apis:['Date']});
        try {
            const first=context();
            first.argText='https://youtu.be/fixture0001';
            blocked='HTTP Error 429: Too Many Requests';
            const attemptsBefore=downloadAttempts;
            await registry.resolve('play').run(first);
            assert.equal(downloadAttempts,attemptsBefore+1);
            assert.match(first.replies.at(-1),/YouTube is limiting downloads.*15 min/);

            blocked='';
            const second=context();
            second.argText=first.argText;
            second.sender='other-fixture@s.whatsapp.net';
            await registry.resolve('play').run(second);
            assert.equal(downloadAttempts,attemptsBefore+1);
            assert.match(second.replies.at(-1),/15 min/);

            t.mock.timers.tick(15*60_000);
            const afterCooldown=context();
            afterCooldown.argText=first.argText;
            await registry.resolve('play').run(afterCooldown);
            assert.equal(downloadAttempts,attemptsBefore+2);
            assert.deepEqual(afterCooldown.delivered.at(-1)?.bytes,audio);
        } finally { t.mock.timers.reset(); }
    }finally{stub.mock.restore();syncBuiltinESMExports();}
});
