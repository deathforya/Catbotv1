import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createCanvas } from 'canvas';
import { proto } from '@whiskeysockets/baileys';
import { categories,operations,menuGroups,categoryItems,hiddenMenuOperations } from '../hub/catalog.js';
import { UtilityMenu,responseId } from '../hub/menu.js';
import { receiveFile,discardFiles,invokeWorker,runUtility,cleanupOrphanedJobs } from '../hub/jobs.js';

const root = await fs.mkdtemp(path.join(os.tmpdir(),'catbot-tests-'));
process.env.DATA_DIR=root;
process.env.PAIR_TOKEN='offline-fixture';
const group='fixture@g.us', owner='100@s.whatsapp.net', member='200@s.whatsapp.net', target='300@s.whatsapp.net';
await fs.writeFile(path.join(root,'users.json'),JSON.stringify({owners:[owner]}));
await fs.writeFile(path.join(root,'groups.json'),JSON.stringify({[group]:{muted:[],disabled:true,antilink:true}}));
const {Session,registry,probeHealth,withMediaSlot} = await import('../Catbotv1.js');
after(()=>fs.rm(root,{recursive:true,force:true}));

function context(sender=member,chat=group) {
    return {sender,chat,isGroup:chat===group,text:'Hi',raw:{message:{conversation:'Hi'}},
        replies:[],reply:async function(t){this.replies.push(t);},getQuoted:()=>null};
}
function setup(services={}) {
    return new UtilityMenu({sendList:async(c,b,r)=>{c.rows=r;c.body=b;},discardFiles,...services});
}
async function select(m,c,id,dispatch) {
    const wire=c.rows.find(([k])=>k.endsWith('.'+id))?.[0];
    assert.ok(wire,'visible option '+id);
    c.text='';
    c.raw={message:{interactiveResponseMessage:{nativeFlowResponseMessage:{paramsJson:JSON.stringify({id:wire})}}}};
    return m.handle(c,null,dispatch);
}
function message(c,text){c.text=text;c.raw={message:{conversation:text}};}

test('all category pages stay within ten rows and navigation is sender-bound',async()=>{
    const m=setup(),a=context(),b=context(owner);
    await Promise.all([m.handle(a),m.handle(b)]);
    const other=b.rows[0][0];
    for(const category of Object.keys(categories)){
        await select(m,a,category);
        const shown=new Set();
        for(;;){
            assert.ok(a.rows.length<=10);
            a.rows.forEach(([k])=>shown.add(k.split('.').at(-1)));
            if(!a.rows.some(([k])=>k.endsWith('.NEXT'))) break;
            await select(m,a,'NEXT');
        }
        for(const [k] of categoryItems(category)) assert(shown.has(k));
        await select(m,a,'BACK');
    }
    a.raw={message:{buttonsResponseMessage:{selectedButtonId:other}}};
    await m.handle(a);
    assert.match(a.replies.at(-1),/another participant/);
    await select(m,a,'PDF'); await select(m,a,'PDF_WORD'); await select(m,a,'HOME');
    await select(m,a,'IMAGE'); await select(m,a,'CANCEL');
    assert.equal(m.states.size,1);
    m.expire(Date.now()+610000); assert.equal(m.states.size,0);
    assert.equal(responseId({interactiveResponseMessage:{}}),'');
});

test('the Choose button sends one tap-only list and accepts its selected row',async()=>{
    const c=context(),other=context(owner),m=new UtilityMenu({discardFiles});
    const relayed=[];
    c.bot={self:target,_trackSent(){}};
    c.sock={relayMessage:async(_chat,content,options)=>{
        relayed.push({payload:proto.Message.decode(proto.Message.encode(content).finish()),options});
    }};
    await m.handle(c);
    assert.equal(c.replies.length,0);
    assert.equal(relayed.length,1);
    const {payload,options}=relayed[0];
    assert.equal(payload.listMessage.buttonText,'Choose');
    assert.equal(payload.listMessage.listType,proto.Message.ListMessage.ListType.SINGLE_SELECT);
    assert.deepEqual(options.additionalNodes,[{tag:'biz',attrs:{},content:[{tag:'list',attrs:{type:'product_list',v:'2'}}]}]);
    const {rowId}=payload.listMessage.sections[0].rows.find(row=>row.title.includes('PDF & Documents'));
    message(other,'#5');
    assert.equal(await m.handle(other),false);
    c.raw={message:{listResponseMessage:{singleSelectReply:{selectedRowId:rowId}}}};
    c.text='';
    await m.handle(c);
    assert.equal(relayed[1].payload.listMessage.sections[0].rows[0].title,'PDF to Word');
    assert.equal(c.replies.length,0);
    m.clear();
});

