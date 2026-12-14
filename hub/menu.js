import { randomBytes } from 'node:crypto';
import { generateWAMessageFromContent, normalizeMessageContent, proto } from '@whiskeysockets/baileys';
import { categories, operations, menuGroups, categoryItems } from './catalog.js';

const ttl = 10 * 60_000;
const nav = [['BACK','Back'],['HOME','Main Menu'],['CANCEL','Cancel']];
export const videoHeights = [360,480,720,1080];
const videoRows = videoHeights.map(height=>['VIDEO_'+height,height+'p']);
export function responseId(message) {
    const m = normalizeMessageContent(message) || {};
    if (m.interactiveResponseMessage) {
        try { return JSON.parse(m.interactiveResponseMessage.nativeFlowResponseMessage.paramsJson).id || ''; }
        catch { return ''; }
    }
    return m.listResponseMessage?.singleSelectReply?.selectedRowId ??
        m.buttonsResponseMessage?.selectedButtonId ?? m.templateButtonReplyMessage?.selectedId ?? null;
}

function isPasswordOption(state) {
    return state?.phase === 'option' && state.op.options[state.step]?.[0] === 'password';
}

export async function sendList(ctx, body, rows) {
    const message = generateWAMessageFromContent(ctx.chat, {
        listMessage: {
            title: 'Catbot',
            description: body,
            buttonText: 'Choose',
            listType: proto.Message.ListMessage.ListType.SINGLE_SELECT,
            sections: [{ title: 'Choose an option', rows: rows.map(([rowId, title, description]) => ({ rowId, title, description })) }]
        }
    }, { userJid: ctx.sock.user?.id || ctx.bot.self });

    await ctx.sock.relayMessage(ctx.chat, message.message, {
        messageId: message.key.id,
        additionalNodes: [{ tag: 'biz', attrs: {}, content: [{ tag: 'list', attrs: { type: 'product_list', v: '2' } }] }]
    });
    ctx.bot._trackSent(message.key.id);
}

