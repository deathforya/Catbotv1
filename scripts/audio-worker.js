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

const app = express();
app.disable('x-powered-by');
mountAudioWorker(app,{token,...audioWorkerDownload});
app.listen(Number(process.env.PORT || 3000),'0.0.0.0',()=>console.log('Audio worker listening.'));