test('music provider inputs reach existing music and video commands unchanged',async()=>{
    const ctx=context(member,member),m=setup(),calls=[];
    const dispatch=async(n,t)=>calls.push([n,t]);
    for(const [cmd,input] of [
        ['PLAY','fixture song'],['PLAY','https://youtu.be/fixture0001'],['VIDEO','https://youtu.be/fixture0001'],
        ['PLAY','https://open.spotify.com/track/fixture'],['PLAY','https://open.spotify.com/playlist/fixture'],
        ['PLAY','https://music.apple.com/us/album/fixture/1?i=2'],['PLAY','https://music.apple.com/us/playlist/fixture/pl.1']
    ]){
        await m.home(ctx);await select(m,ctx,'MUSIC');await select(m,ctx,'MUSIC_DOWNLOAD');await select(m,ctx,'CMD_'+cmd);
        message(ctx,input);await m.handle(ctx,null,dispatch);
        assert.deepEqual(calls.at(-1),[cmd.toLowerCase(),input]);
        assert.ok(registry.resolve(cmd));
    }
    m.clear();
});

test('song choices dispatch just the tapped track and reject taps from another sender',async()=>{
    const c=context(),other=context(owner),m=setup(),calls=[];
    const dispatch=async(name,input)=>calls.push([name,input]);
    await m.showTrackResults(c,[
        {id:'example0001',title:'First recording',uploader:'First artist'},
        {id:'example0002',title:'Second recording',uploader:'Second artist'}
    ]);
    assert.match(c.rows[1][2],/Second artist/);
    assert.deepEqual(calls,[]);
    const rowId=c.rows[1][0];
    other.raw={message:{listResponseMessage:{singleSelectReply:{selectedRowId:rowId}}}};
    await m.handle(other,null,dispatch);
    assert.match(other.replies.at(-1),/another participant/);
    assert.deepEqual(calls,[]);
    await select(m,c,'TRACK_1',dispatch);
    assert.deepEqual(calls,[['play','https://www.youtube.com/watch?v=example0002']]);
    assert.match(c.body,/Choose another song/);
    m.clear();
});

test('open audio choices route to their own provider and repeat the same search action',async()=>{
    const c=context(),m=setup(),calls=[];
    const dispatch=async(name,input)=>calls.push([name,input]);
    await m.showTrackResults(c,[{id:1234,title:'Recording',license:'CC BY-SA 4.0'}],'commons');
    assert.match(c.rows[0][2],/CC BY-SA 4\.0/);
    await select(m,c,'TRACK_0',dispatch);
    assert.deepEqual(calls,[['openaudio','commons:1234']]);
    await select(m,c,'CMD_OPENAUDIO',dispatch);
    assert.match(c.body,/Wikimedia Commons/);
    m.clear();
});

test('video resolution choices dispatch just the selected resolution',async()=>{
    const ctx=context(),m=setup(),calls=[];
    const dispatch=async(name,input)=>calls.push([name,input]);
    const url='https://youtu.be/example0001';
    await m.showVideoQuality(ctx,url);
    assert.deepEqual(ctx.rows.slice(0,4).map(([,title])=>title),['360p','480p','720p','1080p']);
    assert.deepEqual(calls,[]);
    await select(m,ctx,'VIDEO_720',dispatch);
    assert.deepEqual(calls,[['video','720p '+url]]);
    await select(m,ctx,'BACK',dispatch);
    assert.ok(ctx.rows.some(([id])=>id.endsWith('.MUSIC_DOWNLOAD')));
    m.clear();
});

