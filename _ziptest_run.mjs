/* REAL end-to-end test for the music playlist ZIP pipeline.
   Uses the REAL Session.handleMusic code from Catbotv1.js, a REAL Baileys socket
   with the existing sessions/X8 auth, REAL yt-dlp downloads, REAL WhatsApp upload.

   usage: node _ziptest_run.mjs smoke          -> connect + send a text ping
          node _ziptest_run.mjs full [url]     -> run the whole playlist pipeline
*/
import fs from 'fs';
import pino from 'pino';
import makeWASocket, { useMultiFileAuthState, fetchLatestBaileysVersion, Browsers } from '@whiskeysockets/baileys';
import { Session } from './_ziptest_module.mjs';

const MODE = process.argv[2] || 'smoke';
const PLAYLIST = process.argv[3] || 'https://music.apple.com/us/playlist/top-100-usa/pl.606afcbb70264d2eb2b51d8dbcfa6a12';
const CHAT = '918928498059@s.whatsapp.net';

const { state, saveCreds } = await useMultiFileAuthState('./sessions/X8');
const { version } = await fetchLatestBaileysVersion();
const socket = makeWASocket({
    auth: state, version,
    logger: pino({ level: 'silent' }),
    browser: Browsers.macOS('Safari'),
    printQRInTerminal: false,
    connectTimeoutMs: 60000,
    defaultQueryTimeoutMs: 120000,
    keepAliveIntervalMs: 20000,
    syncFullHistory: false,
    markOnlineOnConnect: false
});
socket.ev.on('creds.update', saveCreds);

await new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error('connection timeout')), 120000);
    socket.ev.on('connection.update', u => {
        if (u.connection === 'open') { clearTimeout(to); console.log('[TEST] WhatsApp connected, me=', socket.user?.id); resolve(); }
        if (u.connection === 'close') { clearTimeout(to); reject(new Error('connection closed: ' + JSON.stringify(u.lastDisconnect?.error || null))); }
    });
});

if (MODE === 'smoke') {
    await socket.sendMessage(CHAT, { text: '[TEST] music ZIP pipeline smoke test — connection OK' });
    console.log('[TEST] smoke ping sent');
    process.exit(0);
}

const sess = Object.create(Session.prototype);
sess.id = 'ziptest';
sess.online = true;
sess.socket = socket;
sess.phone = '918928498059';

const t0 = Date.now();
console.log(`[TEST] handleMusic(${CHAT}, ${PLAYLIST}) starting at ${new Date().toISOString()}`);
try {
    await sess.handleMusic(CHAT, PLAYLIST);
    console.log(`[TEST] handleMusic finished in ${((Date.now() - t0) / 60000).toFixed(1)} min — EXIT OK`);
} catch (e) {
    console.log(`[TEST] handleMusic threw: ${e?.message || e}`);
}
process.exit(0);
