import 'dotenv/config';
import { spawnSync } from 'node:child_process';
import express from 'express';
import { audioWorkerDownload } from '../Catbotv1.js';
import { mountAudioWorker } from '../lib/audio-worker.js';

const token = process.env.AUDIO_WORKER_TOKEN;
if (!token || token.length < 32) throw new Error('Set an AUDIO_WORKER_TOKEN of at least 32 characters.');
if (!audioWorkerDownload.setup()) throw new Error('yt-dlp is unavailable.');

const nightly = spawnSync('./bin/yt-dlp', [
    '--update-to', 'nightly@2026.12.03.232933'
], { stdio:'inherit', timeout:30_000 });
if (nightly.status !== 0) throw new Error('Could not install the official nightly for this test.');

const check = spawnSync('./bin/yt-dlp', [
    '--ignore-config', '--simulate', '--no-playlist', '--socket-timeout','8',
    '--retries','0','--extractor-retries','0','--js-runtimes','node:' + process.execPath,
    '-f','bestaudio/best[acodec!=none]', '--print','%(format_id)s',
    'https://www.youtube.com/watch?v=YE7VzlLtp-4'
], { encoding:'utf8',timeout:20_000 });
const stderr = check.stderr || '';
const botVerification = /confirm (?:you(?:'|’)re|you are) not a bot/i.test(stderr);
const tooManyRequests = /HTTP (?:error )?429|too many requests/i.test(stderr);
const forbidden = /HTTP (?:error )?403/i.test(stderr);
const playable = check.status === 0 && !!check.stdout?.trim();
console.log('[audio diagnostic] ' + JSON.stringify({
    exit:check.status, botVerification, tooManyRequests, forbidden, playable
}));

const app = express();
app.disable('x-powered-by');
mountAudioWorker(app,{token,...audioWorkerDownload});
app.listen(Number(process.env.PORT || 3000),'0.0.0.0',()=>console.log('Audio worker listening.'));