test('registry permissions and group management run through the original session pipeline',async()=>{
    const events=[],replies=[],bot=new Session('test',null,{getAll:()=>[],getOnline:()=>[]});
    bot.self='900@s.whatsapp.net';bot.online=true;
    bot.socket={
        groupMetadata:async()=>({subject:'Fixture',participants:[{id:owner,admin:'admin'},{id:bot.self,admin:'admin'},{id:member}]}),
        groupParticipantsUpdate:async(j,ids,action)=>{events.push(action);return [{status:'200'}];},
        groupInviteCode:async()=>{events.push('invite');return 'fixture';},
        groupRevokeInvite:async()=>{events.push('revoke');return 'fixture2';},
        sendMessage:async(j,body)=>{replies.push(body);return {key:{id:String(replies.length)}};}
    };
    let seq=0;
    const send=(text,sender=owner)=>bot.processMessage({key:{remoteJid:group,participant:sender,id:'test-'+ ++seq},
        message:{extendedTextMessage:{text,contextInfo:{mentionedJid:[target]}}}});
    try{
        for(const cmd of ['promote','demote','kick','add 123456789','groupinfo','invite','revoke','admins','mute','unmute']) await send('!'+cmd);
        assert.deepEqual(events,['promote','demote','remove','add','invite','revoke']);
        await send('!kick',member);assert.match(replies.at(-1).text,/admin permissions/);
        await send('!sessions',member);assert.match(replies.at(-1).text,/bot owner/);
        await send('!sessions');assert.match(replies.at(-1).text,/No sessions/);
        await send('!pic fixture');assert.ok(Buffer.isBuffer(replies.findLast(b=>b.image)?.image));
        for(const cmd of ['ask','ai','gpt','qr','calc','warn','antilink','report','remind','notes','flip','off']) assert.equal(registry.resolve(cmd),null);
        for(const op of operations.values()) if(op.name) assert.ok(registry.resolve(op.name));
    } finally { await bot.end(); }
});

test('upload validates content, declared size and MIME, including quoted documents',async()=>{
    const png=createCanvas(4,4).toBuffer('image/png');
    const c=context(),s={op:operations.get('IMAGE_PNG_JPG'),files:[],controller:new AbortController()};
    const node={fileName:'sample.png',mimetype:'image/png',fileLength:png.length};
    c.getQuoted=()=>({message:{documentMessage:node}});
    const read=async()=>Readable.from(png);
    try{
        node.fileLength=33*1024**2;
        await assert.rejects(receiveFile(c,s,read),/Limit/);
        node.fileLength=png.length;node.mimetype='application/pdf';
        await assert.rejects(receiveFile(c,s,read),/media type/);
        node.mimetype='image/png';node.fileName='sample.pdf';
        await assert.rejects(receiveFile(c,s,read),/extension/);
        node.fileName='sample.png';
        await receiveFile(c,s,read);
        assert.equal(s.files[0].file,'input-0.png');
        assert.deepEqual(await fs.readFile(path.join(s.dir,s.files[0].file)),png);
    }finally{const dir=s.dir;await discardFiles(s);await assert.rejects(fs.stat(dir),{code:'ENOENT'});}
});

test('worker timeout and failure reset workflow and remove job files',async()=>{
    await assert.rejects(invokeWorker(root,{files:[]},new AbortController().signal,1),/timed out/);
    const c=context(),m=setup({receiveFile:async(_,s)=>{
        s.dir=await fs.mkdtemp(path.join(root,'fail-'));s.files.push({file:'input-0.pdf',name:'bad.pdf'});
        await fs.writeFile(path.join(s.dir,'input-0.pdf'),'invalid PDF');
    },runUtility});
    await m.home(c);await select(m,c,'PDF');await select(m,c,'PDF_WORD');
    message(c,'');await m.handle(c);
    const state=m.states.get(m.key(c)),dir=state.dir;
    await state.work;
    assert.equal(state.phase,'complete');await assert.rejects(fs.stat(dir),{code:'ENOENT'});
    assert.match(c.body,/fail|dependency|worker/i);m.clear();
});

