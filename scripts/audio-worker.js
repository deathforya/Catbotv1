import 'dotenv/config';
import express from 'express';
import { audioWorkerDownload } from '../Catbotv1.js';
import { mountAudioWorker } from '../lib/audio-worker.js';

const token = process.env.AUDIO_WORKER_TOKEN;
if (!token || token.length < 32) throw new Error('Set an AUDIO_WORKER_TOKEN of at least 32 characters.');
if (!audioWorkerDownload.setup()) throw new Error('yt-dlp is unavailable.');

const app = express();
app.disable('x-powered-by');
mountAudioWorker(app,{token,...audioWorkerDownload});
app.listen(Number(process.env.PORT || 3000),'0.0.0.0',()=>console.log('Audio worker listening.'));