export class UtilityMenu {
    constructor(services) {
        this.services = services;
        this.states = new Map();
        this.lanes = new Map();
    }
    key(ctx) { return JSON.stringify([ctx.chat,ctx.sender]); }
    drop(key) {
        const s = this.states.get(key);
        this.states.delete(key);
        if (!s) return;
        s.controller.abort();
        Promise.resolve(s.work).catch(()=>{}).then(()=>this.services.discardFiles(s)).catch(()=>{});
    }
    clear() { for (const key of this.states.keys()) this.drop(key); }
    expire(now = Date.now()) {
        for (const [key,s] of this.states) if (s.until <= now) {
            this.drop(key);
            if (s.phase && s.phase!=='complete') s.notifyExpiry?.().catch(()=>{});
        }
    }
    async show(ctx,s,body,rows) {
        const token = randomBytes(6).toString('hex');
        s.choices = new Map(rows.map(([id])=>['hub.'+token+'.'+id,id]));
        const wire = rows.map(([id,...labels])=>['hub.'+token+'.'+id,...labels]);
        s.last = [body,wire];
        await (this.services.sendList || sendList)(ctx,body,wire);
    }
    fresh(ctx,category) {
        const key = this.key(ctx);
        this.drop(key);
        const s = { category, until:Date.now()+ttl, controller:new AbortController(),files:[],options:{},step:0,page:0 };
        if (ctx.bot?.send) {
            const {bot,chat,sender} = ctx;
            s.notifyExpiry = () => bot.send(chat,'@'+sender.split('@')[0]+' your operation expired. Send Hi to start again.',[sender]);
        }
        this.states.set(key,s);
        return s;
    }
    async home(ctx) {
        const s = this.fresh(ctx);
        await this.show(ctx,s,'CATBOT — UTILITY HUB\nWelcome! Choose a category.',Object.entries(categories));
    }
    async category(ctx,category,page = 0) {
        const s = this.fresh(ctx,category);
        s.page = page;
        const items = categoryItems(category);
        const rows = items.slice(page*5,page*5+5);
        if (page) rows.push(['PREV','Previous options']);
        if ((page+1)*5 < items.length) rows.push(['NEXT','More options']);
        await this.show(ctx,s,categories[category],rows.concat(nav));
    }
    async operationGroup(ctx,id,page=0) {
        const group=menuGroups.get(id);
        const s=this.fresh(ctx,group.category);
        s.page=page;s.groupId=id;
        await this.show(ctx,s,group.title,group.children.map(child=>[child,operations.get(child).title]).concat(nav));
    }
    async showTrackResults(ctx,tracks,source='youtube') {
        const s = this.fresh(ctx,'MUSIC');
        s.phase = 'tracks';
        const commons = source === 'commons';
        s.trackCommand = commons ? 'openaudio' : 'play';
        s.tracks = new Map();
        const rows = tracks.slice(0,6).map((track,index)=>{
            const id = 'TRACK_'+index;
            const title = track.title || 'Untitled track';
            const artist = commons ? track.license : track.uploader || track.channel || '';
            const description = [artist,title].filter(Boolean).join(' · ');
            s.tracks.set(id,commons ? `commons:${track.id}` : `https://www.youtube.com/watch?v=${encodeURIComponent(track.id)}`);
            return [id,Array.from(title).slice(0,24).join(''),Array.from(description).slice(0,72).join('')];
        });
        s.trackRows = [...rows,[commons ? 'CMD_OPENAUDIO' : 'CMD_PLAY','Search again'],...nav];
        const message = commons ? 'Choose a recording from Wikimedia Commons.' : 'Choose the song you want to download.';
        await this.show(ctx,s,message,s.trackRows);
    }
    async showVideoQuality(ctx,url) {
        const s = this.fresh(ctx,'MUSIC');
        s.phase = 'videoQuality';
        s.videoUrl = url;
        await this.show(ctx,s,'Choose the maximum video resolution (50 MB limit).',[...videoRows,...nav]);
    }
    async handle(ctx,parsed,dispatch) {
        const key = this.key(ctx);
        const current = this.states.get(key);
        const id = responseId(ctx.raw.message);
        if (id===null && !this.states.has(key) && !/^(hi|hey|hello|menu)$/i.test(ctx.text) && !['menu','commands','help'].includes(parsed?.name)) return false;
        if (this.lanes.has(key) && current?.phase==='upload' && current.choices?.get(id)==='CANCEL') {
            this.drop(key);
            await ctx.reply('Cancelled. Send Hi to open the menu.');
            return true;
        }
        const lane = this.lanes.get(key) || { tail:Promise.resolve(),count:0 };
        if (lane.count >= 14) return true;
        this.lanes.set(key,lane);
        lane.count++;
        const next = lane.tail.then(()=>this.route(ctx,parsed,dispatch,id));
        lane.tail = next.catch(()=>{});
        try { return await next; }
        catch {
            this.drop(key);
            await ctx.reply('The operation could not finish. Send Hi to start again.');
            return true;
        } finally {
            if (!--lane.count) this.lanes.delete(key);
        }
    }
    async route(ctx,parsed,dispatch,wire) {
        const key = this.key(ctx);
        let s = this.states.get(key);
        if (s?.until <= Date.now()) { this.drop(key); s = null; }
        const id = s?.choices?.get(wire);
        if (wire !== null && !id) {
            if (typeof wire === 'string' && wire.startsWith('hub.')) await ctx.reply('That menu has expired or belongs to another participant. Send Hi for your own menu.');
            return true;
        }
        const passwordInput = isPasswordOption(s);
        if (id==='HOME' || (!id && !passwordInput && ((!['command','option'].includes(s?.phase) && /^(hi|hey|hello|menu)$/i.test(ctx.text)) ||
            (['menu','help','commands'].includes(parsed?.name) && !parsed.argText)))) {
            if (!s && this.states.size>=128) { await ctx.reply('The hub is busy. Try again shortly.'); return true; }
            await this.home(ctx); return true;
        }
        if (!s || parsed && !id && !['command','option'].includes(s.phase)) return false;
        s.until = Date.now()+ttl;
        if (id==='CANCEL') { this.drop(key); await ctx.reply('Cancelled. Send Hi to open the menu.'); return true; }
        if (!id && !passwordInput && ctx.text.toLowerCase()==='list' && s.last) {
            await (this.services.sendList || sendList)(ctx,...s.last); return true;
        }
        const track = s.tracks?.get(id);
        if (track) {
            await dispatch(s.trackCommand,track);
            if (this.states.get(key) === s) {
                s.until = Date.now()+ttl;
                await this.show(ctx,s,'Choose another song or search again.',s.trackRows);
            }
            return true;
        }
        const quality = s.phase==='videoQuality' && videoRows.find(([rowId])=>rowId===id)?.[1];
        if (quality) {
            await dispatch('video',quality+' '+s.videoUrl);
            if (this.states.get(key) === s) await this.showVideoQuality(ctx,s.videoUrl);
            return true;
        }
        if (id==='BACK' || id==='NEXT' || id==='PREV') {
            if (id==='BACK' && s.groupId && s.op) await this.operationGroup(ctx,s.groupId,s.page);
            else if (id==='BACK' && s.groupId) await this.category(ctx,s.category,s.page);
            else if (id==='BACK' && !s.op && !['tracks','videoQuality'].includes(s.phase)) await this.home(ctx);
            else await this.category(ctx,s.category,Math.max(0,s.page+(id==='NEXT'?1:id==='PREV'?-1:0)));
            return true;
        }
        if (Object.hasOwn(categories,id)) { await this.category(ctx,id); return true; }
        if (menuGroups.has(id)) { await this.operationGroup(ctx,id,s.page); return true; }
        if (operations.has(id)) {
            const page = s.page, groupId=s.groupId;
            s = this.fresh(ctx,s.category);
            s.page = page;s.groupId=groupId;
            s.op = operations.get(id);
            s.opId = id;
            if (ctx.isGroup && s.op.options?.some(([k,,,optional])=>k==='password' && !optional)) {
                await this.show(ctx,s,'Open a private chat with Catbot for password-protected operations.',nav); return true;
            }
            if (s.op.name==='menu') { await this.home(ctx); return true; }
            if (s.op.name && !s.op.prompt) return this.command(ctx,s,dispatch,'');
            s.phase = s.op.name?'command':'upload';
            await this.show(ctx,s,s.op.prompt || 'Upload '+(s.op.accepts.includes('any')?'your file(s)':s.op.accepts.join(' / '))+
                (['merge','many',2].includes(s.op.count)?' one at a time, in the desired order.':'. You can also reply to a file.'),nav);
            return true;
        }
        if (!s.op || s.phase==='complete' || !s.phase) return false;
        if (s.phase==='running') return true;
        if (s.phase==='command') {
            if (s.op.name==='restart' && ctx.text.toLowerCase()!=='confirm') { await ctx.reply('Send confirm or use Cancel.'); return true; }
            return this.command(ctx,s,dispatch,ctx.text);
        }
        if (s.phase==='upload' && id!=='DONE') {
            try { await this.services.receiveFile(ctx,s); }
            catch (e) { if (!s.controller.signal.aborted) await ctx.reply(e.publicMessage || 'Upload a valid supported file.'); return true; }
            if (s.controller.signal.aborted) return true;
            if (['many','merge'].includes(s.op.count) || s.files.length < s.op.count) {
                const enough = s.files.length >= (s.op.count==='many'?1:2);
                await this.show(ctx,s,'Received '+s.files.length+'. Send the next file in order.'+(enough?' Choose Process when ready.':''),
                    enough?[['DONE','Process files'],...nav]:nav); return true;
            }
        } else if (s.phase==='option') {
            const [k,,values,free] = s.op.options[s.step];
            const selected = id?.startsWith('OPT_');
            const message = normalizeMessageContent(ctx.raw.message);
            const typed = passwordInput ? (message?.conversation ?? message?.extendedTextMessage?.text) : ctx.text;
            const v = selected ? values[Number(id.slice(4))] : typed;
            if (!v || v.length>256 || (values && !free && !values.includes(v)) || (k==='password' && ctx.isGroup && v!=='No password')) {
                await ctx.reply('Choose a listed value or send a valid short response.'); return true;
            }
            s.options[k] = selected && v==='No password' && free?'':v;
            s.step++;
        }
        while (s.step < s.op.options.length) {
            const [k,prompt,values] = s.op.options[s.step];
            if (k==='password' && ctx.isGroup) { s.options.password=''; s.step++; continue; }
            s.phase = 'option';
            if (k==='members') await this.services.runUtility(ctx,s,this.services.ffmpeg,'LIST');
            await this.show(ctx,s,prompt,[...(values||[]).map((v,i)=>['OPT_'+i,v]),...nav]); return true;
        }
        s.phase='running';
        await this.show(ctx,s,'Processing started. You can cancel while the worker runs.',nav);
        s.work = (async()=>{
            try {
                await this.services.runUtility(ctx,s,this.services.ffmpeg);
                if (!s.controller.signal.aborted) await this.finish(ctx,s,'Processing completed.');
            } catch (e) {
                if (!s.controller.signal.aborted) await this.finish(ctx,s,e.publicMessage || 'Processing failed. Check the file, password and options.');
            } finally {
                delete s.options.password;
                await this.services.discardFiles(s);
            }
        })();
        s.work.catch(()=>{});
        return true;
    }
    async command(ctx,s,dispatch,input) {
        await dispatch(s.op.name,input);
        if (this.states.get(this.key(ctx))===s) await this.finish(ctx,s,'Choose another operation.');
        return true;
    }
    async finish(ctx,s,text) {
        s.phase='complete';
        await this.show(ctx,s,text,[[s.opId,'Run again'],...nav]);
    }
}