test('boot cleanup removes only aged Catbot-owned job directories',async()=>{
    const data=await fs.mkdtemp(path.join(os.tmpdir(),'catbot-cleanup-'));
    const tmp=path.join(data,'tmp');
    await fs.mkdir(tmp,{recursive:true});
    const old=path.join(data,'music_100_old1');
    const fresh=path.join(data,'music_200_new2');
    const unrelated=path.join(data,'sessions');
    const dl=path.join(tmp,'dl_100_abcd12');
    for(const dir of [old,fresh,unrelated,dl]) await fs.mkdir(dir,{recursive:true});
    const past=new Date(Date.now()-3*60*60_000);
    await fs.utimes(old,past,past);
    await fs.utimes(dl,past,past);
    try{
        assert.ok(await cleanupOrphanedJobs(data,tmp)>=2);
        await assert.rejects(fs.stat(old),{code:'ENOENT'});
        await assert.rejects(fs.stat(dl),{code:'ENOENT'});
        assert.ok((await fs.stat(fresh)).isDirectory());
        assert.ok((await fs.stat(unrelated)).isDirectory());
    }finally{await fs.rm(data,{recursive:true,force:true});}
});

test('utility concurrency defaults are reduced on Render',async()=>{
    const {utilityConcurrencyLimit}=await import('../hub/jobs.js');
    assert.equal(utilityConcurrencyLimit,2);
    process.env.RENDER='true';
    try{
        const render=await import('../hub/jobs.js?render=true');
        assert.equal(render.utilityConcurrencyLimit,1);
        const release=render.acquireProcessingSlot();
        assert.ok(release);
        try {
            assert.equal(render.acquireProcessingSlot(),null);
            await assert.rejects(render.runUtility(context(),{},null),/processing slot is busy/i);
        } finally { release(); }
        const next=render.acquireProcessingSlot();
        assert.ok(next);
        next();
    }finally{delete process.env.RENDER;}
});

test('health probe reports worker and tool status without secrets',async()=>{
    const [health, simultaneous]=await Promise.all([probeHealth(),probeHealth()]);
    assert.equal(health,simultaneous);
    for(const value of [health.worker.interpreterResolved,health.worker.dependencies,
        health.tools.ffmpeg,health.tools.ytDlp,health.tools.office,health.tools.tesseract])
        assert.equal(typeof value,'boolean');
    assert.ok(!JSON.stringify(health).includes(process.env.PAIR_TOKEN));
});

test('media slots are per-user and released after completion',async()=>{
    const c=context(member,member),replies=[];
    c.bot={id:'fixture-bot'};
    c.reply=async t=>replies.push(t);
    let release;
    const first=withMediaSlot(c,()=>new Promise(resolve=>{release=resolve;}));
    await withMediaSlot(c,async()=>{});
    assert.match(replies.at(-1),/already have a download running/);
    release();
    await first;
    await withMediaSlot(c,async()=>{});
    assert.equal(replies.length,1);
});

test('consolidated menus preserve operations and return to their parent',async()=>{
    const c=context(),m=setup();
    for(const [id,group] of menuGroups){
        for(const child of group.children) assert.equal(operations.get(child).category,group.category);
        assert.ok(categoryItems(group.category).some(([key])=>key===id));
        await m.operationGroup(c,id);
        assert.ok(c.rows.length<=10);
        for(const child of group.children) assert.ok(c.rows.some(([key])=>key.endsWith('.'+child)));
        await select(m,c,'BACK');
        assert.ok(c.rows.some(([key])=>key.endsWith('.HOME')));
    }
    for(const id of hiddenMenuOperations) assert.ok(operations.has(id));
    await m.operationGroup(c,'IMAGE_CONVERT');
    await select(m,c,'IMAGE_PNG_JPG');
    await select(m,c,'BACK');
    assert.ok(c.rows.some(([key])=>key.endsWith('.IMAGE_PNG_JPG')));
    m.clear();
});
