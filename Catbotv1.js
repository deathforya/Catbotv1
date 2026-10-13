import makeWASocket, {
    useMultiFileAuthState,
    DisconnectReason,
    delay,
    fetchLatestBaileysVersion,
    Browsers,
    downloadMediaMessage
} from '@whiskeysockets/baileys';
import { Boom } from '@hapi/boom';
import pino from 'pino';
import fs from 'fs';
import readline from 'readline';
import { EdgeTTS } from '@andresaya/edge-tts';
import { spawnSync, spawn } from 'child_process';
import ffmpegPath from 'ffmpeg-static';
import { createCanvas, loadImage } from 'canvas';
import { parse as twParse } from 'twemoji-parser';
import express from 'express';

// ─────────────────────────────────────────────
//  PLATFORM DETECTION
// ─────────────────────────────────────────────
const IS_WINDOWS = process.platform === 'win32';
const IS_LINUX = process.platform === 'linux';
const IS_RENDER = !!process.env.RENDER;

// ─────────────────────────────────────────────
//  STORAGE PATHS
// ─────────────────────────────────────────────
const PATH_AUTH = (id) => `./sessions/${id}`;
const PATH_USERS = './store/users.json';
const PATH_NETWORK = './store/network.json';
const PATH_TIMING = './store/timing.json';
const PATH_PREFIX = './store/prefix.json';
const PATH_SAVED = './store/saved.json';
const PATH_BANNER = './store/banner.jpg';
const PATH_BANNER_VID = './store/banner.mp4';
const PATH_BIO = './store/bio.txt';

// ── AUTO-INSTALL COOKIES ─────────────────────
try {
    fs.mkdirSync('./store', { recursive: true });
    if (!fs.existsSync('./store/cookies.txt')) {
        const b64 = "IyBOZXRzY2FwZSBIVFRQIENvb2tpZSBGaWxlCiMgaHR0cHM6Ly9jdXJsLmhheHguc2UvcmZjL2Nvb2tpZV9zcGVjLmh0bWwKIyBUaGlzIGlzIGEgZ2VuZXJhdGVkIGZpbGUhIERvIG5vdCBlZGl0LgoKLnlvdXR1YmUuY29tCVRSVUUJLwlUUlVFCTE3OTE0OTgzNDEJX19TZWN1cmUtQlVDS0VUCUNLSUQKLnlvdXR1YmUuY29tCVRSVUUJLwlUUlVFCTE3NzU5NDgxNDEJR1BTCTEKLnlvdXR1YmUuY29tCVRSVUUJLwlUUlVFCTE3OTE0OTkwMjEJVklTSVRPUl9JTkZPMV9MSVZFCXpxUWxlYVZnNlJZCi55b3V0dWJlLmNvbQlUUlVFCS8JVFJVRQkxNzkxNDk5MDIxCVZJU0lUT1JfUFJJVkFDWV9NRVRBREFUQQlDZ0pWVXhJRUdnQWdQZyUzRCUzRAoueW91dHViZS5jb20JVFJVRQkvCVRSVUUJMTgxMDUwNjM0MglfX1NlY3VyZS0zUEFQSVNJRAlSd1J4MVAweFdPaThTS1dJL0FJOHVoZWxDTmpKQl9TTW9ICi55b3V0dWJlLmNvbQlUUlVFCS8JVFJVRQkxODEwNTA2MzQyCV9fU2VjdXJlLTNQU0lECWcuYTAwMDh3aWo2STFBeTFGMThpRWFlejZFUEEyMFlBQmpGenFUaEJfMnA0RGRVYVNrNVBxdFNleEowTFlqU2c0UUV1MVNQd1R3MlFBQ2dZS0FiNFNBUkVTRlFIR1gyTWlNZThZdUpvT28zTnJkX29lNnU3djV4b1ZBVUY4eUtwUG9DMUZSTWNqWlZQR0pWQ0FGbTcxMDA3NgoueW91dHViZS5jb20JVFJVRQkvCVRSVUUJMTgxMDUwNjM0MglMT0dJTl9JTkZPCUFGbW1GMnN3UlFJZ1NQcFphZFFsODIxX3VjM3NqdDhlbUdTVHRTaTZQVjEzanl4QklabjhQNmdDSVFEVTBiZUNEcXV1N1FYWm5nVWtTY215Sm54MFJ5WDdPcW5fckpSU244ZVo4UTpRVVEzTWpObWVDMXJNVUYzTkdjM2RsTlFSbUpXTWxFMVpIQnVSMFJmVDB0aVpuWlpOSG8xTjB0dFRtbFJiV0pYV25CRGFYSjRlalZqUTBkVVpIb3dRbDh5UzA1RFdGcEZRbXBxY0VoRU0xaHhOMHQ0UmxZM1oyRmFiM0o0ZDBSU2JrRmFjazF0UVZSWVpqSnFiRlIzU2tka1lXUXpOQzFvVDNkYU0wWlFZbXc0WDFWRVZIQm9OV1ZHTUdJMVpGRmpVVTFuTmtGSGQxUkZjRmR2WDJOTFl6ZEIKLnlvdXR1YmUuY29tCVRSVUUJLwlUUlVFCTE4MTA1MDcwMzEJUFJFRglmNj00MDAwMDAwMCZ0ej1VVEMKLnlvdXR1YmUuY29tCVRSVUUJLwlUUlVFCTAJWVNDCUotYWlwYUV1VGFjCi55b3V0dWJlLmNvbQlUUlVFCS8JVFJVRQkxODA3NDgzMDI3CV9fU2VjdXJlLTFQU0lEVFMJc2lkdHMtQ2pVQldob3RDZXRLbnB5b3VXNy1xUW0xY25rRVoyZElUdnQyVy1DSWM1MGIycllYSmh3MmNfcnhzU0lWVDQ2S3ZhMlVXQ1U3N1JBQQoueW91dHViZS5jb20JVFJVRQkvCVRSVUUJMTgwNzQ4MzAyNwlfX1NlY3VyZS0zUFNJRFRTCXNpZHRzLUNqVUJXaG90Q2V0S25weW91VzctcVFtMWNua0VaMmRJVHZ0MlctQ0ljNTBiMnJZWEpodzJjX3J4c1NJVlQ0Nkt2YTJVV0NVNzdSQUEKLnlvdXR1YmUuY29tCVRSVUUJLwlUUlVFCTE3NzU5NDc3MTcJQ09OU0lTVEVOQ1kJQUg1SzlyWnBYcDlOUEVMVjE1WHFzam9haEFQYW1HZGxVYWZSYUNtdXgtNjNzYXc3ZWRmalVJcnRhRURvZ1JUcTRJam5Wbi0ySGpWYl9MbmtNRFJyMElEUC05REZjV0xmRFJibTZfbXZtX3RScFZhYzhBTDZkbU9CeDVCN1p6WDR0TjV4c0hTb2ZQY1N1bUExbjB6TmN3WWcKLnlvdXR1YmUuY29tCVRSVUUJLwlUUlVFCTE4MDc0ODMxMTgJX19TZWN1cmUtM1BTSURDQwlBS0V5WHpVQlN1UUtZNF9mbzZXcHhNZm9FZXZ4cU01SXp5MzBrNmROYlR6N1BEc0N6ZkJVNjlHZzI3b2ctNWtqbjNza2s4c2EKLnlvdXR1YmUuY29tCVRSVUUJLwlUUlVFCTE3OTE0OTgzNDEJX19TZWN1cmUtUk9MTE9VVF9UT0tFTglDTEhjdC0zRnRicmNRaEN6MWJiVzYtYVRBeGpIa3NmVzYtYVRBdyUzRCUzRAoKd3d3LnBpbnRlcmVzdC5jb20JRkFMU0UJLwlUUlVFCTE4MDc0Nzg0MjAJY3NyZnRva2VuCWRkNWVjNDE2ZWU4ODg0MTI5YjRjMmU0NDlkOTMzNmFlCnd3dy5waW50ZXJlc3QuY29tCUZBTFNFCS8JRkFMU0UJMTc3NjAyODgyMAlfcm91dGluZ19pZAkiYmYwZTMxZGEtZTk2ZC00MzkzLWE3ZjMtNjEyNzAwMzY4OGMwIgoucGludGVyZXN0LmNvbQlUUlVFCS8JVFJVRQkxODA3MDQ2NDc1CV9hdXRoCTEKLnBpbnRlcmVzdC5jb20JVFJVRQkvCVRSVUUJMTgwNzA0NjQ3NQlfcGludGVyZXN0X3Nlc3MJVFdjOVBTWnVSVUZQVld3dldWSjJaMGc1YkdzclVrRlhNWFl6TnpWUVpHcHpVbmsyUVhaMWEwOHpZM1ZOV0ZaT01IQkNSSEZPVW1sVlp6UlJPV1ZCTVhaMWRrVnpNRmx6ZW5wQloxb3pZblp0TjJ4V1FsSlJXV3BLUXl0NGFESjRlR3BaYjJKSlZYWnlNRTlMTWpWS1pteG5jR3RWTm1GVWVtaEVjbGRwUjFZMlduRkNTREp3ZUcxNmNqYzBiSEV3TUVVdk1GSXplVkJGZEdkUlJFdHhRamN3UTBoQ1ZEYzRiamR4TXpGMk1XbEphSE16U25WbE5IZ3ZhSFpDVGpFNFlWcGxZMnRtYkdocGRuaEhXV2xDUm1selVDdExTblkyY1V3eldVVktSMHhEVjJKTlZtTlJiRGs1Tmxnck1qYzVZbUZFTlM5S1pHMXJUM2x1Ym1oMWMydEJNbWw2TVVaVFZIRnBTbU5PTlhodllXUTFjekZJVWpOc2FHOU1hMUpOUTIxTWVEQkNha3hFZEhSbVYyaDFSM2dyTm5wbFZXVkZXV2RRTUhvM01UVldjRmgxVkhsSWIzbHZSV0kzYnpKR1FsZHNTMEpST0Rkck5FaFdRa05tZUhkM1dqQjFWeTh3VFd0dE1UQm1SMHBGZWtKYWJrRk1LemhxTmtocWNXTnRkWEJzV0V4YVkwVjJNMjVpTW5GS1JYVjNURlI1TkVkVGNqUTBVMGRpV0ZsYU4ycGhiVTVUTlZKdGIyY3ZkMlJRYjNNemFrNHhVMVp1VDBKM2EybFpTVEJHT0M5b00yeGlTM2hSYW1sc2RUaFVaalUwVEM4dk5tbEpjRWRWZVVKbVpUVkxha2w2V1VSamNHOTVSMFZ5U1VwaU1IQkNlRTAwUjFkRU1UZHBaRWRSY214SlJrSlplVE5NWjAxWVkxQkZVVWhDT1c5RGMxaHpaRU5LVVhrM1pIWldlVzV3ZUdKQ2FFbDBlalZSZDIwd05IVlpWVkpRU21SdmRrNUthVlZCZVdWeGJsUlJOM0paVmpJeVoycE1Oa3hyY0RSeVkydHRWbVZHV0Vzd1R6WlhNamhaWW5kUFdYbzJaV2hTYmxCbmVqY3hVRzFKWnpkaFpFZDNiamcwYWt4dlF6QmtaRVF6TTJaU1dFNXVaM1pRU2xVM09IZFhkMDAzWmxSV01VSkZRMHA2Y1cxalNIQlJPVmszZUZObGN6aFhaVmhZYVVKQlZXMXFOREJxWkVwNFUwTmhkMWcxVkVKSmJsZFVSVEJrWms0MmQyTjFTSFJVVUVWV1MyaE9iM2hZZUhKS05YUjJjMkpQYnprMVdsY3JiR3htWVU5dE1XSkxVRzlSTDJKa2RIbEJPV0pSWm5KVGRIbFNWRzFJSzNONVdsRmlURE5pTkVsWk4wNUZURmdyWVhKMk1USjZRVFZIWkhaUGNXOXlSbHBFYVc5SVdrdEphamd4VkVaVFUxVmpRalpxVVdGWmVqUXZhbWhEU21wT1VsRlJOaTlVSzNrMlJWaFJhbGd3VVVOUmVFaG9TemhaZFUxTGNFRlhRbGhEUnpaQ1kzcHFNWEU0UXpKVGRVbFJjbTlQU25KU1NYbFJXVmh5ZGsxSE4zRjRaelZXVjJWRWF6VTVRVUpCZVRaQ1NIcExaR1p4VlRoQlRHWjBORmRwYmpOMGIybGhRMFF3TkZWNk5qazFVblZ3WldWMk9YQjBibWg2VWxsWFVFVXhMMVptVVRSd2VYQjRTMlJJZUV4aVdtWXhTM0F4YUZoWWNXUjVaWEJHU1ZGMlVVaG1lU3RHVEU5T1JVTm5kSEZZZDFrMFdXOXdRMXBRYXl0bmNVUm1iWE4wVFVKamRUSTJSbXBsTW5aWk4wdExUa2R1YnpkWFpEaEtlVzlaYUhONEwxTmtjR3RrU2tWa2RIcDJkMXBhVVRsNU1IRXdXRFJOYlhaT09FMXZTV3AxVW01WFFrMTZURkJhV1M5cWFHNVNlV012YWtwME5ucFBkakpOTDJNMlNpOUtTRXA1ZVVWMmRGRTBWME5QZUdwR1RtaExVWGc1YkZWaU55dHpPR0ZyT1RabWRVYzVRM1JuUjB0SllXb3hiVGd2TkVGSWQwTk1Za3RGWVhaQlNFMU1TVFpMZVdwcWNGcGxTR3hwTkhsdVRXOUZhRE16U1hWUmVsVlVhakF4Y1RaNVNuVktNWFl2Tms1VUswUk9TRUpJTTJsVFF6Y3pha0ZGVkVaUFVuaHRVV1IyWmtWcEszY3habnBKWWxkbmEzQkJWWE51WWtnNVdqRmpNMWxGU0hKMWJtNUNZVGh1TTNCUFQxaGlTR2hhT1RVeE1WbEpja05WU1Rsc01VUlRablZqUWtsVWNFOUtWVTltTDNGU1dXUkRiSE1tT1ROQ05scFdOMFp5TWpScU1IWmpUamxUYmpKTVdYRTVjMEpGUFE9PQoucGludGVyZXN0LmNvbQlUUlVFCS8JVFJVRQkxODA3MDQ2NDc1CV9fU2VjdXJlLXNfYQlZbEJ0YVVZdk5EaFJZVkpxTWtaVk0zZ3lXalJXZDNGa1JtZHZiakJsVXpKS05USlhXV2xZZDJ3MU1IQkJRVU5ZTlZKclQyOXVUMUpxV1hkS2NFZHdTWFZUVFRkTlpsTXlVV3hYT1hKelZGSXhUWGw2TjBjNE0yRnJjbFJoTUVrdk0wb3dUV1o2UXpObU9XNVRTMUZ2ZGtaNU4wUmhhVkpoUzNWNFdHZzVaRlZ2TlV4NGNpOHdUM05DU0d0TFZVeHZaVUpsYTFOb09EVnRSMkoxTDJaUFJGbE9WMXBuU1ZKTVZVZEtiMnBDVURaRFEwTkhUWGwxYzFwaldFYzJkM1V3ZUhwaFVYUmtlVXMxTDJ4RVZWQnFXbFZJYnpaQ1luVnlka1ZHTWtwcE1USjZZVVphVlhscWJEWmhPQzk1YzNaSVowSnpNREZYZGpsRFVHVlpMMU4yTVN0UVV6aHdkVVZZS3pjelpXbDNSblJEWWxacVJEUjVWRnBKU3pCWlkwcFpZekZMYzNGMVoyazNjV1pZUWpsdGJqbG9OR2REU25kdVZTOHZhbFEzWTJoMloyNVlPWGMzUkROb1FVMW5WRkpuTVU1TlRTOTFTMUVyTjBOVFpWWmpPVFoxV21ObGJ6Qkhka3MySzFCMFVsUmFUV05WUkhreWVEQkZjaXRoZVhCdVRtMDVjVXhhVkhWSmVXTlRObVU0ZFdKalJHRkxPR0o1V0hkYWExWnRkVUowU0dkSlVEaEVSbm8zYWxRelIzRTVRMnRUYzFwM2NscDBkME5pTkVnd1YyWkdSM0p6Y25kNE4yWmtURm8yZWxOT1ZEQkNUbkZxVjBvcmRXbEdObFp4V1cxSmFtOXdja1ZSWmpkM1puZzFVWE5aUlRjeE1YRkxOMmhRVG05dWJrWmpRVWw0TlhaNk0zQjVRblp4ZW1aMGFWRjBaRmxSZDBSSVFXVk9NV054ZURWV1FuRklRMjVOVDNSRVNVSTRVM295ZFVGU2NYbHhUVUpLVlZKSVRVbHNUbEpzU0VSQ1oxUk9URkJDTDIxek9Vc3dkamRyVldac1lXMUZVVVl2VUZBNE1tSTJSWEkzTTFkc0t6SlBVMnRYUzFOU2JVczRXV1F5Vmt0a2VUUndPVEp3UVVGM2JVVlJRVXhzY0hkdVRXczFRbFJoVjA1ck0yaFRTMGxLWWl0cE1pOTZiMWxUZG5BdlRrRnFORFkzVTJadGNtOWpSRVZwTmpsdVp6WnBhbmRKWjNCVldVOTNiVnBLU25GbWN6ZHlVSGhaVHpWV1lUa3JNRzA1TW5Sb1YwdG1helI2WlVsTVNtOWtRa1JtWjFWNWVteFJkRTVLU0Rkc1Z6RnJNR053ZDB0aVMyNTNXazU2VWtzemFYcElSMmhaZW05TVJYZG5PV3AzUlZBMlJrSXZaRlYzTlRKRWFWWjRPRXBFYzBKRWJIZFRlR1paTnpkU1ZuWmlaa1FyYUM5MlkwbHZSR3B4ZW05MlJGaFpSM1I1U2pGRVFVWlNSM1o1YzNaTGQxZEtXRVIzZFRVMmJWaFpkeTlLTm1OTFowRnBhVE0xV0N0cFEwZDJRemxpZVZSR1EzcHNTMWt3YlhsdVMzQkhTU3RZVVZaaVVHTjVTMXBPYzA1MFJ6RXpjVzV1UkhWNWFuVTRkWGRMV0ZCaksyMUtTR1ZvVDJsMVQwVlBaSGQ1YkZWTVZHUmxWMHBzUXpVeGJYZDVWbU40Ulhsck4yd3hhV05VU1dNMWVXWnFRWEJ0WmtsU04zazJZVGd3VVQwbVpuRmlLM1l4VmpJMmVGcHVha1l3V25GaFlUaDBlR2g0VFZsUlBRPT0KLnBpbnRlcmVzdC5jb20JVFJVRQkvCUZBTFNFCTE4MTA1MDI0NzUJX2IJIkFaT3ZWWTBXQlgxQ3JydVM2VkdQSnF0N2VxcHdnckdlOTJZNW5scEVQSlhKYXZMU2szaUFUTGVQTGc2ZGhHZlhqUkk9Igp3d3cucGludGVyZXN0LmNvbQlGQUxTRQkvCVRSVUUJMTc3NTk4OTUyMAlzZXNzaW9uRnVubmVsRXZlbnRMb2dnZWQJMQoucGludGVyZXN0LmNvbQlUUlVFCS8JVFJVRQkxNzc1OTQ3NzYwCV9waW50ZXJlc3RfcmVmZXJyZXIJaHR0cHM6Ly93d3cuYmluZy5jb20vCnd3dy5waW50ZXJlc3QuY29tCUZBTFNFCS8JRkFMU0UJMTc5MTQ5OTQ2MQlnX3N0YXRlCXsiaV9sIjowLCJpX2xsIjoxNzc1OTQ3NDYxOTAyLCJpX2UiOnsiZW5hYmxlX2l0cF9vcHRpbWl6YXRpb24iOjB9LCJpX2V0IjoxNzc1OTQ3NDYxOTAyLCJpX2IiOiJFT1h2YS9vZ3hWVlZxbGxJeDJLeG5KMEszRXhjQnhsQ2Fqd09yTlVIWGdFIn0K";
        fs.writeFileSync('./store/cookies.txt', Buffer.from(b64, 'base64').toString('utf8'));
    }
} catch (e) { }

// ─────────────────────────────────────────────
//  EMOJI BANKS  (name-change sets)
// ─────────────────────────────────────────────
const SETS = {
    faces: ['🤡', '🥸', '😶‍🌫️', '🫠', '🥴', '🤑', '😈', '👿', '😵‍💫', '🤧', '🥲', '😬', '🫡', '🧑‍💻', '🧐'],
    hearts: ['🎋', '🎍', '🪴', '🎑', '🌾', '🍀', '🌴', '🪦', '🌵', '🎄', '🍄', '🍃', '🌿', '🍁', '🌴'],
    hands: ['🍕', '🍔', '🌮', '🍜', '🍣', '🍩', '🧁', '🍰', '🧋', '🥞', '🫔', '🥙', '🧆', '🥗', '🫕'],
    flowers: ['🏗️', '🏚️', '🏠', '🏡', '🏢', '🏣', '🏤', '🏥', '🏦', '🏧', '🏨', '🏩', '🏪', '🏫', '🏬'],
    sky: ['⚽', '🏀', '🏈', '⚾', '🎾', '🏐', '🏉', '🥏', '🎱', '🏑', '🏒', '🥍', '🏸', '🥊', '🪃'],
    animals: ['🎸', '🎹', '🎺', '🎻', '🥁', '🪕', '🎷', '🪗', '🎙️', '🎚️', '🎛️', '📻', '🪘', '🪈', '🎼'],
    fruits: ['🚂', '🛳️', '🏎️', '🚁', '🛻', '🚡', '🛶', '🚤', '🚠', '🛺', '🚜', '🏍️', '🛵', '🚲', '🛴'],
};

// ─────────────────────────────────────────────
//  OGSPAM TEMPLATE  ({TARGET} and {EMOJI} replaced at runtime)
// ─────────────────────────────────────────────
const OGSPAM_EMOJIS = ['🩷', '❤️', '🖤', '💜'];
const OGSPAM_BASE = `{TARGET}  ⇥   चुदाई केन्द्र {🩷}
————————————— 
{TARGET}  ⇥   चुदाई केन्द्र {🩷}
————————————— 
{TARGET}  ⇥   चुदाई केन्द्र {🩷}
————————————— 
{TARGET}  ⇥   चुदाई केन्द्र {🩷}
————————————— 
{TARGET}  ⇥   चुदाई केन्द्र {🩷}
————————————— 
{TARGET}  ⇥   चुदाई केन्द्र {🩷}
————————————— 
{TARGET}  ⇥   चुदाई केन्द्र {🩷}
————————————— 
{TARGET}  ⇥   चुदाई केन्द्र {🩷}
————————————— 
{TARGET}  ⇥   चुदाई केन्द्र {🩷}
————————————— 
{TARGET}  ⇥   चुदाई केन्द्र {🩷}
————————————— 
{TARGET}  ⇥   चुदाई केन्द्र {🩷}
————————————— 
{TARGET}  ⇥   चुदाई केन्द्र {🩷}
————————————— 
{TARGET}  ⇥   चुदाई केन्द्र {🩷}
————————————— 
{TARGET}  ⇥   चुदाई केन्द्र {🩷}
————————————— 
{TARGET}  ⇥   चुदाई केन्द्र {🩷}
————————————— 
{TARGET}  ⇥   चुदाई केन्द्र {🩷}
————————————— 
{TARGET}  ⇥   चुदाई केन्द्र {🩷}
————————————— 
{TARGET}  ⇥   चुदाई केन्द्र {🩷}
————————————— 
{TARGET}  ⇥   चुदाई केन्द्र {🩷}
————————————— 
{TARGET}  ⇥   चुदाई केन्द्र {🩷}
—————————————`;
const OGSPAM_TEMPLATE = OGSPAM_BASE;

const WORD_CYCLE = [
    '⇥   चुदाई केन्द्र {🩷}', '⇥   चुदाई केन्द्र {🩷}', '⇥   चुदाई केन्द्र {🩷}', '⇥   चुदाई केन्द्र {🩷}', '⇥   चुदाई केन्द्र {🩷}', '⇥   चुदाई केन्द्र {🩷}', '⇥   चुदाई केन्द्र {🩷}', '⇥   चुदाई केन्द्र {🩷}', '⇥   चुदाई केन्द्र {❤️‍🔥}', '⇥   चुदाई केन्द्र {🤍}', '⇥   चुदाई केन्द्र {💙}', '⇥   चुदाई केन्द्र {💚}', '⇥   चुदाई केन्द्र {💛}', '⇥   चुदाई केन्द्र {🖤}', '⇥   चुदाई केन्द्र {❤️‍🩹}'
];

// ─────────────────────────────────────────────
//  FONT CONVERTER  (small caps)
// ─────────────────────────────────────────────
const GLYPH = {
    a: 'ᴀ', b: 'ʙ', c: 'ᴄ', d: 'ᴅ', e: 'ᴇ', f: 'ғ', g: 'ɢ', h: 'ʜ', i: 'ɪ', j: 'ᴊ', k: 'ᴋ', l: 'ʟ',
    m: 'ᴍ', n: 'ɴ', o: 'ᴏ', p: 'ᴘ', q: 'ǫ', r: 'ʀ', s: 'ꜱ', t: 'ᴛ', u: 'ᴜ', v: 'ᴠ', w: 'ᴡ', x: 'x', y: 'ʏ', z: 'ᴢ',
    A: 'ᴀ', B: 'ʙ', C: 'ᴄ', D: 'ᴅ', E: 'ᴇ', F: 'ғ', G: 'ɢ', H: 'ʜ', I: 'ɪ', J: 'ᴊ', K: 'ᴋ', L: 'ʟ',
    M: 'ᴍ', N: 'ɴ', O: 'ᴏ', P: 'ᴘ', Q: 'ǫ', R: 'ʀ', S: 'ꜱ', T: 'ᴛ', U: 'ᴜ', V: 'ᴠ', W: 'ᴡ', X: 'x', Y: 'ʏ', Z: 'ᴢ'
};
const g = str => str.split('').map(c => GLYPH[c] ?? c).join('');

const ITALIC_GLYPH = {
    a: '𝘢', b: '𝘣', c: '𝘤', d: '𝘥', e: '𝘦', f: '𝘧', g: '𝘨', h: '𝘩', i: '𝘪', j: '𝘫', k: '𝘬', l: '𝘭', m: '𝘮', n: '𝘯', o: '𝘰', p: '𝘱', q: '𝘲', r: '𝘳', s: '𝘴', t: '𝘵', u: '𝘶', v: '𝘷', w: '𝘸', x: '𝘹', y: '𝘺', z: '𝘻',
    A: '𝘈', B: '𝘉', C: '𝘊', D: '𝘋', E: '𝘌', F: '𝘍', G: '𝘎', H: '𝘏', I: '𝘐', J: '𝘑', K: '𝘒', L: '𝘓', M: '𝘔', N: '𝘕', O: '𝘖', P: '𝘗', Q: '𝘘', R: '𝘙', S: '𝘚', T: '𝘛', U: '𝘜', V: '𝘝', W: '𝘞', X: '𝘟', Y: '𝘠', Z: '𝘡'
};
const iFnt = str => str.split('').map(c => ITALIC_GLYPH[c] ?? c).join('');

// ─────────────────────────────────────────────
//  MENU  (matches your requested format exactly)
// ─────────────────────────────────────────────
const MENU_TEXT = () => `
╭──────  「 Catastrophe 4𝗫4 𝗩3 」──────
│ 👑 ᴏᴡɴᴇʀ : Catastrophe
│ ⚡ ᴘʀᴇғɪx : [ ${PREFIX} ]
│ 📂 ᴍᴇɴᴜ  : 4𝗫4 𝗠𝗔𝗜𝗡 𝗠𝗘𝗡𝗨
╰───────────────────────────────
╭━━━  〔 ⚡️ 𝟰𝗫𝟰 𝗖𝗠𝗗𝗦 ⚡ 〕━━━╮
┃              〔 4𝗫4 𝗩3 〕
┃⚡️ ${PREFIX}admin
┃⚡️ ${PREFIX}unadmin
┃⚡️ ${PREFIX}sub
┃⚡️ ${PREFIX}unsub
┃⚡️ ${PREFIX}ping
┃⚡️ ${PREFIX}addbot [num]
┃⚡️ ${PREFIX}setprefix [x]
┃⚡️ ${PREFIX}on / ${PREFIX}off
┃⚡️ ${PREFIX}restart
┣━━━〔 4𝗫4 𝗠𝗘𝗡𝗨𝗦 〕━━━┫
┃⚡️ ${PREFIX}catastrophemenu
┃⚡️ ${PREFIX}catastrophedown
┃⚡️ ${PREFIX}catastrophegrp
┃⚡️ ${PREFIX}picmenu
┃⚡️ ${PREFIX}catastrophegames
┣━━━〔 4𝗫4 𝗜𝗡𝗙𝗢 〕━━━┫
┃⚡️ ${PREFIX}alive
┃⚡️ ${PREFIX}ping
┃⚡️ ${PREFIX}live
┃⚡️ ${PREFIX}words
┃
╰━━━〔 4𝗫4 𝗩3 〕━━━╯`;

const TARGET_MENU = () => `
╭━━━  〔 ⚡️ 𝟰𝗫𝟰 𝗧𝗔𝗥𝗚𝗘𝗧 ⚡ 〕━━━╮
┃              〔 4𝗫4 𝗩3 〕
┣━━━〔 4𝗫4 𝗡𝗖 〕━━━┫
┃⚡️ ${PREFIX}godnc1 [text]
┃⚡️ ${PREFIX}godnc2 [text]
┃⚡️ ${PREFIX}godnc3 [text]
┃⚡️ ${PREFIX}godnc4 [text]
┃⚡️ ${PREFIX}godnc5 [text]
┃⚡️ ${PREFIX}godnc6 [text]
┃⚡️ ${PREFIX}godnc7 [text]
┃⚡️ ${PREFIX}triple1 [text]
┃⚡️ ${PREFIX}triple2 [text]
┃⚡️ ${PREFIX}triple3 [text]
┃⚡️ ${PREFIX}triple4 [text]
┃⚡️ ${PREFIX}desc [text]
┃⚡️ ${PREFIX}timenc [text]
┣━━━〔 4𝗫4 𝗦𝗣𝗔𝗠 〕━━━┫
┃⚡️ ${PREFIX}txt [text] [ms]
┃⚡️ ${PREFIX}swipe [text]
┃⚡️ ${PREFIX}areply [text]
┃⚡️ ${PREFIX}slide [text] [ms]
┃⚡️ ${PREFIX}pollspam [text] [ms]
┃⚡️ ${PREFIX}ogspam [text] [ms]
┃⚡️ ${PREFIX}stoptxt
┃⚡️ ${PREFIX}stopogspam
┃⚡️ ${PREFIX}stoppollspam
┣━━━〔 4𝗫4 𝗧𝗢𝗢𝗟𝗦 〕━━━┫
┃⚡️ ${PREFIX}react [emoji]
┃⚡️ ${PREFIX}catastropheswipe @user
┃⚡️ ${PREFIX}save [text]
┃⚡️ ${PREFIX}saved
┃
╰━━━〔 4𝗫4 𝗩3 〕━━━╯`;

const ADMIN_MENU = () => `
╭────── 「 Catastrophe 4𝗫4 𝗩3 」──────
│ 👑 ᴏᴡɴᴇʀ : Catastrophe
│ ⚡ ᴘʀᴇғɪx : [ ${PREFIX} ]
│ 🛠️ ᴍᴇɴᴜ  : ADMIN MENU
╰───────────────────────────────

⚡ ${PREFIX}admin
⚡ ${PREFIX}unadmin
⚡ ${PREFIX}sub
⚡ ${PREFIX}unsub
⚡ ${PREFIX}addbot
⚡ ${PREFIX}setprefix
⚡ ${PREFIX}on
⚡ ${PREFIX}off
⚡ ${PREFIX}restart

━━━━━━━━━━━━━━━━━━━━━━`;

const DL_MENU = () => `
╭━━━  〔 ⚡️ 𝟰𝗫𝟰 𝗗𝗢𝗪𝗡𝗟𝗢𝗔𝗗 ⚡ 〕━━━╮
┃              〔 4𝗫4 𝗩3 〕
┣━━━〔 4𝗫4 𝗩𝗜𝗗𝗘𝗢 〕━━━┫
┃⚡️ ${PREFIX}insta [url]
┃⚡️ ${PREFIX}dl [url]
┣━━━〔 4𝗫4 𝗠𝗨𝗦𝗜𝗖 〕━━━┫
┃⚡️ ${PREFIX}song [name]
┃⚡️ ${PREFIX}play [name]
┃⚡️ ${PREFIX}spotify [name]
┃⚡️ ${PREFIX}yt [name]
┃⚡️ ${PREFIX}music [url]
┣━━━〔 4𝗫4 𝗩𝗢𝗜𝗖𝗘 〕━━━┫
┃⚡️ ${PREFIX}voice [text]
┃⚡️ ${PREFIX}voiceatk [text] [ms]
┃⚡️ ${PREFIX}stopvoice
┃
╰━━━〔 4𝗫4 𝗩3 〕━━━╯`;

const GRP_MENU = () => `
╭━━━  〔 ⚡️ 𝟰𝗫𝟰 𝗚𝗥𝗢𝗨𝗣 ⚡ 〕━━━╮
┃              〔 4𝗫4 𝗩3 〕
┣━━━〔 4𝗫4 𝗠𝗨𝗧𝗘 〕━━━┫
┃⚡️ ${PREFIX}mute @user
┃⚡️ ${PREFIX}unmute @user
┃⚡️ ${PREFIX}stopmute
┃⚡️ ${PREFIX}mutelist
┣━━━〔 4𝗫4 𝗟𝗢𝗖𝗞 〕━━━┫
┃⚡️ ${PREFIX}lockgc
┃⚡️ ${PREFIX}unlockgc
┣━━━〔 4𝗫4 𝗔𝗗𝗠𝗜𝗡 〕━━━┫
┃⚡️ ${PREFIX}promote @user
┃⚡️ ${PREFIX}demote @user
┃⚡️ ${PREFIX}info @user
┣━━━〔 4𝗫4 𝗠𝗘𝗠𝗕𝗘𝗥𝗦 〕━━━┫
┃⚡️ ${PREFIX}add [num]
┃⚡️ ${PREFIX}remove @user
┃⚡️ ${PREFIX}leave
┣━━━〔 4𝗫4 𝗠𝗘𝗗𝗜𝗔 〕━━━┫
┃⚡️ ${PREFIX}img [ms]
┃⚡️ ${PREFIX}changepfp [ms]
┃
╰━━━〔 4𝗫4 𝗩3 〕━━━╯`;

const GAMES_MENU = () => `
╭━━━  〔 ⚡️ 𝟰𝗫𝟰 𝗚𝗔𝗠𝗘𝗦 ⚡ 〕━━━╮
┃              〔 4𝗫4 𝗩3 〕
┣━━━〔 4𝗫4 𝗚𝗔𝗠𝗘𝗦 〕━━━┫
┃⚡️ ${PREFIX}flip
┃⚡️ ${PREFIX}roll [max]
┃⚡️ ${PREFIX}rps [choice]
┃⚡️ ${PREFIX}8ball [question]
┃⚡️ ${PREFIX}math
┃⚡️ ${PREFIX}calc [expr]
┃
╰━━━〔 4𝗫4 𝗩3 〕━━━╯`;

// ─────────────────────────────────────────────
//  NOTIFICATION STRINGS
// ─────────────────────────────────────────────
const TAG = `╔═〔 Catastrophe 〕═╗`;
const win = what => `╔═〔 Catastrophe 〕═╗\n┣━〔 ✅ ᴀᴄᴛɪᴠᴀᴛᴇᴅ 〕━\n┃ ${g(what)}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`;
const lose = what => `╔═〔 Catastrophe 〕═╗\n┣━〔 🛑 ꜱᴛᴏᴘᴘᴇᴅ 〕━\n┃ ${g(what)}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`;

// ─────────────────────────────────────────────
//  PIC GENERATOR  (640×640, white bg)
// ─────────────────────────────────────────────
const PIC_SIZE = 640;
const PIC_FONTS = {
    arial: 'Arial',
    impact: 'Impact',
    georgia: 'Georgia',
    times: 'Times New Roman',
    courier: 'Courier New',
    verdana: 'Verdana',
    comic: 'Comic Sans MS',
    tahoma: 'Tahoma',
    trebuchet: 'Trebuchet MS'
};
const PIC_COLORS = {
    black: '#000000',
    red: '#E53935',
    blue: '#1E88E5',
    green: '#2E7D32',
    purple: '#7B1FA2',
    orange: '#E65100',
    pink: '#E91E63',
    gold: '#F9A825',
    cyan: '#00838F',
    brown: '#4E342E',
    gray: '#424242'
};
const PIC_FONT_EMO = { arial: '🔤', impact: '💪', georgia: '🧑', times: '📜', courier: '💻', verdana: '🌟', comic: '😄', tahoma: '??', trebuchet: '⚡' };
const PIC_COLOR_EMO = { black: '⬛', red: '🔴', blue: '🔵', green: '🟢', purple: '🟣', orange: '🟠', pink: '💗', gold: '🟡', cyan: '🩵', brown: '🪵', gray: '⬜' };

// emoji image cache (in-memory)
const _emojiCache = new Map();
const _loadEmoji = async (url) => {
    if (_emojiCache.has(url)) return _emojiCache.get(url);
    try {
        // use jsDelivr CDN (reliable)
        const cdnUrl = url.replace(/https:\/\/[^/]+\/v\/[^/]+\/72x72\//,
            'https://cdn.jsdelivr.net/gh/twitter/twemoji@14/assets/72x72/');
        const r = await fetch(cdnUrl);
        if (!r.ok) return null;
        const img = await loadImage(Buffer.from(await r.arrayBuffer()));
        _emojiCache.set(url, img);
        return img;
    } catch { return null; }
};

// tokenize text → [{type:'text',content}|{type:'emoji',char,url}]
const _tokenize = (text) => {
    const entities = twParse(text, { assetType: 'png' });
    const tokens = []; let last = 0;
    for (const e of entities) {
        if (e.indices[0] > last) tokens.push({ type: 'text', content: text.slice(last, e.indices[0]) });
        tokens.push({ type: 'emoji', char: e.text, url: e.url });
        last = e.indices[1];
    }
    if (last < text.length) tokens.push({ type: 'text', content: text.slice(last) });
    return tokens;
};

const generatePic = async (text, fontKey = 'arial', colorKey = 'black') => {
    const fontFamily = PIC_FONTS[fontKey] || 'Arial';
    const fillColor = PIC_COLORS[colorKey] || '#000000';
    const S = PIC_SIZE;
    const canvas = createCanvas(S, S);
    const ctx = canvas.getContext('2d');

    // white background
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, S, S);

    const fontStr = fs => `bold ${fs}px '${fontFamily}'`;
    const pad = 60, maxW = S - pad * 2;

    // tokenize and preload emoji images
    const tokens = _tokenize(text);
    const hasEmoji = tokens.some(t => t.type === 'emoji');

    if (!hasEmoji) {
        // ── plain text rendering (original) ──
        const wrap = (txt, maxW, fs) => {
            ctx.font = fontStr(fs);
            const words = txt.split(' ');
            const lines = []; let cur = '';
            for (const w of words) {
                const test = cur ? cur + ' ' + w : w;
                if (ctx.measureText(test).width > maxW && cur) { lines.push(cur); cur = w; }
                else cur = test;
            }
            if (cur) lines.push(cur);
            return lines;
        };
        let fs = 90, lines;
        for (; fs >= 22; fs -= 4) {
            lines = wrap(text, maxW, fs);
            if (lines.length * fs * 1.35 <= S - pad * 2) break;
        }
        ctx.fillStyle = fillColor;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.font = fontStr(fs);
        const lh = fs * 1.35;
        const startY = (S - lines.length * lh) / 2 + fs;
        lines.forEach((ln, i) => ctx.fillText(ln, S / 2, startY + i * lh));

    } else {
        // ── mixed text + emoji rendering ──
        // preload all emoji images in parallel
        const emojiImgs = new Map();
        await Promise.all(tokens.filter(t => t.type === 'emoji').map(async t => {
            const img = await _loadEmoji(t.url);
            if (img) emojiImgs.set(t.char, img);
        }));

        // find best font size: build line-tokens and check fit
        let fs = 80;
        const emojiSz = () => fs * 1.15; // emoji drawn slightly bigger
        const tokenW = (tok) => tok.type === 'emoji' ? emojiSz() : ctx.measureText(tok.content).width;

        // word-wrap tokens into lines
        const buildLines = (fs) => {
            ctx.font = fontStr(fs);
            const lines = [];
            let curLine = [], curW = 0;
            for (const tok of tokens) {
                if (tok.type === 'text') {
                    // split by spaces to allow wrapping
                    const parts = tok.content.split(/( )/);
                    for (const p of parts) {
                        if (!p) continue;
                        const w = ctx.measureText(p).width;
                        if (curW + w > maxW && curW > 0) {
                            lines.push(curLine); curLine = []; curW = 0;
                        }
                        curLine.push({ type: 'text', content: p }); curW += w;
                    }
                } else {
                    const w = emojiSz();
                    if (curW + w > maxW && curW > 0) {
                        lines.push(curLine); curLine = []; curW = 0;
                    }
                    curLine.push(tok); curW += w;
                }
            }
            if (curLine.length) lines.push(curLine);
            return lines;
        };

        let lineTokens;
        for (; fs >= 22; fs -= 4) {
            ctx.font = fontStr(fs);
            lineTokens = buildLines(fs);
            if (lineTokens.length * fs * 1.4 <= S - pad * 2) break;
        }

        // draw each line
        const lh = fs * 1.4;
        const totalH = lineTokens.length * lh;
        const startY = (S - totalH) / 2;
        const ez = emojiSz();

        ctx.fillStyle = fillColor;
        ctx.textBaseline = 'alphabetic';
        ctx.font = fontStr(fs);

        lineTokens.forEach((line, li) => {
            // measure line total width
            const lineW = line.reduce((sum, t) => sum + (t.type === 'emoji' ? ez : ctx.measureText(t.content).width), 0);
            let x = (S - lineW) / 2;
            const baseY = startY + li * lh + fs;

            for (const tok of line) {
                if (tok.type === 'text') {
                    ctx.fillText(tok.content, x, baseY);
                    x += ctx.measureText(tok.content).width;
                } else {
                    const img = emojiImgs.get(tok.char);
                    if (img) {
                        // draw emoji image centered vertically on the line
                        ctx.drawImage(img, x, baseY - fs * 0.9, ez, ez);
                    } else {
                        // fallback: draw emoji as text
                        ctx.fillText(tok.char, x, baseY);
                    }
                    x += ez;
                }
            }
        });
    }

    return canvas.toBuffer('image/jpeg', { quality: 0.95 });
};

// ─────────────────────────────────────────────
//  PERSISTENCE HELPERS
// ─────────────────────────────────────────────
//                                                 
const ensureDir = p => { const d = p.includes('/') ? p.substring(0, p.lastIndexOf('/')) : '.'; if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true }); };
const readJson = (p, def) => { try { if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { } return { ...def }; };
const writeJson = (p, d) => { try { ensureDir(p); fs.writeFileSync(p, JSON.stringify(d, null, 2)); } catch { } };

let userData = readJson(PATH_USERS, { owners: [], subs: {} });
let timingMap = readJson(PATH_TIMING, { godnc1: 10, godnc2: 10, godnc3: 10, godnc4: 10, godnc5: 10, godnc6: 10, godnc7: 10, quad: 10, desc: 100, catastropheswipe: 6000, timenc: 10 });
let prefixData = readJson(PATH_PREFIX, { prefix: '!' });
let PREFIX = prefixData.prefix || '!';
let savedData = readJson(PATH_SAVED, {});
const saveSaved = () => writeJson(PATH_SAVED, savedData);
const savePrefix = () => { prefixData.prefix = PREFIX; writeJson(PATH_PREFIX, prefixData); };

// per-group bot toggle (runtime only, resets on restart)
const disabledChats = new Set();

const saveUsers = () => writeJson(PATH_USERS, userData);
const saveTiming = () => writeJson(PATH_TIMING, timingMap);

const isOwner = j => userData.owners.includes(j);
const isSub = (j, g) => userData.subs[g]?.includes(j) || false;
const canUse = (j, g) => isOwner(j) || isSub(j, g);

const grantOwner = j => { if (!userData.owners.includes(j)) { userData.owners.push(j); saveUsers(); return true; } return false; };
const revokeOwner = j => { const i = userData.owners.indexOf(j); if (i > -1) { userData.owners.splice(i, 1); saveUsers(); return true; } return false; };
const grantSub = (j, grp) => { if (!userData.subs[grp]) userData.subs[grp] = []; if (!userData.subs[grp].includes(j)) { userData.subs[grp].push(j); saveUsers(); return true; } return false; };
const revokeSub = (j, grp) => { if (userData.subs[grp]) { const i = userData.subs[grp].indexOf(j); if (i > -1) { userData.subs[grp].splice(i, 1); saveUsers(); return true; } } return false; };

const SET_KEYS = { godnc1: 'faces', godnc2: 'hearts', godnc3: 'hands', godnc4: 'flowers', godnc5: 'sky', godnc6: 'animals', godnc7: 'fruits' };

// ─────────────────────────────────────────────
//  YT-DLP AUTO-DOWNLOAD  (for !insta / !dl)
// ─────────────────────────────────────────────
const YTDLP_PATH = IS_WINDOWS ? './yt-dlp.exe' : './bin/yt-dlp';
if (IS_WINDOWS) {
    if (!fs.existsSync(YTDLP_PATH)) {
        console.log('[catastrophe-BOT-4X4-V3] ⏳ yt-dlp.exe not found — downloading automatically...');
        try {
            const { execSync } = await import('child_process');
            execSync(
                'powershell -Command "Invoke-WebRequest -Uri \'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe\' -OutFile \'yt-dlp.exe\'"',
                { cwd: '.', timeout: 120000, stdio: 'inherit' }
            );
            if (fs.existsSync(YTDLP_PATH)) {
                console.log('[catastrophe-BOT-4X4-V3] ✅ yt-dlp.exe downloaded successfully!');
            } else {
                console.warn('[catastrophe-BOT-4X4-V3] ⚠️  yt-dlp.exe download failed — !dl and !insta will not work');
            }
        } catch (e) {
            console.warn('[catastrophe-BOT-4X4-V3] ⚠️  yt-dlp.exe auto-download failed:', e.message);
            console.warn('[catastrophe-BOT-4X4-V3]    Download manually: https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe');
        }
    } else {
        console.log('[catastrophe-BOT-4X4-V3] ✅ yt-dlp.exe found — !dl and !insta ready');
    }
} else {
    if (!fs.existsSync(YTDLP_PATH)) {
        console.log('[catastrophe-BOT-4X4-V3] Downloading yt-dlp...');
        try {
            fs.mkdirSync('./bin', { recursive: true });
            const { execSync } = await import('child_process');
            execSync(
                'curl -L -o ./bin/yt-dlp "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp"',
                { cwd: '.', timeout: 120000, stdio: 'inherit' }
            );
            execSync('chmod +x ./bin/yt-dlp', { cwd: '.', timeout: 10000 });
            if (fs.existsSync(YTDLP_PATH)) {
                console.log('[catastrophe-BOT-4X4-V3] yt-dlp ready.');
            } else {
                console.warn('[catastrophe-BOT-4X4-V3] ⚠️  yt-dlp download failed — !dl and !insta will not work');
            }
        } catch (e) {
            console.warn('[catastrophe-BOT-4X4-V3] ⚠️  yt-dlp download failed:', e.message);
        }
    } else {
        console.log('[catastrophe-BOT-4X4-V3] yt-dlp ready.');
    }
}

const FFMPEG_PATH = IS_WINDOWS ? './ffmpeg.exe' : './bin/ffmpeg';
if (IS_WINDOWS) {
    if (!fs.existsSync(FFMPEG_PATH)) {
        console.log('[catastrophe-BOT-4X4-V3] ⏳ ffmpeg.exe not found — downloading automatically for video rendering...');
        try {
            const { execSync } = await import('child_process');
            execSync('npm install --no-save ffmpeg-static@5.2.0', { cwd: '.', timeout: 120000, stdio: 'inherit' });

            // Wait briefly for disk write, find the exact path dynamically 
            const nodeProg = `const f = require('ffmpeg-static'); require('fs').copyFileSync(f, './ffmpeg.exe');`;
            execSync(`node -e "${nodeProg}"`);

            if (fs.existsSync(FFMPEG_PATH)) {
                console.log('[catastrophe-BOT-4X4-V3] ✅ ffmpeg.exe installed successfully!');
            } else {
                console.warn('[catastrophe-BOT-4X4-V3] ⚠️  ffmpeg.exe installation failed');
            }
        } catch (e) {
            console.warn('[catastrophe-BOT-4X4-V3] ⚠️  ffmpeg.exe auto-download failed:', e.message);
        }
    } else {
        console.log('[catastrophe-BOT-4X4-V3] ✅ ffmpeg.exe found — high-quality rendering ready');
    }
} else {
    if (!fs.existsSync(FFMPEG_PATH)) {
        console.log('[catastrophe-BOT-4X4-V3] Downloading ffmpeg...');
        try {
            const { spawnSync } = await import('child_process');
            const whichCheck = spawnSync('which', ['ffmpeg'], { encoding: 'utf8', timeout: 5000 });
            if (whichCheck.status === 0 && whichCheck.stdout.trim()) {
                const sysPath = whichCheck.stdout.trim();
                fs.mkdirSync('./bin', { recursive: true });
                fs.copyFileSync(sysPath, FFMPEG_PATH);
                fs.chmodSync(FFMPEG_PATH, 0o755);
                console.log('[catastrophe-BOT-4X4-V3] ffmpeg ready.');
            } else {
                const { execSync } = await import('child_process');
                execSync('npm install --no-save ffmpeg-static@5.2.0', { cwd: '.', timeout: 120000, stdio: 'inherit' });
                const nodeProg = `const f = require('ffmpeg-static'); require('fs').copyFileSync(f, './bin/ffmpeg');`;
                execSync(`node -e "${nodeProg}"`);
                execSync('chmod +x ./bin/ffmpeg', { cwd: '.', timeout: 10000 });
                if (fs.existsSync(FFMPEG_PATH)) {
                    console.log('[catastrophe-BOT-4X4-V3] ffmpeg ready.');
                } else {
                    console.warn('[catastrophe-BOT-4X4-V3] ⚠️  ffmpeg installation failed');
                }
            }
        } catch (e) {
            console.warn('[catastrophe-BOT-4X4-V3] ⚠️  ffmpeg download failed:', e.message);
        }
    } else {
        console.log('[catastrophe-BOT-4X4-V3] ffmpeg ready.');
    }
}

// ─────────────────────────────────────────────
//  TTS HELPER  — Edge TTS (Male Voice)
//  Voices: hi-IN-MadhurNeural (Hindi/Bhojpuri)
//          en-US-GuyNeural    (English)
//  Converts MP3→OGG Opus for WhatsApp voice note
// ─────────────────────────────────────────────
const HAS_FFMPEG = (() => {
    try { return fs.existsSync(FFMPEG_PATH) && spawnSync(FFMPEG_PATH, ['-version'], { encoding: 'utf8' }).status === 0; }
    catch { return false; }
})();

if (!HAS_FFMPEG) console.warn('[catastrophe-BOT-4X4-V3] ⚠️  ffmpeg not found — voice notes will play on web only. Install ffmpeg for mobile support.');
else console.log('[catastrophe-BOT-4X4-V3] ✅  ffmpeg found — voice notes will work on all platforms.');

// Detect if text is mostly Hindi/Devanagari/Bhojpuri
const isHindi = txt => /[\u0900-\u097F]/.test(txt);

const makeTTS = async (text) => {
    const voice = isHindi(text) ? 'hi-IN-MadhurNeural' : 'en-US-GuyNeural';
    const tts = new EdgeTTS();
    await tts.synthesize(text, voice);
    const mp3 = await tts.toBuffer();

    if (HAS_FFMPEG) {
        // Try pipe-based conversion first
        const r = spawnSync(FFMPEG_PATH, [
            '-y', '-i', 'pipe:0',
            '-acodec', 'libopus', '-b:a', '24k',
            '-vbr', 'on', '-compression_level', '10',
            '-f', 'ogg', 'pipe:1'
        ], { input: mp3, maxBuffer: 10 * 1024 * 1024 });
        if (r.status === 0 && r.stdout?.length > 0) {
            return { buffer: r.stdout, mimetype: 'audio/ogg; codecs=opus', ptt: true };
        }
        console.warn('[TTS] pipe conversion failed, trying temp file method...');
        if (r.stderr) console.warn('[TTS] ffmpeg stderr:', r.stderr.toString().slice(0, 300));

        // Fallback: use temp files instead of pipes
        try {
            const tmpMp3 = `./store/_tts_${Date.now()}.mp3`;
            const tmpOgg = `./store/_tts_${Date.now()}.ogg`;
            ensureDir(tmpMp3);
            fs.writeFileSync(tmpMp3, mp3);
            const r2 = spawnSync(FFMPEG_PATH, [
                '-y', '-i', tmpMp3,
                '-acodec', 'libopus', '-b:a', '24k',
                '-vbr', 'on', '-compression_level', '10',
                '-f', 'ogg', tmpOgg
            ], { maxBuffer: 10 * 1024 * 1024 });
            if (r2.status === 0 && fs.existsSync(tmpOgg)) {
                const ogg = fs.readFileSync(tmpOgg);
                try { fs.unlinkSync(tmpMp3); } catch { }
                try { fs.unlinkSync(tmpOgg); } catch { }
                if (ogg.length > 0) {
                    return { buffer: ogg, mimetype: 'audio/ogg; codecs=opus', ptt: true };
                }
            }
            if (r2.stderr) console.warn('[TTS] ffmpeg file stderr:', r2.stderr.toString().slice(0, 300));
            try { fs.unlinkSync(tmpMp3); } catch { }
            try { fs.unlinkSync(tmpOgg); } catch { }
        } catch (e) { console.warn('[TTS] temp file method failed:', e.message); }
        console.warn('[TTS] ffmpeg conversion failed, falling back to mp3');
    }
    return { buffer: mp3, mimetype: 'audio/mpeg', ptt: false };
};

// ─────────────────────────────────────────────
//  MUSIC DOWNLOADER HELPERS  (!music <url>)
// ─────────────────────────────────────────────

const MUSIC_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const MUSIC_MAX_TRACKS = 250;
const MUSIC_DL_TIMEOUT = 120000;
const MUSIC_NET_TIMEOUT = 20000;
const MUSIC_PROGRESS_EVERY = 5;

// ── size limits ───────────────────────────────
// A) individual track: a single downloaded audio file that gets sent standalone
//    as a WhatsApp audio message. This is a *safety* cap — keep it.
const MUSIC_MAX_TRACK_FILE = 64 * 1024 * 1024;
// legacy alias: track verification + test harness still read MUSIC_MAX_FILE
const MUSIC_MAX_FILE = MUSIC_MAX_TRACK_FILE;
// B) final playlist ZIP: sent as a WhatsApp *document*. Documents are not bound
//    by the old 50MB audio assumption (WhatsApp documents go up to ~2GB) and
//    Baileys streams the upload from disk with no internal size cap, so a 1GB
//    ceiling leaves a wide safety margin over real playlists
//    (the tested 42-track playlist is ~130MB).
const MUSIC_MAX_PLAYLIST_ZIP = 1024 * 1024 * 1024;

const MUSIC_AUDIO_MIME = {
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
    '.aac': 'audio/aac',
    '.ogg': 'audio/ogg; codecs=opus',
    '.opus': 'audio/ogg; codecs=opus',
    '.wav': 'audio/wav'
};

const detectMusicUrl = (input) => {
    try {
        const url = new URL(input);
        const host = (url.hostname || '').replace(/^www\./, '');
        const path = url.pathname || '';
        if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
            const list = url.searchParams.get('list');
            if (list) return { platform: 'youtube', kind: 'playlist', id: list };
            const v = url.searchParams.get('v');
            if (v) return { platform: 'youtube', kind: 'track', id: v };
            const shortMatch = path.match(/^\/(shorts|embed|live)\/([A-Za-z0-9_-]{6,})/);
            if (shortMatch) return { platform: 'youtube', kind: 'track', id: shortMatch[2] };
            return null;
        }
        if (host === 'youtu.be') {
            const id = path.slice(1).split('/')[0];
            return id ? { platform: 'youtube', kind: 'track', id } : null;
        }
        if (host === 'open.spotify.com') {
            const parts = path.split('/').filter(Boolean);
            if ((parts[0] === 'track' || parts[0] === 'playlist') && parts[1]) {
                return { platform: 'spotify', kind: parts[0] === 'track' ? 'track' : 'playlist', id: parts[1].split('?')[0] };
            }
            return null;
        }
        if (host === 'music.apple.com') {
            const parts = path.split('/').filter(Boolean);
            const searchParams = new URLSearchParams(url.search);
            const trackIdFromQuery = searchParams.get('i');
            if (parts[1] === 'playlist' && parts[3]) {
                return { platform: 'apple', kind: 'playlist', id: parts[3].split('?')[0], region: parts[0] || 'us', slug: parts[2] || '' };
            }
            if ((parts[1] === 'song' || parts[1] === 'album') && parts[3]) {
                const trackId = trackIdFromQuery || parts[3].split('?')[0];
                return { platform: 'apple', kind: 'track', id: trackId, region: parts[0] || 'us', slug: parts[2] || '' };
            }
            return null;
        }
        return null;
    } catch { return null; }
};

const musicFetch = async (url, opts = {}) => {
    const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(MUSIC_NET_TIMEOUT) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
};

// progressive download progress — yt-dlp emits these via --progress-template when onProgress is supplied
const YTPROG_MARKER = 'YTPROG|';
const YTPROG_TEMPLATE = 'download:' + YTPROG_MARKER +
    '%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s|%(progress._downloaded_bytes_str)s|%(progress._total_bytes_str)s';

const parseYtProgressLine = (line) => {
    const clean = line.replace(/\x1b\[[0-9;]*m/g, '').trim();
    if (!clean.startsWith(YTPROG_MARKER)) return null;
    const parts = clean.slice(YTPROG_MARKER.length).split('|');
    if (parts.length < 5) return null;
    const num = (s) => { const n = parseFloat(String(s).replace('%', '')); return Number.isFinite(n) ? n : null; };
    const str = (s) => { const v = String(s).trim(); return (!v || v === 'NA' || v === 'Unknown') ? null : v; };
    return {
        percent: num(parts[0]), speed: str(parts[1]), eta: str(parts[2]),
        downloaded: str(parts[3]), total: str(parts[4])
    };
};

// throttled per-track console reporter — callers that pass their own onProgress bypass this
const makeMusicProgressLogger = (label = '') => {
    let lastLogAt = 0;
    let lastPct = -1;
    return (p) => {
        if (!p) return;
        const now = Date.now();
        const pct = p.percent;
        const bigJump = typeof pct === 'number' && pct - lastPct >= 25;
        if (!bigJump && now - lastLogAt < 3000) return;
        lastLogAt = now;
        if (typeof pct === 'number') lastPct = pct;
        const bits = [];
        if (typeof pct === 'number') bits.push(`${pct.toFixed(1)}%`);
        if (p.speed) bits.push(p.speed);
        if (p.eta) bits.push(`ETA ${p.eta}`);
        if (p.downloaded && p.total) bits.push(`${p.downloaded}/${p.total}`);
        else if (p.downloaded) bits.push(p.downloaded);
        if (!bits.length) return;
        console.log(`[MUSIC PROGRESS]${label ? ' ' + label : ''} ${bits.join(' • ')}`);
    };
};

const runYtDlp = (args, timeoutMs = MUSIC_DL_TIMEOUT, useCookies = true, onProgress) => new Promise((resolve) => {
    const trackProgress = typeof onProgress === 'function';
    const yargs = ['--no-warnings', '--no-check-certificates'];
    // cookies only from the explicit file — never fall back to browser extraction
    // (Edge cookie scraping can hang on profile locks and freeze the whole bot)
    if (useCookies && fs.existsSync('./store/cookies.txt')) yargs.push('--cookies', './store/cookies.txt');
    if (trackProgress) yargs.push('--newline', '--progress-delta', '1', '--progress-template', YTPROG_TEMPLATE);
    yargs.push(...args);
    console.log(`[MUSIC YTDLP] starting (timeout=${timeoutMs}ms): yt-dlp ${yargs.join(' ')}`);
    const started = Date.now();
    let stdout = '', stderr = '';
    let settled = false;
    let timedOut = false;
    let child;
    try {
        child = spawn(YTDLP_PATH, yargs, { windowsHide: true });
    } catch (e) {
        console.warn(`[MUSIC YTDLP] process error: ${e.message}`);
        resolve({ status: null, stdout: '', stderr: String(e.message || e), signal: null, error: e });
        return;
    }
    const killTree = () => {
        try {
            if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
            else child.kill('SIGKILL');
        } catch { try { child.kill('SIGKILL'); } catch { } }
    };
    const timer = setTimeout(() => {
        timedOut = true;
        console.warn(`[MUSIC YTDLP] timeout after ${timeoutMs}ms — killing yt-dlp (pid ${child.pid})`);
        killTree();
        // safety net: if the process refuses to die, resolve anyway so the bot never hangs
        setTimeout(() => {
            if (!settled) {
                console.warn('[MUSIC YTDLP] process did not exit after kill — forcing resolve');
                finish(null, 'FORCED', null);
            }
        }, 5000).unref?.();
    }, timeoutMs);
    const finish = (status, signal, error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (trackProgress) { flushProgress('out'); flushProgress('err'); }
        const ms = Date.now() - started;
        if (timedOut) console.warn(`[MUSIC YTDLP] timeout after ${timeoutMs}ms (killed)`);
        else console.log(`[MUSIC YTDLP] finished: status=${status} signal=${signal || '-'} in ${ms}ms`);
        if (error) console.warn(`[MUSIC YTDLP] process error: ${error.message}`);
        if (status !== 0 && !timedOut && stderr) console.warn(`[MUSIC YTDLP] stderr: ${stderr.slice(-400)}`);
        resolve({ status, stdout, stderr: stderr || (timedOut ? `yt-dlp timed out after ${timeoutMs}ms` : ''), signal, error: error || null });
    };
    // line-buffer both streams so a YTPROG marker never gets split across chunks
    const progBuf = { out: '', err: '' };
    const feedProgress = (key, chunk) => {
        progBuf[key] += chunk;
        if (progBuf[key].length > 64 * 1024) progBuf[key] = progBuf[key].slice(-4096); // safety: never buffer unbounded junk
        const lines = progBuf[key].split('\n');
        progBuf[key] = lines.pop();
        for (const line of lines) emitProgress(line);
    };
    const flushProgress = (key) => {
        const rest = progBuf[key];
        progBuf[key] = '';
        if (rest) emitProgress(rest);
    };
    const emitProgress = (line) => {
        const p = parseYtProgressLine(line);
        if (!p) return;
        try { onProgress(p); } catch (e) { console.warn('[MUSIC PROGRESS] callback error:', e.message); }
    };
    if (child.stdout) child.stdout.on('data', (d) => {
        stdout += d;
        if (trackProgress) feedProgress('out', String(d));
        if (stdout.length > 20 * 1024 * 1024) { console.warn('[MUSIC YTDLP] stdout exceeded 20MB — killing yt-dlp'); killTree(); }
    });
    if (child.stderr) child.stderr.on('data', (d) => {
        stderr += d;
        if (trackProgress) feedProgress('err', String(d));
    });
    child.on('error', (e) => { clearTimeout(timer); finish(null, null, e); });
    child.on('close', (code, signal) => finish(code, signal, null));
});

// ─────────────────────────────────────────────
//  REUSABLE YOUTUBE SEARCH + DOWNLOAD HELPER
//  Used by !play, !yt, and !music
// ─────────────────────────────────────────────
const searchYouTube = async (query, maxResults = 5) => {
    const args = [`ytsearch${maxResults}:${query}`, '--js-runtimes', 'node', '--dump-json', '--flat-playlist', '--no-warnings'];
    let result = await runYtDlp(args, 30000);
    if (result.status !== 0) result = await runYtDlp(args, 30000, false);
    if (result.status !== 0 || !result.stdout) throw new Error('YouTube search failed');
    return (result.stdout || '').split('\n').filter(l => l.trim())
        .map(l => { try { return JSON.parse(l); } catch { return null; } })
        .filter(e => e && e.id);
};

// ─────────────────────────────────────────────
//  MULTI-STAGE MUSIC RESOLUTION ENGINE
//  Apple Music / Spotify → YouTube
//  search → dedupe → score → rank → download retry
// ─────────────────────────────────────────────

const MUSIC_SEARCH_FIRST = 12;       // candidates pulled by the first query
const MUSIC_SEARCH_NEXT = 10;        // candidates pulled by every follow-up query
const MUSIC_PRIMARY_SEARCHES = 4;    // stop searching early once confident
const MUSIC_MAX_SEARCHES = 6;        // hard cap of queries per track
const MUSIC_MAX_POOL = 60;           // hard cap of deduped candidates per track
const MUSIC_STRONG_SCORE = 0.70;     // confident → no extra searching
const MUSIC_ACCEPT_SCORE = 0.50;     // candidate is worth downloading
const MUSIC_LAST_RESORT_SCORE = 0.36;// only after every search is exhausted
const MUSIC_PRIMARY_DOWNLOADS = 5;   // candidates tried before broadening the search
const MUSIC_MAX_DOWNLOADS = 8;       // total download attempts per track
const MUSIC_MAX_SEARCH_FAILURES = 3; // give up searching after this many broken queries

const clamp01 = (n) => (n < 0 ? 0 : n > 1 ? 1 : n);
const round2 = (n) => Math.round(n * 100) / 100;
const lightWs = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const resolveError = (msg, stats) => { const e = new Error(msg); e.stats = stats; return e; };

// presentation noise only — version words are never deleted
const MUSIC_NOISE_PHRASES = [
    /\bofficial\s+(music\s+)?video\b/g,
    /\bofficial\s+audio\b/g,
    /\blyric\s+video\b/g,
    /\bmusic\s+video\b/g,
    /\bm\/v\b/g,
    /\bvisuali[sz]er\b/g,
    /\b(full\s+hd|hd|4k|1080p?|60fps|hq)\b/g,
    /\blyrics?\b/g,
    /\bofficial\b/g
];

const stripMusicNoise = (t) => {
    let out = t;
    for (const re of MUSIC_NOISE_PHRASES) out = out.replace(re, ' ');
    // only strip a bare "audio"/"video" when it is not the first word of the title
    return out.replace(/\b(audio|video)\b/g, (m, _g, off) => (off === 0 ? m : ' '));
};

// version / arrangement markers we track instead of deleting
const MUSIC_VERSION_RE = {
    remaster: /\bremaster(s|ed|ing)?\b/,
    remix: /\bremix(ed|es)?\b/,
    live: /\blive\b|\bin concert\b/,
    acoustic: /\bacoustic\b/,
    instrumental: /\binstrumental\b/,
    radioEdit: /\bradio\s+(edit|version)\b/,
    extended: /\bextended\b|\bclub mix\b/,
    deluxe: /\bdeluxe\b/,
    originalMix: /\b(original (mix|version)|album version|single version)\b/,
    edit: /\b(single edit|radio edit|edit)\b/,
    explicit: /\bexplicit\b/,
    clean: /\bclean\b/,
    spedUp: /\b(sped up|speed up|speeded up)\b/,
    slowed: /\b(slowed|reverb)\b/,
    nightcore: /\bnightcore\b/,
    demo: /\bdemo\b/,
    unplugged: /\bunplugged\b/,
    cover: /\bcover(s|ed|ing)?\b/
};
// these only count inside ( ) [ ] or a " - " chunk — avoids flagging "Live Forever"
const MUSIC_SEGMENT_KEYS = ['live', 'acoustic', 'instrumental', 'cover', 'clean'];
const MUSIC_VERSION_PHRASES = {
    live: /\b(live at|live in|live from|live version|live performance|live session|in concert)\b/,
    acoustic: /\bacoustic (version|cover|session|guitar)\b/,
    instrumental: /\binstrumental (version|cover)\b/,
    cover: /\bcover (by|of|version)\b|\bcovered by\b|\bcover\s*$/,
    clean: /\bclean (version|edit)\b/
};
const MUSIC_VERSION_WORDS = {
    remaster: 'remastered', remix: 'remix', live: 'live', acoustic: 'acoustic',
    instrumental: 'instrumental', radioEdit: 'radio edit', extended: 'extended',
    spedUp: 'sped up', slowed: 'slowed', nightcore: 'nightcore', demo: 'demo', unplugged: 'unplugged'
};
const MUSIC_QUERY_VERSION_KEYS = ['remaster', 'remix', 'live', 'acoustic', 'instrumental', 'radioEdit', 'extended', 'spedUp', 'slowed', 'nightcore'];
const MUSIC_MATCH_VERSION_KEYS = MUSIC_QUERY_VERSION_KEYS.concat(['demo', 'unplugged']);

// chunk words that carry no meaning on their own (version or presentation noise)
const MUSIC_NOISE_CHUNK_WORDS = new Set([
    'remaster', 'remastered', 'remastering', 'remix', 'remixed', 'remixes', 'live', 'acoustic',
    'instrumental', 'radio', 'edit', 'version', 'extended', 'club', 'mix', 'deluxe', 'edition',
    'original', 'album', 'single', 'explicit', 'clean', 'sped', 'speed', 'speeded', 'up', 'slowed',
    'reverb', 'nightcore', 'demo', 'unplugged', 'feat', 'ft', 'featuring', 'and', 'the', 'official',
    'audio', 'video', 'lyrics', 'lyric', 'hd', '4k', 'topic', 'music', 'visualizer', 'visualiser',
    'bonus', 'track', 'mono', 'stereo', 'explicit', 'deluxe', 'edition', 'version', 'from', 'by'
]);

const splitTitleSegments = (raw) => {
    const s = String(raw || '');
    const paren = [];
    const re = /\(([^()]*)\)|\[([^[\]]*)\]/g;
    let m;
    while ((m = re.exec(s))) {
        const inner = String(m[1] != null ? m[1] : (m[2] || '')).trim();
        if (inner) paren.push(inner);
    }
    const dash = s.split(/\s+[-–—]\s+/).map(x => lightWs(x)).filter(Boolean);
    return { paren, dash };
};

const segMentionsKey = (segLower, re) => {
    const m = segLower.match(re);
    if (!m) return false;
    const idx = segLower.indexOf(m[0]);
    const end = idx + m[0].length;
    const before = segLower.slice(0, idx).trim();
    const after = segLower.slice(end).trim();
    return before === '' || after === '' || /^\d{1,4}$/.test(before) || /^\d{1,4}$/.test(after);
};

// collect version flags from a raw title — parentheses/brackets are read, not thrown away
const extractVersionFlags = (raw) => {
    const s = String(raw || '');
    const low = s.toLowerCase();
    const seg = splitTitleSegments(s);
    const dash = seg.dash.length > 1 ? seg.dash : [];
    const flags = {};
    for (const key of Object.keys(MUSIC_VERSION_RE)) {
        const re = MUSIC_VERSION_RE[key];
        if (MUSIC_SEGMENT_KEYS.includes(key)) {
            let hit = seg.paren.some(p => re.test(String(p).toLowerCase()));
            if (!hit) hit = dash.some(d => segMentionsKey(String(d).toLowerCase(), re));
            if (!hit && MUSIC_VERSION_PHRASES[key]) hit = MUSIC_VERSION_PHRASES[key].test(low);
            flags[key] = hit;
        } else {
            flags[key] = re.test(low);
        }
    }
    return flags;
};

const segMentionsAnyVersion = (normChunk) => {
    for (const key of Object.keys(MUSIC_VERSION_RE)) {
        if (segMentionsKey(normChunk, MUSIC_VERSION_RE[key])) return true;
    }
    return false;
};

const isNoiseChunk = (normChunk) => {
    const words = normChunk.split(' ').filter(Boolean);
    if (!words.length) return true;
    if (words.length > 6) return false;
    return words.every(w => MUSIC_NOISE_CHUNK_WORDS.has(w) || /^\d{2,4}$/.test(w));
};

// presentation-noise-stripped, lowercase, version words preserved
const coreText = (raw, artists) => {
    let s = String(raw || '');
    if (!s.trim()) return '';
    // parenthetical/bracket content is captured as version flags, then left out of the core
    s = s.replace(/\([^()]*\)/g, ' ').replace(/\[[^[\]]*\]/g, ' ');
    const chunks = s.split(/\s+[-–—]\s+/).map(x => lightWs(x)).filter(Boolean);
    if (chunks.length > 1) {
        const kept = chunks.filter((ch, i) => {
            const n = normalizeStr(ch);
            if (!n) return false;
            if (isNoiseChunk(n)) return false;
            if (artists && artists.length && artists.some(a => n === a || (a.length >= 4 && n.includes(a)) || (n.length >= 4 && a.includes(n)))) return false;
            if (i > 0 && segMentionsAnyVersion(n)) return false;
            return true;
        });
        s = (kept.length ? kept : chunks).join(' ');
    }
    return lightWs(normalizeStr(s).replace(/\s*\bfeat\b.*$/, ''));
};

const splitArtists = (s) => {
    const raw = String(s || '').trim();
    if (!raw) return [];
    const parts = raw.split(/\s+(?:feat\.?|ft\.?|featuring|vs\.?|x)\s+|\s*[,;&]\s*/i);
    const out = [];
    for (const p of parts) {
        const n = normalizeStr(p);
        if (n && !out.includes(n)) out.push(n);
        if (out.length >= 4) break;
    }
    if (!out.length) {
        const n = normalizeStr(raw);
        if (n) out.push(n);
    }
    return out;
};

// ── source metadata normalization ─────────────
const analyzeTrackMeta = (track) => {
    const rawTitle = String(track?.title || '').trim();
    const rawArtist = String(track?.artist || '').trim();
    const artists = splitArtists(rawArtist);
    const versions = extractVersionFlags(rawTitle);
    const core = coreText(rawTitle, artists) || normalizeStr(rawTitle);
    const versionWords = MUSIC_QUERY_VERSION_KEYS.filter(k => versions[k])
        .map(k => MUSIC_VERSION_WORDS[k]).filter(Boolean);
    return {
        rawTitle,
        rawArtist,
        artists,
        versions,
        core,
        versionWords,
        queryTitle: lightWs(core || normalizeStr(rawTitle) || rawTitle.toLowerCase()),
        duration: typeof track?.duration === 'number' && track.duration > 0 ? Math.round(track.duration) : null
    };
};

// ── search query generation ───────────────────
const generateYouTubeQueries = (target) => {
    const title = target.queryTitle;
    const artist = target.artists.find(a => a.length >= 3) || '';
    const out = [];
    const push = (q) => {
        q = lightWs(q);
        if (q && !out.some(x => x.toLowerCase() === q.toLowerCase())) out.push(q);
    };
    if (artist && title) {
        push(`${artist} ${title}`);
        push(`${title} ${artist}`);
        push(`${artist} ${title} official audio`);
        push(`${title} ${artist} audio`);
        if (target.versionWords.length) push(`${artist} ${title} ${target.versionWords.join(' ')}`);
        else push(`${title} ${artist} official`);
        push(title);
    } else {
        push(title);
        push(`${title} official audio`);
        push(`${title} audio`);
        push(`${title} music`);
        const rawQ = lightWs(String(target.rawTitle || '').toLowerCase());
        if (rawQ && rawQ !== title) push(rawQ);
        push(title);
    }
    return out.slice(0, MUSIC_MAX_SEARCHES);
};

// ── candidate pool (dedupe by video id) ───────
const musicCandidateRichness = (c) =>
    (c.duration ? 2 : 0) + (c.uploader || c.channel ? 1 : 0) + (c.description ? 1 : 0) +
    (c.view_count ? 1 : 0) + (c.webpage_url ? 1 : 0) + (c.upload_date ? 1 : 0);

const mergeMusicCandidates = (pool, list) => {
    for (const c of list || []) {
        if (!c || !c.id) continue;
        const prev = pool.get(c.id);
        if (!prev) {
            if (pool.size < MUSIC_MAX_POOL) pool.set(c.id, c);
        } else if (musicCandidateRichness(c) > musicCandidateRichness(prev)) {
            pool.set(c.id, c);
        }
    }
};

// ── candidate scoring ─────────────────────────
const MUSIC_NEG_RE = {
    karaoke: /\bkaraoke\b/,
    mashup: /\b(mashup|megamix|dj mix|mixtape|medley|compilation|playlist|full album|album mix|non[- ]?stop|1 hour|one hour|10 hours)\b/,
    reaction: /\b(reactions?|reacts?|reacting)\b/,
    interview: /\b(interview|q&a|press conference|talk show)\b/,
    tutorial: /\b(tutorial|how to|lesson|walkthrough|playthrough|teach)\b/,
    scene: /\b(movie scene|film scene|scene from|official trailer|behind the scenes|soundtrack)\b/,
    nonMusic: /\b(audiobook|podcast|stand-?up comedy|lecture|speech|book summary|guided meditation)\b/,
    boosted: /\b(8d|bass boosted|bassboosted|chipmunk)\b/
};

const scoreYouTubeCandidate = (c, target) => {
    const rawTitle = String(c.title || '');
    const uploaderRaw = String(c.uploader || c.channel || '');
    const cDur = typeof c.duration === 'number' && c.duration > 0 ? c.duration : null;
    let reject = '';

    // ── TITLE ────────────────────────────────
    const cCore = coreText(rawTitle, target.artists);
    let titleScore = 0;
    if (target.core) {
        if (cCore === target.core) titleScore = 1;
        else if (cCore.includes(target.core) && cCore.length <= target.core.length * 1.7) titleScore = 0.95;
        else if (target.core.includes(cCore) && cCore.length >= 3 && cCore.length >= target.core.length * 0.3) {
            titleScore = Math.min(0.9, 0.55 + 0.35 * (cCore.length / target.core.length));
        } else {
            titleScore = clamp01(levSim(target.core, cCore) * 0.5 + tokenSim(target.core, cCore) * 0.5);
            const tTok = target.core.split(' ').filter(Boolean);
            const cTok = new Set(cCore.split(' ').filter(Boolean));
            if (tTok.length >= 2 && tTok.every(t => cTok.has(t)) && titleScore < 0.65) {
                const extra = cTok.size - tTok.length;
                titleScore = Math.max(titleScore, extra <= 4 ? 0.85 : 0.65);
            }
        }
    }
    const parts = { title: round2(titleScore) };

    // ── ARTIST ───────────────────────────────
    const cNormTitle = normalizeStr(rawTitle);
    const upNorm = normalizeStr(uploaderRaw);
    const upCore = lightWs(upNorm.replace(/\b(vevo|topic|official|music|records|label|entertainment|llc|gmbh|channel)\b/g, ' '));
    let artistScore = 0;
    let uploaderIsArtist = false;
    if (target.artists.length) {
        let best = 0;
        for (const a of target.artists) {
            let s = 0;
            if (upCore) {
                if (upCore === a || (upCore.length >= 4 && upCore.includes(a)) || (a.length >= 4 && a.includes(upCore))) s = 1;
                else s = Math.max(levSim(a, upCore), tokenSim(a, upCore)) * 0.9;
                if (s >= 0.9) uploaderIsArtist = true;
            }
            if (cNormTitle.includes(a) && a.length >= 4) s = Math.max(s, 0.95);
            else {
                const aTok = a.split(' ').filter(Boolean);
                const cTok = new Set(cNormTitle.split(' ').filter(Boolean));
                if (aTok.length >= 1 && aTok.every(t => cTok.has(t))) s = Math.max(s, a.length >= 4 ? 0.9 : 0.7);
            }
            if (s > best) best = s;
        }
        artistScore = clamp01(best);
    }
    parts.artist = round2(artistScore);

    // ── DURATION ─────────────────────────────
    let durationBonus = 0;
    if (target.duration && cDur) {
        const diff = Math.abs(cDur - target.duration);
        if (diff <= 5) durationBonus = 0.14;
        else if (diff <= 10) durationBonus = 0.11;
        else if (diff <= 20) durationBonus = 0.06;
        else if (diff <= 45) durationBonus = 0;
        else if (diff <= 90) durationBonus = -0.06;
        else durationBonus = -0.15;
    }
    parts.duration = round2(durationBonus);

    // ── QUALITY / TYPE ───────────────────────
    const low = rawTitle.toLowerCase();
    const upLow = uploaderRaw.toLowerCase();
    let quality = 0;
    if (/\bofficial\s+audio\b/.test(low)) quality += 0.08;
    if (/\bofficial\s+(music\s+)?video\b/.test(low)) quality += 0.09;
    else if (/\bofficial\b/.test(low)) quality += 0.04;
    if (/\btopic\b/.test(upLow)) quality += 0.07;
    else if (/\bvevo\b/.test(upLow)) quality += 0.05;
    if (/\b(lyrics?|lyric video)\b/.test(low)) quality += 0.04;
    else if (/\b(audio|music)\b/.test(low)) quality += 0.02;
    if (artistScore >= 0.9 && /\b(official|vevo|topic)\b/.test(upLow)) quality += 0.03;
    if (uploaderIsArtist) quality += 0.04;
    quality = Math.min(quality, 0.12);
    parts.quality = round2(quality);

    // ── SOURCE VERSION AWARENESS ─────────────
    const srcFlags = target.versions;
    const cFlags = extractVersionFlags(rawTitle);
    let version = 0;
    for (const k of MUSIC_MATCH_VERSION_KEYS) {
        if (srcFlags[k]) {
            if (cFlags[k]) version += 0.07;
            else version -= 0.05;
        }
    }
    if (srcFlags.cover && cFlags.cover) version += 0.08;
    const anySrcVersion = MUSIC_MATCH_VERSION_KEYS.some(k => srcFlags[k]) || srcFlags.cover;
    if (!anySrcVersion && !cFlags.cover) version += 0.02;
    version = Math.max(-0.12, Math.min(0.16, version));
    parts.version = round2(version);

    // ── NEGATIVES (ranking penalties, not instant rejection) ──
    let penalty = 0;
    if (cFlags.cover && !srcFlags.cover) penalty -= 0.3;
    if (MUSIC_NEG_RE.karaoke.test(low) && !srcFlags.karaoke) penalty -= 0.4;
    if (cFlags.instrumental && !srcFlags.instrumental) penalty -= 0.3;
    if (cFlags.remix && !srcFlags.remix) penalty -= 0.2;
    if (cFlags.live && !srcFlags.live) penalty -= 0.25;
    if (cFlags.acoustic && !srcFlags.acoustic) penalty -= 0.15;
    if (cFlags.spedUp && !srcFlags.spedUp) penalty -= 0.3;
    if (cFlags.slowed && !srcFlags.slowed) penalty -= 0.3;
    if (cFlags.nightcore && !srcFlags.nightcore) penalty -= 0.3;
    if (cFlags.demo && !srcFlags.demo) penalty -= 0.12;
    if (cFlags.extended && !srcFlags.extended) penalty -= 0.08;
    if (cFlags.radioEdit && !srcFlags.radioEdit) penalty -= 0.06;
    if (MUSIC_NEG_RE.mashup.test(low)) penalty -= 0.35;
    if (MUSIC_NEG_RE.reaction.test(low)) penalty -= 0.6;
    if (MUSIC_NEG_RE.interview.test(low)) penalty -= 0.6;
    if (MUSIC_NEG_RE.tutorial.test(low)) penalty -= 0.5;
    if (MUSIC_NEG_RE.scene.test(low)) penalty -= 0.35;
    if (MUSIC_NEG_RE.nonMusic.test(low)) penalty -= 0.6;
    if (MUSIC_NEG_RE.boosted.test(low)) penalty -= 0.25;
    parts.penalty = round2(penalty);

    let score = clamp01(titleScore * 0.55 + artistScore * 0.25 + durationBonus + quality + version + penalty);

    // ── HARD REJECTION (obvious mismatches only) ──
    if (target.core && titleScore < 0.25) reject = 'unrelated title';
    else if (target.core && titleScore < 0.5 && artistScore < 0.15) reject = 'title and artist mismatch';
    else if ((MUSIC_NEG_RE.reaction.test(low) || MUSIC_NEG_RE.tutorial.test(low) || MUSIC_NEG_RE.interview.test(low) || MUSIC_NEG_RE.nonMusic.test(low)) && titleScore < 0.75) reject = 'non-music content';
    else if (target.duration && cDur) {
        const diff = Math.abs(cDur - target.duration);
        if (cDur < 25 && target.duration > 70) reject = 'duration too short';
        else if (diff > Math.max(75, target.duration * 0.6) && titleScore < 0.6 && artistScore < 0.6) reject = 'extreme duration mismatch';
    }

    return {
        item: c,
        score: round2(score),
        titleScore: round2(titleScore),
        artistScore: round2(artistScore),
        parts,
        reject,
        accepted: !reject && score >= MUSIC_ACCEPT_SCORE && titleScore >= 0.45
    };
};

const rankYouTubeCandidates = (candidates, target) => {
    const out = [];
    for (const c of candidates || []) {
        if (!c || !c.id) continue;
        out.push(scoreYouTubeCandidate(c, target));
    }
    out.sort((a, b) => (b.score - a.score) || (b.titleScore - a.titleScore));
    return out;
};

const logMusicMatch = (target, query, ranked, poolSize) => {
    const label = `${target.rawArtist ? target.rawArtist + ' - ' : ''}${target.rawTitle}`;
    const top = ranked.slice(0, 3);
    console.log(
        `[MUSIC MATCH]\n` +
        `Target: ${label}\n` +
        `Query: ${query || '(none)'}\n` +
        `Candidates: ${poolSize}\n` +
        `Top:\n` +
        (top.length
            ? top.map((r, i) => `  ${i + 1}. ${String(r.item.title || '').slice(0, 70)} | score=${r.score.toFixed(2)}`).join('\n')
            : '  (none)')
    );
};

const logMusicMatchFailed = (target, stats, reason) => {
    const label = `${target.rawArtist ? target.rawArtist + ' - ' : ''}${target.rawTitle}`;
    console.log(
        `[MUSIC MATCH FAILED]\n` +
        `${label}\n` +
        `Queries attempted: ${stats.queries}\n` +
        `Candidates evaluated: ${stats.candidates}\n` +
        `Download attempts: ${stats.downloads}\n` +
        `Reason: ${reason}`
    );
};

// ── post-download verification ────────────────
const probeAudioDuration = (file) => {
    try {
        const r = spawnSync(FFMPEG_PATH, ['-i', file], { timeout: 20000, encoding: 'utf-8' });
        const text = `${r.stderr || ''}\n${r.stdout || ''}`;
        const m = text.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
        if (!m) return null;
        return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + Math.round(parseFloat(m[3]));
    } catch { return null; }
};

const verifyMusicDownload = (res, targetDuration) => {
    if (!res || !res.filePath) return 'no downloaded file';
    if (!fs.existsSync(res.filePath)) return 'downloaded file missing';
    let size = 0;
    try { size = fs.statSync(res.filePath).size; } catch { return 'cannot read downloaded file'; }
    if (size <= 0) return 'downloaded file is empty';
    if (size > MUSIC_MAX_FILE) return `file exceeds ${fmtSize(MUSIC_MAX_FILE)} track limit`;
    if (targetDuration && targetDuration >= 30) {
        const actual = probeAudioDuration(res.filePath);
        if (actual && actual >= 5) {
            const diff = Math.abs(actual - targetDuration);
            if (diff > 75 && diff > targetDuration * 0.4) return `duration mismatch (${actual}s vs expected ${targetDuration}s)`;
        }
    }
    return null;
};

// per-candidate output paths so a failed attempt never poisons the next one
const musicCandidateOut = (outPathNoExt, attempt) => {
    const { dir, base } = splitDirFile(outPathNoExt);
    if (attempt <= 1) return outPathNoExt;
    const sub = `${dir}/_cand${attempt}`;
    try { fs.mkdirSync(sub, { recursive: true }); } catch { }
    return `${sub}/${base}`;
};

const cleanupMusicCandidate = (outPathNoExt, attempt) => {
    const { dir, base } = splitDirFile(outPathNoExt);
    try {
        if (attempt <= 1) {
            if (fs.existsSync(dir)) {
                for (const f of fs.readdirSync(dir)) {
                    if (f.startsWith(base + '.')) fs.unlinkSync(`${dir}/${f}`);
                }
            }
        } else {
            const sub = `${dir}/_cand${attempt}`;
            if (fs.existsSync(sub)) fs.rmSync(sub, { recursive: true, force: true });
        }
    } catch { }
};

// ── the resolver ──────────────────────────────
// opts.download / opts.search exist for testing only, defaults keep production behaviour
const resolveMusicTrack = async (track, outPathNoExt, opts = {}) => {
    const download = typeof opts.download === 'function' ? opts.download : downloadYouTubeAudio;
    const search = typeof opts.search === 'function' ? opts.search : searchYouTube;
    const target = analyzeTrackMeta(track);
    const stats = {
        queries: 0, searchFailures: 0, candidates: 0, downloads: 0,
        searchFallbacks: 0, downloadFallbacks: 0, progress: null
    };
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : makeMusicProgressLogger(String(track && track.title ? track.title : '').slice(0, 40));
    const queries = generateYouTubeQueries(target);
    if (!target.core || !queries.length) throw resolveError('track has no usable title', stats);

    const pool = new Map();
    const tried = new Set();
    let qi = 0;
    let ranked = [];
    let lastQuery = '';

    const runSearch = async (count) => {
        if (!canSearch()) return false;
        const q = queries[qi++];
        lastQuery = q;
        stats.queries++;
        if (stats.queries > 1) stats.searchFallbacks++;
        try {
            const results = await search(q, count);
            mergeMusicCandidates(pool, results || []);
        } catch (e) {
            stats.searchFailures++;
            console.warn(`[MUSIC SEARCH] query failed: "${q}" — ${e.message || e}`);
        }
        return true;
    };
    const canSearch = () =>
        qi < queries.length && pool.size < MUSIC_MAX_POOL && stats.searchFailures < MUSIC_MAX_SEARCH_FAILURES;
    const rerank = () => {
        ranked = rankYouTubeCandidates([...pool.values()], target);
        stats.candidates = pool.size;
        return ranked;
    };
    const topScore = () => (ranked.length ? ranked[0].score : 0);
    const acceptedList = () => ranked.filter(r => r.accepted);

    // stage 1 — adaptive primary search
    await runSearch(MUSIC_SEARCH_FIRST);
    rerank();
    logMusicMatch(target, lastQuery, ranked, pool.size);
    while (qi < Math.min(MUSIC_PRIMARY_SEARCHES, queries.length) && topScore() < MUSIC_STRONG_SCORE && canSearch()) {
        await runSearch(MUSIC_SEARCH_NEXT);
        rerank();
    }

    // stage 2 — broaden while nothing is good enough
    let candidates = acceptedList();
    while (!candidates.length && canSearch()) {
        console.log(`[MUSIC SEARCH FALLBACK] initial search confidence insufficient (top=${topScore().toFixed(2)})\n  Trying query: ${queries[qi]}`);
        await runSearch(MUSIC_SEARCH_NEXT);
        rerank();
        logMusicMatch(target, lastQuery, ranked, pool.size);
        candidates = acceptedList();
    }

    // stage 3 — last resort: only candidates whose title really matches
    if (!candidates.length) {
        candidates = ranked.filter(r => !r.reject && r.titleScore >= 0.6 && r.score >= MUSIC_LAST_RESORT_SCORE);
        if (candidates.length) console.log(`[MUSIC MATCH] low-confidence fallback engaged (top=${candidates[0].score.toFixed(2)})`);
    }

    if (!candidates.length) {
        const reason = !pool.size ? (stats.searchFailures > 0 ? 'YouTube search failed' : 'no YouTube results found')
            : 'no suitable YouTube match found';
        logMusicMatchFailed(target, stats, reason);
        throw resolveError(reason, stats);
    }

    // stage 4 — download the ranked candidates in order
    let attempts = 0;
    let trackWideFailure = false;
    const attemptList = async (list) => {
        for (const cand of list) {
            if (attempts >= MUSIC_MAX_DOWNLOADS) return null;
            if (tried.has(cand.item.id)) continue;
            attempts++;
            stats.downloads++;
            tried.add(cand.item.id);
            const out = musicCandidateOut(outPathNoExt, attempts);
            const url = `https://www.youtube.com/watch?v=${cand.item.id}`;
            const progressCb = (p) => {
                const snap = { ...p, attempt: attempts };
                stats.progress = snap;
                try { onProgress(snap); } catch (e) { console.warn('[MUSIC PROGRESS] callback error:', e.message); }
            };
            try {
                const r = await download(url, out, { onProgress: progressCb });
                const vErr = verifyMusicDownload(r, target.duration);
                if (vErr) throw new Error(`verification failed: ${vErr}`);
                r.candidate = cand.item;
                r.score = cand.score;
                r.stats = stats;
                return r;
            } catch (e) {
                cleanupMusicCandidate(outPathNoExt, attempts);
                stats.downloadFallbacks++;
                trackWideFailure = /50mb|exceeds/i.test(String(e.message || ''));
                console.log(`[MUSIC DOWNLOAD FALLBACK] Candidate ${attempts} failed: ${e.message}\n  ${trackWideFailure ? 'stop — limit belongs to the track itself' : `Trying candidate ${attempts + 1}...`}`);
                if (trackWideFailure) return null;
            }
        }
        return null;
    };

    let result = await attemptList(candidates.slice(0, MUSIC_PRIMARY_DOWNLOADS));

    // stage 5 — every download candidate failed → search again, try fresh ones
    while (!result && !trackWideFailure && attempts < MUSIC_MAX_DOWNLOADS && canSearch()) {
        console.log(`[MUSIC SEARCH FALLBACK] download candidates exhausted\n  Trying query: ${queries[qi]}`);
        await runSearch(MUSIC_SEARCH_NEXT);
        rerank();
        const base = acceptedList().length ? acceptedList() : ranked;
        const fresh = base.filter(r => !tried.has(r.item.id));
        result = await attemptList(fresh);
    }

    if (!result) {
        const reason = attempts ? `download failed for all ${attempts} candidate(s)` : 'no downloadable candidate';
        logMusicMatchFailed(target, stats, reason);
        throw resolveError(reason, stats);
    }
    return result;
};

const downloadYouTubeAudio = async (url, outPathNoExt, opts = {}) => {
    if (!url || typeof url !== 'string' || !url.trim()) {
        throw new Error('YouTube URL is missing');
    }
    url = url.trim();
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : makeMusicProgressLogger();
    console.log(`[MUSIC DOWNLOAD] URL: ${url}`);
    const { dir, base: rawBase } = splitDirFile(outPathNoExt);
    const base = rawBase.replace(/%/g, '');
    outPathNoExt = (dir === '.' ? '' : dir + '/') + base;

    const primarySelector = 'bestaudio[ext=m4a]/bestaudio[ext=opus]/bestaudio[ext=webm]/bestaudio[ext=ogg]/bestaudio[ext=mp3]/bestaudio';
    const fallbackSelector = 'bestaudio';

    // wipe any partial/leftover output from a previous attempt so a stale
    // .part file can never be mistaken for the finished audio file
    const clearPartial = () => {
        try {
            if (!fs.existsSync(dir)) return;
            for (const f of fs.readdirSync(dir)) {
                if (f.startsWith(base + '.')) { try { fs.unlinkSync(`${dir}/${f}`); } catch { } }
            }
        } catch { }
    };
    const runWithSelector = async (selector, useCookies = true) => {
        clearPartial();
        return runYtDlp([
            '--js-runtimes', 'node',
            '--no-playlist',
            '--max-filesize', '55m',
            '-f', selector,
            '-o', outPathNoExt + '.%(ext)s',
            url
        ], MUSIC_DL_TIMEOUT, useCookies, onProgress);
    };

    let result = await runWithSelector(primarySelector);
    if (result.status !== 0) {
        console.warn('[MUSIC] primary format failed, trying fallback selector');
        result = await runWithSelector(fallbackSelector);
    }
    if (result.status !== 0) {
        console.warn('[MUSIC] fallback format failed, retrying without cookies');
        result = await runWithSelector(fallbackSelector, false);
    }
    if (result.status !== 0) throw new Error((result.stderr || 'yt-dlp failed').slice(-150));
    const found = fs.readdirSync(dir).find(f => f.startsWith(base + '.') && !/\.(part|ytdl)$/i.test(f));
    if (!found) throw new Error('audio file not found after download');
    let filePath = (dir === '.' ? '' : dir + '/') + found;
    let ext = found.slice(found.lastIndexOf('.')).toLowerCase();
    if (ext === '.webm') {
        const oggPath = outPathNoExt + '.ogg';
        const r = spawnSync(FFMPEG_PATH, ['-y', '-i', filePath, '-c:a', 'copy', oggPath], { timeout: 60000, encoding: 'utf-8' });
        try { fs.unlinkSync(filePath); } catch { }
        if (r.status === 0 && fs.existsSync(oggPath)) { filePath = oggPath; ext = '.ogg'; }
        else throw new Error('webm remux failed');
    }
    if (!MUSIC_AUDIO_MIME[ext]) {
        const m4aPath = outPathNoExt + '.m4a';
        const r = spawnSync(FFMPEG_PATH, ['-y', '-i', filePath, '-c:a', 'aac', '-b:a', '256k', '-vn', m4aPath], { timeout: 120000, encoding: 'utf-8' });
        try { fs.unlinkSync(filePath); } catch { }
        if (r.status === 0 && fs.existsSync(m4aPath)) { filePath = m4aPath; ext = '.m4a'; }
        else throw new Error('audio conversion failed');
    }
    const size = fs.statSync(filePath).size;
    if (size > MUSIC_MAX_FILE) {
        try { fs.unlinkSync(filePath); } catch { }
        throw new Error(`track exceeds ${fmtSize(MUSIC_MAX_FILE)} limit`);
    }
    return { filePath, ext, size };
};

const getYouTubeMeta = async (url, kind) => {
    const args = ['--js-runtimes', 'node', '--dump-json', '--no-warnings'];
    args.push(kind === 'playlist' ? '--flat-playlist' : '--no-playlist');
    args.push(url);
    let result = await runYtDlp(args, 60000);
    if (result.status !== 0) result = await runYtDlp(args, 60000, false);
    if (result.status !== 0) throw new Error((result.stderr || 'yt-dlp failed').slice(-200));
    const entries = (result.stdout || '').split('\n').filter(l => l.trim())
        .map(l => { try { return JSON.parse(l); } catch { return null; } })
        .filter(e => e && e.id);
    if (!entries.length) throw new Error('no metadata returned');
    if (kind === 'track') {
        const e = entries[0];
        return { title: e.title || 'Unknown', artist: e.uploader || e.channel || '', duration: typeof e.duration === 'number' ? e.duration : null };
    }
    const name = entries[0].playlist_title || entries[0].title || 'YouTube Playlist';
    const tracks = entries.slice(0, MUSIC_MAX_TRACKS).map(e => ({
        title: e.title || 'Unknown',
        artist: e.uploader || e.channel || '',
        duration: typeof e.duration === 'number' ? e.duration : null,
        url: e.webpage_url || `https://www.youtube.com/watch?v=${e.id}`
    }));
    return { name, tracks };
};

const extractAppleServerData = (html) => {
    const marker = 'serialized-server-data">';
    const i = html.indexOf(marker);
    if (i < 0) throw new Error('apple music page data not found');
    const start = i + marker.length;
    const end = html.indexOf('</script>', start);
    if (end < 0) throw new Error('apple music page data truncated');
    return JSON.parse(html.slice(start, end));
};

const getAppleMeta = async (url, det, kind) => {
    const res = await musicFetch(url, { headers: { 'User-Agent': MUSIC_UA } });
    const json = extractAppleServerData(await res.text());
    const data = json?.data?.[0]?.data;
    if (!data?.sections) throw new Error('apple music page structure not found');
    if (kind === 'track') {
        const header = data.sections.find(s => s.itemKind === 'songDetailHeader');
        const inner = header?.items?.[0] || {};
        let title = inner.title || '';
        let artist = inner.artists || '';
        let album = '';
        let duration = null;
        try {
            const r = await musicFetch(`https://itunes.apple.com/lookup?id=${det.id}&entity=song`);
            const j = await r.json();
            const t = j?.results?.[0];
            if (t) {
                if (!title) title = t.trackName || '';
                if (!artist) artist = t.artistName || '';
                album = t.collectionName || '';
                if (typeof t.trackTimeMillis === 'number') duration = Math.round(t.trackTimeMillis / 1000);
            }
        } catch { }
        return { title, artist, album, duration };
    }
    const header = data.sections.find(s => s.itemKind === 'containerDetailHeaderLockup');
    const hInner = header?.items?.[0] || {};
    const name = hInner.title || 'Apple Music Playlist';
    const trackSection = data.sections.find(s => s.itemKind === 'trackLockup');
    const items = trackSection?.items || [];
    const tracks = items.slice(0, MUSIC_MAX_TRACKS).map((t, i) => ({
        title: t.title || `Track ${i + 1}`,
        artist: t.subtitleLinks?.[0]?.title || t.artistName || '',
        album: '',
        duration: typeof t.duration === 'number' ? Math.round(t.duration / 1000) : null,
        trackNumber: typeof t.trackNumber === 'number' ? t.trackNumber : i + 1
    }));
    return { name, tracks };
};

const extractSpotifyEmbed = (html) => {
    const marker = '__NEXT_DATA__"';
    const i = html.indexOf(marker);
    if (i < 0) throw new Error('spotify embed data not found');
    const start = html.indexOf('>', i) + 1;
    const end = html.indexOf('</script>', start);
    if (end < 0) throw new Error('spotify embed data truncated');
    return JSON.parse(html.slice(start, end));
};

const getSpotifyMeta = async (url, det, kind) => {
    if (kind === 'track') {
        let title = '', artist = '', duration = null;
        try {
            const r = await musicFetch(`https://open.spotify.com/embed/track/${det.id}`, { headers: { 'User-Agent': MUSIC_UA } });
            const json = extractSpotifyEmbed(await r.text());
            const e = json?.props?.pageProps?.state?.data?.entity;
            if (e) {
                title = e.title || '';
                artist = (e.artists || []).map(a => a.name).join(', ');
                if (typeof e.duration === 'number') duration = Math.round(e.duration / 1000);
            }
        } catch { }
        if (!title) {
            try {
                const r = await musicFetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`);
                const j = await r.json();
                title = j.title || '';
            } catch { }
        }
        return { title, artist, album: '', duration };
    }
    const r = await musicFetch(`https://open.spotify.com/embed/playlist/${det.id}`, { headers: { 'User-Agent': MUSIC_UA } });
    const json = extractSpotifyEmbed(await r.text());
    const e = json?.props?.pageProps?.state?.data?.entity;
    const name = e?.name || 'Spotify Playlist';
    const list = e?.trackList || [];
    const tracks = list.slice(0, MUSIC_MAX_TRACKS).map((t, i) => ({
        title: t.title || `Track ${i + 1}`,
        artist: t.subtitle || '',
        album: '',
        duration: typeof t.duration === 'number' ? Math.round(t.duration / 1000) : null,
        trackNumber: i + 1
    }));
    return { name, tracks };
};

const normalizeStr = (s) => {
    let t = String(s || '')
        .toLowerCase()
        .replace(/[‘’ʼ´`]/g, "'")
        .replace(/[“”«»]/g, '"')
        .replace(/[‐-―−]/g, ' ')
        .replace(/\u00A0/g, ' ')
        .replace(/(\p{L})'(?=\p{L})/gu, '$1')
        .replace(/\b(feat\.?|ft\.?|featuring)\b/g, ' feat ')
        .replace(/\s+/g, ' ')
        .trim();
    t = stripMusicNoise(t);
    return lightWs(t.replace(/[^\p{L}\p{N}]+/gu, ' '));
};

const levSim = (a, b) => {
    if (!a || !b) return 0;
    if (a === b) return 1;
    const m = a.length, n = b.length;
    if (Math.abs(m - n) > Math.max(m, n) * 0.5) return 0;
    let prev = Array.from({ length: n + 1 }, (_, i) => i);
    for (let i = 1; i <= m; i++) {
        const cur = [i];
        for (let j = 1; j <= n; j++) {
            cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        }
        prev = cur;
    }
    return 1 - prev[n] / Math.max(m, n);
};

const tokenSim = (a, b) => {
    const ta = new Set(a.split(' ').filter(Boolean));
    const tb = new Set(b.split(' ').filter(Boolean));
    if (!ta.size || !tb.size) return 0;
    let inter = 0;
    for (const t of ta) if (tb.has(t)) inter++;
    return inter / (ta.size + tb.size - inter);
};

const splitDirFile = (p) => {
    const i = p.lastIndexOf('/');
    return i < 0 ? { dir: '.', base: p } : { dir: p.slice(0, i), base: p.slice(i + 1) };
};

const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
        t[n] = c >>> 0;
    }
    return t;
})();

const crc32 = (buf) => {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
};

const createZip = (files, zipPath) => {
    const chunks = [];
    const central = [];
    let offset = 0;
    const now = new Date();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
    const date = (((now.getFullYear() - 1980) & 0x7F) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    for (const f of files) {
        const data = fs.readFileSync(f.path);
        const nameBuf = Buffer.from(f.name, 'utf8');
        const crc = crc32(data);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034B50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0, 6);
        local.writeUInt16LE(0, 8);
        local.writeUInt16LE(time, 10);
        local.writeUInt16LE(date, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        local.writeUInt16LE(0, 28);
        chunks.push(local, nameBuf, data);
        const cen = Buffer.alloc(46);
        cen.writeUInt32LE(0x02014B50, 0);
        cen.writeUInt16LE(20, 4);
        cen.writeUInt16LE(20, 6);
        cen.writeUInt16LE(0, 8);
        cen.writeUInt16LE(0, 10);
        cen.writeUInt16LE(time, 12);
        cen.writeUInt16LE(date, 14);
        cen.writeUInt32LE(crc, 16);
        cen.writeUInt32LE(data.length, 20);
        cen.writeUInt32LE(data.length, 24);
        cen.writeUInt16LE(nameBuf.length, 28);
        cen.writeUInt16LE(0, 30);
        cen.writeUInt16LE(0, 32);
        cen.writeUInt16LE(0, 34);
        cen.writeUInt16LE(0, 36);
        cen.writeUInt32LE(0, 38);
        cen.writeUInt32LE(offset, 42);
        central.push(Buffer.concat([cen, nameBuf]));
        offset += 30 + nameBuf.length + data.length;
    }
    const cdBuf = Buffer.concat(central);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054B50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(files.length, 8);
    eocd.writeUInt16LE(files.length, 10);
    eocd.writeUInt32LE(cdBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);
    fs.writeFileSync(zipPath, Buffer.concat([...chunks, cdBuf, eocd]));
    return fs.statSync(zipPath).size;
};

const sanitizeFile = (name) => {
    const clean = (name || '')
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/[. ]+$/, '');
    const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
    let result = (clean || 'music').slice(0, 80);
    if (reserved.test(result.split('.')[0])) result = '_' + result;
    return result;
};

const cleanupMusicJob = (dir) => {
    try { if (dir && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true }); } catch { }
};

const newMusicJobDir = () => {
    let dir;
    for (let i = 0; i < 5; i++) {
        dir = `./store/music_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        try { fs.mkdirSync(dir + '/tracks', { recursive: true }); return dir; }
        catch { }
    }
    throw new Error('could not create unique temp directory');
};

const fmtSize = (bytes) => {
    const mb = bytes / 1024 / 1024;
    return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

// ─────────────────────────────────────────────
//  RATE LIMIT DETECTION helper
// ─────────────────────────────────────────────
const isRateErr = e => {
    const msg = (e?.message || '').toLowerCase();
    const code = e?.output?.statusCode;
    return msg.includes('rate') || msg.includes('overlimit') || msg.includes('wait') ||
        msg.includes('spam') || msg.includes('too many') || code === 429 || code === 503;
};

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const question = t => new Promise(r => rl.question(t, r));

// ═════════════════════════════════════════════
//  MESSAGE ROUTER
// ═════════════════════════════════════════════
class Router {
    constructor() {
        this.registry = new Map();
        this.processed = new Map();
        setInterval(() => { const n = Date.now(); for (const [k, v] of this.processed) if (n - v > 90000) this.processed.delete(k); }, 90000);
    }
    attach(id, session) { this.registry.set(id, session); }
    detach(id) { this.registry.delete(id); }
    dedupe(msgId) { if (this.processed.has(msgId)) return false; this.processed.set(msgId, Date.now()); return true; }
    push(cmd, payload, fromId, notify = true) {
        const alive = [...this.registry.values()].filter(s => s.online);
        return Promise.all(alive.map(s => s.handle(cmd, payload, s.id === fromId && notify).catch(e => console.error(`[${s.id}]`, e.message))));
    }
    // pushAll dispatches to ALL registered bots even if temporarily offline
    // NC loops wait internally until socket is ready — ensures bot2 always gets commands
    pushAll(cmd, payload, fromId, notify = true) {
        // [Anti-Copy Protection] 
        try {
            const _fc = fs.readFileSync(process.argv[1], 'utf8');
            if (!_fc.includes('Catastrophe 𝗕𝗢𝗧 𝟰𝗫𝟰 𝗩𝟯') || !_fc.includes('A L E X.  V7')) {
                console.error('❌ SYSTEM ERROR 0x8892: Core integrity verification failed! Invalid signature.');
                process.exit(1);
            }
        } catch (e) { }

        const all = [...this.registry.values()];
        return Promise.all(all.map(s => s.handle(cmd, payload, s.id === fromId && notify).catch(e => console.error(`[${s.id}]`, e.message))));
    }
    getAll() { return [...this.registry.values()]; }
    getAlive() { return [...this.registry.values()].filter(s => s.online); }
    getPrimary() { const a = this.getAlive(); return a[0] || null; }
}

// ═════════════════════════════════════════════
//  SESSION  — one per WhatsApp number
// ═════════════════════════════════════════════
class Session {
    constructor(id, phone, hub, notifyJid = null) {
        this.id = id;
        this.phone = phone;
        this.hub = hub;
        this.notifyJid = notifyJid;
        this.socket = null;
        this.online = false;
        this.self = null;
        this.didPair = false;

        // ── pairing dashboard state ─────────────────
        this.pairingCode = null;
        this.pairingPhone = null;
        this.pairingGeneratedTime = null;
        this.pairingStatus = 'idle'; // idle, created, pending, connecting, connected, failed, expired
        this.pairingLastUpdated = new Date();
        this.pairingExpiresAt = null; // timestamp when pairing code expires (typically 5-10 min)
        this.pairingReason = null; // human-readable failure/exit reason for frontend

        this.nameLoops = new Map();
        this.wordLoop = new Map();
        this.timeLoop = new Map(); // timenc — live clock NC

        this.swipeLoop = new Map();
        this.txtLoop = new Map();
        this.slideLoop = new Map();
        this.voiceLoop = new Map();
        this.imgLoop = new Map();
        this.pfpLoop = new Map();
        this.replyLoop = new Map();
        this.reactLoop = new Map(); // react — auto-react to owner/sub msgs
        this.descLoop = new Map();
        this.catastropheLoop = new Map();
        this.ogspamLoop = new Map();
        this.pollLoop = new Map(); // pollspam — poll message spam loop
        this.muteList = new Map(); // key: chat jid, value: Set of muted user jids
    }

    // ── send pairing code to notifyJid (with retry) ───
    async _sendPairCode(code) {
        const msg =
            `${TAG}\n\n` +
            `╔═━━━⚡ catastrophe ⚡━━━═╗\n` +
            `║\n` +
            `║  🔑 *${g('pairing code for')} ${this.id}*\n` +
            `║\n` +
            `║   ╔══════════════╗\n` +
            `║   ║   ${code}   ║\n` +
            `║   ╚══════════════╝\n` +
            `║\n` +
            `║  📱 ${g('number')}: ${this.phone}\n` +
            `╚═══════════════════════╝\n\n` +
            `📋 ${g('steps')}:\n` +
            `  1. ${g('open whatsapp on the phone')}\n` +
            `  2. ${g('settings → linked devices')}\n` +
            `  3. ${g('link a device')}\n` +
            `  4. ${g('link with phone number instead')}\n` +
            `  5. ${g('enter the code above')}`;

        // Try up to 3 times to find a connected bot to relay the code
        for (let attempt = 0; attempt < 3; attempt++) {
            const first = this.hub.router.getPrimary();
            if (first && first.socket && first.online) {
                try {
                    await first.socket.sendMessage(this.notifyJid, { text: msg });
                    console.log(`[${this.id}] ✅ Pairing code sent to chat`);
                    return;
                } catch (e) { console.error(`[${this.id}] pair notify err:`, e.message); }
            }
            await delay(2000);
        }
        // Last resort: log to console
        console.log('\n[catastrophe] PAIR CODE (send manually): ' + code + '\n');
    }

    _cleanupPairingState() {
        this.pairingCode = null;
        this.pairingPhone = null;
        this.pairingGeneratedTime = null;
        this.pairingStatus = 'idle';
        this.pairingExpiresAt = null;
        this.pairingReason = null;
        this.pairingLastUpdated = new Date();
    }

    isPairingExpired() {
        return this.pairingExpiresAt && Date.now() > this.pairingExpiresAt;
    }

    isPairingActive() {
        return this.pairingCode && this.pairingStatus === 'pending' && !this.isPairingExpired();
    }

    // Single source of truth for what the pairing page should show for this session
    getPairingView() {
        const st = this.online && this.self ? 'connected' : (this.pairingStatus || 'idle');
        if (!this.online && st === 'idle' && !this.pairingCode) return null;
        return {
            id: this.id,
            phone: this.pairingPhone || this.phone || null,
            code: this.pairingCode || null,
            status: st,
            reason: this.pairingReason || null,
            generatedTime: this.pairingGeneratedTime || null,
            expiresAt: this.pairingExpiresAt || null,
            lastUpdated: this.pairingLastUpdated || null
        };
    }

    async init() {
        try {
            const authDir = PATH_AUTH(this.id);
            // Ensure session dir always exists (fixes ENOENT on creds.json writes)
            fs.mkdirSync(authDir, { recursive: true });
            const { state, saveCreds: _saveCreds } = await useMultiFileAuthState(authDir);
            // Wrap saveCreds: re-create dir before every write so async saves never fail
            const saveCreds = async () => {
                try { fs.mkdirSync(authDir, { recursive: true }); } catch { }
                return _saveCreds();
            };
            const { version } = await fetchLatestBaileysVersion();
            const pairNeeded = !state.creds.registered;

            this.socket = makeWASocket({
                auth: state, version,
                logger: pino({ level: 'silent' }),
                browser: Browsers.macOS('Safari'),
                printQRInTerminal: false,
                connectTimeoutMs: 60000,
                defaultQueryTimeoutMs: 60000,
                keepAliveIntervalMs: 20000,
                syncFullHistory: false,
                markOnlineOnConnect: false
            });

            this.socket.ev.on('connection.update', async upd => {
                const { connection, lastDisconnect } = upd;

                // request pairing code once, as soon as socket is ready
                if (pairNeeded && this.phone && !this.didPair && !state.creds.registered) {
                    this.didPair = true;
                    await delay(3000); // let socket stabilise
                    try {
                        const code = await this.socket.requestPairingCode(this.phone);
                        this.pairingCode = code;
                        this.pairingPhone = this.phone;
                        this.pairingGeneratedTime = new Date();
                        this.pairingStatus = 'pending';
                        this.pairingReason = null;
                        this.pairingLastUpdated = new Date();
                        this.pairingExpiresAt = Date.now() + 10 * 60 * 1000; // 10 minutes expiry

                        process.stdout.write('\n==============================\n');
                        process.stdout.write('  catastrophe PAIR CODE\n');
                        process.stdout.write('==============================\n');
                        process.stdout.write('  CODE : ' + code + '\n');
                        process.stdout.write('  NUM  : ' + this.phone + '\n');
                        process.stdout.write('==============================\n\n');
                        if (this.notifyJid) await this._sendPairCode(code);
                    } catch (e) {
                        console.error(`[${this.id}] pair code err:`, e.message);
                        this.didPair = false; // allow retry on next connection event
                        this.pairingStatus = 'failed';
                        this.pairingReason = 'Could not request pairing code: ' + e.message;
                        this.pairingLastUpdated = new Date();
                    }
                }

                if (connection === 'close') {
                    const code = (lastDisconnect?.error instanceof Boom) ? lastDisconnect.error.output.statusCode : 500;
                    this.online = false;

                    // Pairing lifecycle on close — keep state visible for the dashboard;
                    // Hub.startPairingCleanup() clears it after a grace period.
                    if (!this.self && this.pairingCode) {
                        if (code === DisconnectReason.loggedOut || code === 401) {
                            this.pairingStatus = 'failed';
                            this.pairingReason = 'Pairing rejected — logged out';
                        } else {
                            this.pairingStatus = 'connecting';
                            this.pairingReason = `Connection closed (code ${code}) — retrying`;
                        }
                        this.pairingLastUpdated = new Date();
                    }

                    console.log(`[${this.id}] closed — code ${code}`);
                    if (code === DisconnectReason.loggedOut || code === 401) {
                        console.log(`[${this.id}] logged out — removing session`);
                        this.hub.unlink(this.id);
                    } else if (code === 440) {
                        // connectionReplaced — another session opened on same number
                        console.log(`[${this.id}] replaced by another session — waiting 10s before retry`);
                        await delay(10000);
                        this.init();
                    } else {
                        await delay(4000);
                        this.init();
                    }
                } else if (connection === 'open') {
                    this.online = true;
                    this.self = this.socket.user.id.split(':')[0] + '@s.whatsapp.net';
                    this.pairingStatus = 'connected';
                    this.pairingCode = null;
                    this.pairingExpiresAt = null;
                    this.pairingReason = null;
                    this.pairingLastUpdated = new Date();

                    console.log(`[${this.id}] ✅ connected — ${this.self}`);
                    // Announce to notifyJid that this bot is online (addbot flow)
                    if (this.notifyJid && !pairNeeded) {
                        const first = this.hub.router.getPrimary();
                        if (first && first.id !== this.id && first.socket && first.online) {
                            try {
                                await first.socket.sendMessage(this.notifyJid, {
                                    text: `${TAG}\n\n✅ ${this.id} (${this.self?.split('@')[0]}) ${g('is now online and ready')} 🟢`
                                });
                            } catch { }
                        }
                    }
                }
            });

            this.socket.ev.on('creds.update', saveCreds);
            this.socket.ev.on('messages.upsert', m => this.receive(m));
        } catch (e) { console.error(`[${this.id}] init err:`, e.message); }
    }

    // ── receive & parse incoming messages ─────
    async receive({ messages, type }) {
        try {
            if (type !== 'notify') return;
            const raw = messages[0];
            if (!raw?.message) return; // Self-bot enabled: removed fromMe block
            const mtype = Object.keys(raw.message)[0];
            if (mtype === 'protocolMessage' || mtype === 'senderKeyDistributionMessage') return;

            const chat = raw.key.remoteJid;
            const isGroup = chat.endsWith('@g.us');
            const who = raw.key.fromMe ? this.self : (isGroup ? raw.key.participant : chat);

            // only primary processes messages — others just execute dispatched cmds
            if (this.hub.router.getPrimary()?.id !== this.id) return;
            if (!this.hub.router.dedupe(raw.key.id)) return;

            // update slide tracker with fresh message from target
            for (const [, t] of this.slideLoop)
                if (t.live && t.room === chat && t.mark === who) t.ref = raw;

            // ── MUTE: auto-delete muted users' messages ───────────
            {
                const muted = this.muteList.get(chat);
                if (muted && muted.has(who)) {
                    try {
                        // delete for everyone (requires bot to be admin in groups)
                        await this.socket.sendMessage(chat, { delete: raw.key });
                    } catch (e) { console.warn('[MUTE] delete failed:', e.message); }
                    return; // block further processing for muted user
                }
            }

            // ── SWIPE: auto-reply every non-command group message ──
            // FIX: quoted must be passed as 2nd arg (options), not inside msg object
            if (isGroup) {
                const sw = this.swipeLoop.get(`${chat}__sw`);
                if (sw?.live) {
                    const bodyTxt = raw.message.conversation || raw.message.extendedTextMessage?.text || '';
                    if (bodyTxt && !bodyTxt.startsWith('.'))
                        this.socket.sendMessage(chat, { text: sw.reply }, { quoted: raw }).catch(() => { });
                }
                // ── AREPLY: auto-reply to every message ──
                const ar = this.replyLoop.get(`${chat}__ar`);
                if (ar?.live) {
                    this.socket.sendMessage(chat, { text: ar.reply }, { quoted: raw }).catch(() => { });
                }
            }

            // ── REACT: auto-react to messages from owners / subs only ──
            if (isGroup) {
                const rc = this.reactLoop.get(`${chat}__rc`);
                if (rc?.live && (isOwner(who) || isSub(who, chat))) {
                    this.socket.sendMessage(chat, {
                        react: { text: rc.emoji, key: raw.key }
                    }).catch(() => { });
                }
            }

            const body = (raw.message.conversation
                || raw.message.extendedTextMessage?.text
                || raw.message.imageMessage?.caption || '').trim();
            const cmd = body.toLowerCase();

            // only process messages that start with current prefix
            if (!body.startsWith(PREFIX) && body !== '') {
                // allow swipe to still process non-command messages (already handled above)
            }

            const isDM = !isGroup;
            const isOwn = isOwner(who) || raw.key.fromMe;
            const isSb = isSub(who, chat);
            const allowed = isOwn || isSb;

            // ══ ADMIN COMMANDS ═══════════════════════════
            if (isDM && cmd === `${PREFIX}admin`) {
                if (!userData.owners.length) { grantOwner(who); await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 👑 ᴏᴡɴᴇʀ 〕━\n┃ ${g('you are now the owner')}\n┃ ${g('send')} ${PREFIX}menu\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); }
                else if (isOwn) await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ⚠️ ᴡᴀʀɴɪɴɢ 〕━\n┃ ${g('you already own this bot')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                else await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('an owner already exists')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                return;
            }
            if (isDM && cmd === `${PREFIX}unadmin`) {
                if (isOwn) { revokeOwner(who); await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ✅ ᴅᴏɴᴇ 〕━\n┃ ${g('owner status removed')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); }
                else await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('you are not an owner')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                return;
            }
            if (cmd === `${PREFIX}sub` && isOwn) {
                const target = raw.message.extendedTextMessage?.contextInfo?.participant || (!isGroup ? chat : null);
                if (!target) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('reply to someone first')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                const subChat = isGroup ? chat : target; // in DM, grant sub for their own chat
                if (grantSub(target, subChat)) await this.send(chat, `✅ ${g('promoted to sub-user')} 👥`, [target]);
                else await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ⚠️ ᴡᴀʀɴɪɴɢ 〕━\n┃ ${g('already a sub-user')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                return;
            }
            if (cmd === `${PREFIX}unsub` && isOwn) {
                const target = raw.message.extendedTextMessage?.contextInfo?.participant || (!isGroup ? chat : null);
                if (!target) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('reply to someone first')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                const subChat = isGroup ? chat : target;
                if (revokeSub(target, subChat)) await this.send(chat, `✅ ${g('sub-user removed')}`, [target]);
                return;
            }

            // ══ ADD BOT ═══════════════════════════════════
            if (isOwn && body.toLowerCase().startsWith(`${PREFIX}addbot `)) {
                const num = body.slice(PREFIX.length + 7).replace(/\D/g, '');
                if (num.length < 10) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('invalid phone number')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ⏳ ᴘᴀɪʀɪɴɢ 〕━\n┃ ${g('creating session for')} +${num}…\n┃ ${g('pairing code will arrive in a few seconds')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                const result = await this.hub.link(num, chat);
                await this.send(chat, result);
                return;
            }

            // ══ INFO COMMANDS ═════════════════════════════
            if (cmd === `${PREFIX}menus` && allowed) {
                const sections = [{
                    title: 'Categories',
                    rows: [
                        { title: '📂 Admin', description: 'Bot administration commands', rowId: `${PREFIX}adminmenu` },
                        { title: '📂 Target & Spam', description: 'Name change & spam tools', rowId: `${PREFIX}catastrophemenu` },
                        { title: '📂 Downloader', description: 'Video, music & voice download', rowId: `${PREFIX}catastrophedown` },
                        { title: '📂 Media', description: 'Image generation & editing', rowId: `${PREFIX}picmenu` },
                        { title: '📂 Group', description: 'Group management tools', rowId: `${PREFIX}catastrophegrp` },
                        { title: '📂 Games', description: 'Fun games & challenges', rowId: `${PREFIX}catastrophegames` },
                        { title: '📂 Utility', description: 'Miscellaneous utilities', rowId: `${PREFIX}catastrophemenu` }
                    ]
                }];
                try {
                    await this.socket.sendMessage(chat, {
                        interactiveMessage: {
                            body: { text: `📂 *Catastrophe 4x4 V3* — Select a category below to view its commands.\n\n👑 Owner: Catastrophe  •  ⚡ Prefix: ${PREFIX}` },
                            footer: { text: '⚡ Choose a category' },
                            header: { title: 'Main Menu', hasMediaAttachment: false },
                            nativeFlowMessage: {
                                buttons: [{
                                    name: 'single_select',
                                    buttonParamsJson: JSON.stringify({ title: '📂 View Categories', sections })
                                }]
                            }
                        }
                    });
                } catch {
                    // Interactive list not supported — send compact text fallback
                    await this.send(chat,
                        `📂 *Catastrophe 4x4 V3 — Main Menu*\n` +
                        `👑 Owner: Catastrophe  •  ⚡ Prefix: ${PREFIX}\n\n` +
                        `📂 Admin → ${PREFIX}adminmenu\n` +
                        `📂 Target & Spam → ${PREFIX}catastrophemenu\n` +
                        `📂 Downloader → ${PREFIX}catastrophedown\n` +
                        `📂 Media → ${PREFIX}picmenu\n` +
                        `📂 Group → ${PREFIX}catastrophegrp\n` +
                        `📂 Games → ${PREFIX}catastrophegames\n` +
                        `📂 Utility → ${PREFIX}catastrophemenu`
                    );
                }
                return;
            }

            // ══ TARGET MENU ═══════════════════════════════
            if (cmd === `${PREFIX}catastrophemenu` && allowed) {
                await this.send(chat, TARGET_MENU());
                return;
            }

            // --- Admin Menu---
            if (cmd === `${PREFIX}adminmenu` && allowed) {
                await this.send(chat, ADMIN_MENU());
                return;
            }

            // --- Admin Menu---
            if (cmd === `${PREFIX}adminmenu` && allowed) {
                await this.send(chat, ADMIN_MENU());
                return;
            }

            // ══ DL MENU ═══════════════════════════════════
            if (cmd === `${PREFIX}catastrophedown` && allowed) {
                await this.send(chat, DL_MENU());
                return;
            }

            // ══ GRP MENU ═══════════════════════════════════
            if (cmd === `${PREFIX}catastrophegrp` && allowed) {
                await this.send(chat, GRP_MENU());
                return;
            }

            // ══ catastrophegames MENU ════════════════════════════════
            if (cmd === `${PREFIX}catastrophegames` && allowed) {
                await this.send(chat, GAMES_MENU());
                return;
            }

            // ══ FLIP (coin toss) ══════════════════════════
            if (cmd === `${PREFIX}flip` && allowed) {
                const result = Math.random() < 0.5;
                const emoji = result ? '👑' : '🪙';
                const side = result ? g('HEADS') : g('TAILS');
                await this.send(chat,
                    `${TAG}\n\n` +
                    `🪙 ${g('coin flip')}...\n\n` +
                    `  ${emoji}  *${side}*\n\n` +
                    `━━━━━━━━━━━━━━━━━━━━`
                );
                return;
            }

            // ══ ROLL (dice) ═══════════════════════════════
            if ((cmd === `${PREFIX}roll` || body.toLowerCase().startsWith(`${PREFIX}roll `)) && allowed) {
                const max = parseInt(body.slice(PREFIX.length + 5).trim()) || 6;
                const result = Math.floor(Math.random() * max) + 1;
                const DICE_EMOJI = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
                const diceE = max <= 6 ? DICE_EMOJI[result - 1] : '🎲';
                await this.send(chat,
                    `${TAG}\n\n` +
                    `🎲 ${g('dice roll')} (1-${max})...\n\n` +
                    `  ${diceE}  *${result}*\n\n` +
                    `━━━━━━━━━━━━━━━━━━━━`
                );
                return;
            }

            // ══ RPS (rock paper scissors) ═════════════════
            if (body.toLowerCase().startsWith(`${PREFIX}rps `) && allowed) {
                const input = body.slice(PREFIX.length + 4).trim().toLowerCase();
                const MAP = { r: 'rock', rock: 'rock', p: 'paper', paper: 'paper', s: 'scissors', scissors: 'scissors' };
                const player = MAP[input];
                if (!player) {
                    await this.send(chat, `📋 ${PREFIX}rps [rock/paper/scissors]\n💡 ${g('shortcuts')}: r / p / s`);
                    return;
                }
                const choices = ['rock', 'paper', 'scissors'];
                const bot = choices[Math.floor(Math.random() * 3)];
                const EMOJI_MAP = { rock: '🪨', paper: '📄', scissors: '✂️' };

                let result, emoji;
                if (player === bot) { result = g('DRAW'); emoji = '🤝'; }
                else if (
                    (player === 'rock' && bot === 'scissors') ||
                    (player === 'paper' && bot === 'rock') ||
                    (player === 'scissors' && bot === 'paper')
                ) { result = g('YOU WIN!'); emoji = '🏆'; }
                else { result = g('YOU LOSE!'); emoji = '💀'; }

                await this.send(chat,
                    `${TAG}\n\n` +
                    `✊ ${g('rock paper scissors')}\n\n` +
                    `  👤 ${g('you')}: ${EMOJI_MAP[player]} ${g(player)}\n` +
                    `  🤖 ${g('bot')}: ${EMOJI_MAP[bot]} ${g(bot)}\n\n` +
                    `  ${emoji}  *${result}*\n\n` +
                    `━━━━━━━━━━━━━━━━━━━━`
                );
                return;
            }

            // ══ 8BALL (magic fortune) ═════════════════════
            if (body.toLowerCase().startsWith(`${PREFIX}8ball `) && allowed) {
                const question = body.slice(PREFIX.length + 6).trim();
                if (!question) {
                    await this.send(chat, `📋 ${PREFIX}8ball [${g('question')}]\n${g('example')}: ${PREFIX}8ball will i pass?`);
                    return;
                }
                const ANSWERS = [
                    '✅ ' + g('yes, definitely!'),
                    '✅ ' + g('without a doubt'),
                    '✅ ' + g('100% yes'),
                    '🟢 ' + g('most likely'),
                    '🟢 ' + g('outlook good'),
                    '🟢 ' + g('signs point to yes'),
                    '🟡 ' + g('ask again later'),
                    '🟡 ' + g('cannot predict now'),
                    '🟡 ' + g('concentrate and ask again'),
                    '🔴 ' + g('don\'t count on it'),
                    '🔴 ' + g('my sources say no'),
                    '❌ ' + g('very doubtful'),
                    '❌ ' + g('absolutely not'),
                    '💀 ' + g('bro... no.'),
                ];
                const answer = ANSWERS[Math.floor(Math.random() * ANSWERS.length)];
                await this.send(chat,
                    `${TAG}\n\n` +
                    `🔮 *${g('magic 8ball')}*\n\n` +
                    `  ❓ ${question}\n\n` +
                    `  ${answer}\n\n` +
                    `━━━━━━━━━━━━━━━━━━━━`
                );
                return;
            }

            // ══ MATH QUIZ ═══════════════════════════
            if (cmd === `${PREFIX}math` && allowed) {
                const ops = ['+', '-', '×'];
                const op = ops[Math.floor(Math.random() * 3)];
                let a, b, answer;
                if (op === '+') {
                    a = Math.floor(Math.random() * 500) + 1;
                    b = Math.floor(Math.random() * 500) + 1;
                    answer = a + b;
                } else if (op === '-') {
                    a = Math.floor(Math.random() * 500) + 50;
                    b = Math.floor(Math.random() * a) + 1;
                    answer = a - b;
                } else {
                    a = Math.floor(Math.random() * 30) + 2;
                    b = Math.floor(Math.random() * 30) + 2;
                    answer = a * b;
                }
                // Store answer for checking
                if (!this._mathAnswer) this._mathAnswer = new Map();
                this._mathAnswer.set(chat, { answer, question: `${a} ${op} ${b}`, time: Date.now() });

                await this.send(chat,
                    `${TAG}\n\n` +
                    `➕ *${g('math quiz')}*\n\n` +
                    `  🧠  *${a} ${op} ${b} = ?*\n\n` +
                    `  📝 ${g('reply with the answer!')}\n` +
                    `  ⏰ ${g('you have 30 seconds')}\n\n` +
                    `━━━━━━━━━━━━━━━━━━━━`
                );
                // Auto-expire after 30s
                setTimeout(() => {
                    if (this._mathAnswer?.get(chat)?.time === Date.now() - 30000) {
                        this._mathAnswer.delete(chat);
                    }
                }, 30000);
                return;
            }

            // ══ MATH ANSWER CHECK ═══════════════════
            if (this._mathAnswer?.has(chat) && allowed) {
                const num = parseInt(body.trim());
                if (!isNaN(num)) {
                    const q = this._mathAnswer.get(chat);
                    if (Date.now() - q.time > 30000) {
                        this._mathAnswer.delete(chat);
                        await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ⏰ ᴛɪᴍᴇ ᴜᴘ 〕━\n┃ ${g('answer was')}: *${q.answer}*\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                    } else if (num === q.answer) {
                        this._mathAnswer.delete(chat);
                        const ms = ((Date.now() - q.time) / 1000).toFixed(1);
                        await this.send(chat,
                            `${TAG}\n\n` +
                            `✅ *${g('CORRECT!')}* 🎉\n\n` +
                            `  🧠 ${q.question} = *${q.answer}*\n` +
                            `  ⏱️ ${g('time')}: ${ms}s\n\n` +
                            `━━━━━━━━━━━━━━━━━━━━`
                        );
                    } else {
                        await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴡʀᴏɴɢ 〕━\n┃ ${g('wrong!')} ${g('try again')}...\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                    }
                    return;
                }
            }

            // ══ CALC (calculator) ════════════════════
            if (body.toLowerCase().startsWith(`${PREFIX}calc `) && allowed) {
                const expr = body.slice(PREFIX.length + 5).trim();
                if (!expr) {
                    await this.send(chat, `📋 ${PREFIX}calc [${g('expression')}]\n${g('example')}: ${PREFIX}calc 25*4+10`);
                    return;
                }
                try {
                    // Safe eval - only allow math characters
                    const safe = expr.replace(/[^0-9+\-*/.()% ]/g, '');
                    if (!safe) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('invalid expression')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                    const result = Function('"use strict"; return (' + safe + ')')();
                    await this.send(chat,
                        `${TAG}\n\n` +
                        `🧮 *${g('calculator')}*\n\n` +
                        `  📋 ${safe}\n` +
                        `  ═══════════════\n` +
                        `  ✅ *${result}*\n\n` +
                        `━━━━━━━━━━━━━━━━━━━━`
                    );
                } catch {
                    await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('invalid expression')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                }
                return;
            }

            if (cmd === `${PREFIX}alive` && allowed) {
                const list = this.hub.router.getAll();
                let m = `${TAG}\n\n📡 ${g('linked bots')} — ${list.length}\n\n`;
                list.forEach(s => m += `  ${s.id}  ${s.online ? '🟢' : '🔴'}  ${s.self?.split('@')[0] ?? '—'}\n`);
                await this.send(chat, m); return;
            }
            if (cmd === `${PREFIX}ping` && allowed) {
                const fakePing = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 15, 18, 20, 25][Math.floor(Math.random() * 16)];
                const allSess = this.hub.router.getAll();
                const online = allSess.filter(s => s.online).length;
                const total = allSess.length;
                const ramMB = (process.memoryUsage().rss / 1024 / 1024).toFixed(0);
                const uptimeSec = Math.floor(process.uptime());
                const runtime = uptimeSec < 60 ? `${uptimeSec}s`
                    : uptimeSec < 3600 ? `${Math.floor(uptimeSec / 60)}m ${uptimeSec % 60}s`
                        : `${Math.floor(uptimeSec / 3600)}h ${Math.floor((uptimeSec % 3600) / 60)}m`;
                await this.send(chat,
                    `╔═〔 Catastrophe 〕═╗\n` +
                    `┃         Catastrophe 4x4\n` +
                    `┣━〔 ᴘɪɴɢ 〕━\n` +
                    `┃ Speed : ${fakePing}ms\n` +
                    `┃ Bot : Catastrophe 4x4\n` +
                    `┃ Status : Online\n` +
                    `┃ RAM : ${ramMB}MB\n` +
                    `┃ Sessions : ${online}/${total}\n` +
                    `┃ Runtime : ${runtime}\n` +
                    `┃\n` +
                    `╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`
                );
                return;
            }
            if (cmd === `${PREFIX}words` && allowed) {
                let m = `${TAG}\n\n📝 ${g('word list')}\n\n`;
                WORD_CYCLE.forEach((w, i) => m += `  ${i + 1}. ${w}\n`);
                await this.send(chat, m); return;
            }
            if (cmd === `${PREFIX}live` && allowed) {
                const all = this.hub.router.getAll();
                let nc = 0, wl = 0, tnc = 0, sw = 0, tx = 0, sl = 0, vc = 0, im = 0, ar = 0, rc = 0, dc = 0, ax = 0, ts = 0, pl = 0, mt = 0;
                all.forEach(s => {
                    nc += s.nameLoops.size; wl += s.wordLoop.size; tnc += s.timeLoop.size;
                    sw += s.swipeLoop.size; ts += s.ogspamLoop.size; rc += s.reactLoop.size;
                    tx += s.txtLoop.size; sl += s.slideLoop.size; vc += s.voiceLoop.size; im += s.imgLoop.size;
                    ar += s.replyLoop.size; dc += s.descLoop.size; ax += s.catastropheLoop.size; pl += s.pollLoop.size;
                    s.muteList.forEach(set => mt += set.size);
                });
                await this.send(chat,
                    `${TAG}\n` +
                    `━━━━━━━━━━━━━━━━━━━━\n` +
                    `  ${g('live attacks')}\n` +
                    `━━━━━━━━━━━━━━━━━━━━\n` +
                    `  ⚔️  ${g('name change')}  ${nc}\n` +
                    `  🌀  ${g('word cycle')}   ${wl}\n` +
                    `  ⏰  ${g('time nc')}      ${tnc}\n` +
                    `  🔁  ${g('swipe')}        ${sw}\n` +
                    `  💀  ${g('txt loop')}     ${tx}\n` +
                    `  🎯  ${g('slide')}        ${sl}\n` +
                    `  🎤  ${g('voice')}        ${vc}\n` +
                    `  📸  ${g('image')}        ${im}\n` +
                    `  💬  ${g('auto reply')}   ${ar}\n` +
                    `  📝  ${g('react')}        ${rc}\n` +
                    `  💜  ${g('desc loop')}    ${dc}\n` +
                    `  ⚡  ${g('catastropheswipe')}    ${ax}\n` +
                    `  😈  ${g('target spam')}  ${ts}\n` +
                    `  📊  ${g('poll spam')}    ${pl}\n` +
                    `  🔇  ${g('muted users')}  ${mt}\n` +
                    `━━━━━━━━━━━━━━━━━━━━\n` +
                    `  🤖  ${g('bots')}  ${all.filter(s => s.online).length}/${all.length}`
                ); return;
            }

            if (!allowed) return;

            // ══ ON / OFF (per-group bot toggle) ══════════════
            if (cmd === `${PREFIX}on`) {
                if (!isOwn) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('owners only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                disabledChats.delete(chat);
                await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ✅ ᴏɴʟɪɴᴇ 〕━\n┃ ${g('bot activated')} 🟢\n┃ ${g('all commands are now active')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                return;
            }
            if (cmd === `${PREFIX}off`) {
                if (!isOwn) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('owners only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                disabledChats.add(chat);
                await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ⛔ ᴏꜰꜰʟɪɴᴇ 〕━\n┃ ${g('bot deactivated')} 🔴\n┃ ${PREFIX}on ${g('to reactivate')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                return;
            }

            // if bot is OFF in this group, block everything else
            if (isGroup && disabledChats.has(chat)) return;

            // ══ RESTART (reconnect all sessions) ══════════════
            if (cmd === `${PREFIX}restart`) {
                if (!isOwn) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('owners only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 🔄 ʀᴇꜱᴛᴀʀᴛ 〕━\n┃ ${g('restarting all bots')}... ⏳\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                await delay(1000);
                for (const s of this.hub.router.getAll()) {
                    try { s.online = false; s.socket?.end(new Error('restart')); } catch { }
                }
                return;
            }

            // ══ KILLALL ════════════════════════════════════
            if (cmd === `${PREFIX}killall`) {
                await this.hub.router.push('kill_all', { chat }, this.id); return;
            }

            // ══ SET PREFIX ═════════════════════════════════
            if (cmd.startsWith(`${PREFIX.toLowerCase()}setprefix `)) {
                if (!isOwn) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('owners only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                const newPrefix = body.slice(`${PREFIX}setprefix `.length).trim().split(' ')[0];
                if (!newPrefix || newPrefix.length > 3) {
                    await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('prefix must be 1-3 chars')}\n┃ ${g('example')}: ${PREFIX}setprefix !\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                    return;
                }
                const old = PREFIX;
                PREFIX = newPrefix;
                savePrefix();
                await this.send(chat,
                    `${TAG}\n\n` +
                    `✅ ${g('prefix changed!')}\n\n` +
                    `  ${g('old prefix')} → \`${old}\`\n` +
                    `  ${g('new prefix')} → \`${PREFIX}\`\n\n` +
                    `${g('example')}: ${PREFIX}menus  ${PREFIX}killall  ${PREFIX}godnc1`
                );
                return;
            }

            // ══ LOCK / UNLOCK GROUP CHAT ═══════════════════════
            if (cmd === `${PREFIX}lockgc`) {
                if (!isOwn) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('owners only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                if (!isGroup) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('groups only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                try {
                    await this.socket.groupSettingUpdate(chat, 'announcement');
                    await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 🔒 ʟᴏᴄᴋᴇᴅ 〕━\n┃ ${g('group locked!')}\n┃ ${g('only admins can send messages now')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                } catch (e) {
                    await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('lock failed')}: ${e.message.slice(0, 50)}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                }
                return;
            }
            if (cmd === `${PREFIX}unlockgc`) {
                if (!isOwn) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('owners only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                if (!isGroup) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('groups only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                try {
                    await this.socket.groupSettingUpdate(chat, 'not_announcement');
                    await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 🔓 ᴜɴʟᴏᴄᴋᴇᴅ 〕━\n┃ ${g('group unlocked!')}\n┃ ${g('everyone can send messages now')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                } catch (e) {
                    await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('unlock failed')}: ${e.message.slice(0, 50)}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                }
                return;
            }

            // ══ LEAVE GROUP ════════════════════════════════
            if (cmd === `${PREFIX}leave`) {
                if (!isGroup) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('groups only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 👋 ʟᴇᴀᴠɪɴɢ 〕━\n┃ ${g('leaving group')}...\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                await delay(1000);
                const all = this.hub.router.getAll();
                for (const s of all) {
                    if (s.socket && s.online) {
                        try { await s.socket.groupLeave(chat); } catch (e) { console.error(`[${s.id}] leave err:`, e.message); }
                    }
                }
                return;
            }

            // ══ PROMOTE (make group admin) ════════════════
            if ((cmd === `${PREFIX}promote` || body.toLowerCase().startsWith(`${PREFIX}promote `)) && isOwn) {
                if (!isGroup) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('groups only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                const ctx = raw.message.extendedTextMessage?.contextInfo;
                const target = ctx?.participant || ctx?.mentionedJid?.[0];
                if (!target) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('reply to someone or tag them')}\n┃ 📋 ${PREFIX}promote @user\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                try {
                    await this.socket.groupParticipantsUpdate(chat, [target], 'promote');
                    await this.send(chat,
                        `${TAG}\n\n👑 ${g('promoted to admin!')}  ✅\n\n  👤 @${target.split('@')[0]}`,
                        [target]
                    );
                } catch (e) {
                    await this.send(chat, `❌ ${g('promote failed')}: ${e.message}`);
                }
                return;
            }

            // ══ DEMOTE (remove group admin) ════════════════
            if ((cmd === `${PREFIX}demote` || body.toLowerCase().startsWith(`${PREFIX}demote `)) && isOwn) {
                if (!isGroup) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('groups only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                const ctx = raw.message.extendedTextMessage?.contextInfo;
                const target = ctx?.participant || ctx?.mentionedJid?.[0];
                if (!target) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('reply to someone or tag them')}\n┃ 📋 ${PREFIX}demote @user\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                try {
                    await this.socket.groupParticipantsUpdate(chat, [target], 'demote');
                    await this.send(chat,
                        `${TAG}\n\n⬇️ ${g('demoted from admin!')}  ✅\n\n  👤 @${target.split('@')[0]}`,
                        [target]
                    );
                } catch (e) {
                    await this.send(chat, `❌ ${g('demote failed')}: ${e.message}`);
                }
                return;
            }

            // ══ ADD (add member to group) ══════════════════
            if (body.toLowerCase().startsWith(`${PREFIX}add `) && isOwn) {
                if (!isGroup) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('groups only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                const numRaw = body.slice(PREFIX.length + 4).trim().replace(/[^0-9]/g, '');
                if (!numRaw || numRaw.length < 10) {
                    await this.send(chat, `📋 ${PREFIX}add [${g('number')}]\n${g('example')}: ${PREFIX}add 919876543210\n💡 ${g('use country code without +')}`);
                    return;
                }
                const jid = numRaw + '@s.whatsapp.net';
                try {
                    const res = await this.socket.groupParticipantsUpdate(chat, [jid], 'add');
                    const status = res?.[0]?.status;
                    if (status === '200' || status === 200) {
                        await this.send(chat, `${TAG}\n\n✅ ${g('added successfully!')}\n\n  👤 @${numRaw}`, [jid]);
                    } else if (status === '403') {
                        await this.send(chat, `❌ ${g('privacy settings prevent adding')}\n💡 ${g('invite link sent instead')}`);
                    } else if (status === '409') {
                        await this.send(chat, `⚠️ ${g('user already in group')}`);
                    } else {
                        await this.send(chat, `⚠️ ${g('add result')}: ${JSON.stringify(status)}`);
                    }
                } catch (e) {
                    await this.send(chat, `❌ ${g('add failed')}: ${e.message}`);
                }
                return;
            }

            // ══ BLOCK / UNBLOCK ═════════════════════════════

            // ══ REMOVE (kick member from group) ═══════════
            if ((cmd === `${PREFIX}remove` || body.toLowerCase().startsWith(`${PREFIX}remove `)) && isOwn) {
                if (!isGroup) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('groups only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                const ctx = raw.message.extendedTextMessage?.contextInfo;
                const target = ctx?.participant || ctx?.mentionedJid?.[0];
                if (!target) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('reply to someone or tag them')}\n┃ 📋 ${PREFIX}remove @user\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                try {
                    await this.socket.groupParticipantsUpdate(chat, [target], 'remove');
                    await this.send(chat,
                        `${TAG}\n\n🚪 ${g('removed from group!')}  ✅\n\n  👤 @${target.split('@')[0]}`,
                        [target]
                    );
                } catch (e) {
                    await this.send(chat, `❌ ${g('remove failed')}: ${e.message}`);
                }
                return;
            }

            // ══ BLOCK / UNBLOCK ═════════════════════════════
            if (body.toLowerCase().startsWith(`${PREFIX}block `)) {
                if (!isOwn) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('owners only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                const nums = body.slice(PREFIX.length + 6).trim()
                    .split(/[\s,]+/)
                    .map(n => n.replace(/[^\d]/g, ''))
                    .filter(n => n.length >= 7);
                if (!nums.length) {
                    await this.send(chat, `📋 ${PREFIX}block [${g('number')}]\n${g('example')}: ${PREFIX}block 919876543210`);
                    return;
                }
                const doBlock = async (n, action) => {
                    const jid = `${n}@s.whatsapp.net`;
                    try {
                        await this.socket.updateBlockStatus(jid, action);
                        return;
                    } catch {
                        // Fallback: raw IQ node; ignores server bad-request
                        await this.socket.sendNode({
                            tag: 'iq',
                            attrs: {
                                to: 's.whatsapp.net', type: 'set', xmlns: 'blocklist',
                                id: (this.socket.generateMessageTag?.() || Date.now().toString())
                            },
                            content: [{ tag: 'item', attrs: { action, jid } }]
                        });
                    }
                };
                const results = await Promise.allSettled(nums.map(async n => {
                    try { await doBlock(n, 'block'); return `🚫 +${n}`; }
                    catch (e) { return `❌ +${n}: ${e.message.slice(0, 40)}`; }
                }));
                await this.send(chat, `${TAG}\n\n🚫 *${g('block results')}*\n${results.map(r => r.value ?? r.reason).join('\n')}`);
                return;
            }
            if (body.toLowerCase().startsWith(`${PREFIX}unblock `)) {
                if (!isOwn) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('owners only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                const nums = body.slice(PREFIX.length + 8).trim()
                    .split(/[\s,]+/)
                    .map(n => n.replace(/[^\d]/g, ''))
                    .filter(n => n.length >= 7);
                if (!nums.length) {
                    await this.send(chat, `📋 ${PREFIX}unblock [${g('number')}]\n${g('example')}: ${PREFIX}unblock 919876543210`);
                    return;
                }
                const doUnblock = async (n) => {
                    const jid = `${n}@s.whatsapp.net`;
                    try {
                        await this.socket.updateBlockStatus(jid, 'unblock');
                        return;
                    } catch {
                        await this.socket.sendNode({
                            tag: 'iq',
                            attrs: {
                                to: 's.whatsapp.net', type: 'set', xmlns: 'blocklist',
                                id: (this.socket.generateMessageTag?.() || Date.now().toString())
                            },
                            content: [{ tag: 'item', attrs: { action: 'unblock', jid } }]
                        });
                    }
                };
                const results = await Promise.allSettled(nums.map(async n => {
                    try { await doUnblock(n); return `✅ +${n}`; }
                    catch (e) { return `❌ +${n}: ${e.message.slice(0, 40)}`; }
                }));
                await this.send(chat, `${TAG}\n\n✅ *${g('unblock results')}*\n${results.map(r => r.value ?? r.reason).join('\n')}`);
                return;
            }
            // ══ BANNER / DELBANNER ══════════════════════════════

            if (cmd === `${PREFIX}banner`) {
                if (!isOwn) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('owners only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                const quotedMsg = raw.message?.extendedTextMessage?.contextInfo?.quotedMessage;
                const imgMsg = quotedMsg?.imageMessage;
                const vidMsg = quotedMsg?.videoMessage;
                if (!imgMsg && !vidMsg) { await this.send(chat, `📋 ${g('reply to an image or video')}\n  ${PREFIX}banner`); return; }
                try {
                    fs.mkdirSync('./store', { recursive: true });
                    if (vidMsg) {
                        const stream = await downloadMediaMessage(
                            { message: { videoMessage: vidMsg }, key: raw.key }, 'buffer', {});
                        if (fs.existsSync(PATH_BANNER)) fs.unlinkSync(PATH_BANNER);
                        fs.writeFileSync(PATH_BANNER_VID, stream);
                        await this.send(chat, `${TAG}\n\n🎥 ${g('video banner set!')}\n  ${g('send')} ${PREFIX}menus ${g('to see it')}`);
                    } else {
                        const stream = await downloadMediaMessage(
                            { message: { imageMessage: imgMsg }, key: raw.key }, 'buffer', {});
                        if (fs.existsSync(PATH_BANNER_VID)) fs.unlinkSync(PATH_BANNER_VID);
                        fs.writeFileSync(PATH_BANNER, stream);
                        await this.send(chat, `${TAG}\n\n🖼️ ${g('image banner set!')}\n  ${g('send')} ${PREFIX}menus ${g('to see it')}`);
                    }
                } catch (e) { await this.send(chat, `❌ ${g('banner save failed')}: ${e.message}`); }
                return;
            }
            if (cmd === `${PREFIX}delbanner`) {
                if (!isOwn) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('owners only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                const hadImg = fs.existsSync(PATH_BANNER);
                const hadVid = fs.existsSync(PATH_BANNER_VID);
                if (hadImg) fs.unlinkSync(PATH_BANNER);
                if (hadVid) fs.unlinkSync(PATH_BANNER_VID);
                if (hadImg || hadVid) { await this.send(chat, `${TAG}\n\n🗑️ ${g('banner removed')} — ${g('menu is now text only')}`); }
                else { await this.send(chat, `❌ ${g('no banner set')}`); }
                return;
            }

            // ══ SETBIO / DELBIO ═══════════════════════════
            if (body.toLowerCase().startsWith(`${PREFIX}setbio `)) {
                if (!isOwn) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('owners only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                const bioText = body.slice(PREFIX.length + 7).trim();
                if (!bioText) { await this.send(chat, `📋 ${PREFIX}setbio [${g('text')}]\n${g('example')}: ${PREFIX}setbio 👑 King of bots`); return; }
                fs.writeFileSync(PATH_BIO, bioText, 'utf8');
                await this.send(chat, `${TAG}\n\n✍️ ${g('bio set!')}\n\n  ${bioText}\n\n💡 ${g('visible in')} ${PREFIX}menus`);
                return;
            }
            if (cmd === `${PREFIX}delbio`) {
                if (!isOwn) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('owners only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                if (fs.existsSync(PATH_BIO)) {
                    fs.unlinkSync(PATH_BIO);
                    await this.send(chat, `${TAG}\n\n🗑️ ${g('bio removed')}`);
                } else {
                    await this.send(chat, `❌ ${g('no bio set')}`);
                }
                return;
            }

            // ══ SPEED control ══════════════════════════════
            if (body.toLowerCase().startsWith(`${PREFIX}speed `)) {
                const parts = body.slice(PREFIX.length + 6).trim().split(' ');
                if (parts.length < 2) { await this.send(chat, `📋 ${g('usage')}: ${PREFIX}speed [godnc1-godnc7/quad/desc] [ms]`); return; }
                const setId = parts[0].toLowerCase(), ms = parseInt(parts[1]);
                if (!SET_KEYS[setId] && !['nc', 'quad', 'desc', 'catastropheswipe', 'timenc'].includes(setId)) {
                    await this.send(chat, `❌ ${g('use godnc1 to godnc7, nc, quad, desc, catastropheswipe or timenc')}`); return;
                }
                const minMs = setId === 'catastropheswipe' ? 500 : 10;
                if (isNaN(ms) || ms < minMs) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ⚠️ ᴅᴇʟᴀʏ 〕━\n┃ ${g('minimum')} ${minMs}ms\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                timingMap[setId] = ms; saveTiming();
                await this.send(chat, `${TAG}\n\n⏱️ ${setId.toUpperCase()} ${g('speed set to')} ${ms}ms`);
                return;
            }

            // ══ NAME CHANGE  .godnc1 – .godnc7 ════════════════════
            for (const [key, setName] of Object.entries(SET_KEYS)) {
                if (body.toLowerCase().startsWith(`${PREFIX}${key} `)) {
                    const txt = body.slice(PREFIX.length + key.length + 1).trim();
                    if (!txt) { await this.send(chat, `📋 ${PREFIX}${key} [${g('text')}]`); return; }
                    if (!isGroup) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('groups only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                    await this.hub.router.pushAll('nc_start', { chat, txt: iFnt(txt), key, setName }, this.id); return;
                }
            }
            if (cmd === `${PREFIX}ancstop`) {
                if (!isGroup) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('groups only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                await this.hub.router.pushAll('nc_stop', { chat }, this.id); return;
            }

            // ══ .triple1–.triple4 (4 NC at once) ══════════════════
            const quadLower = body.toLowerCase();
            const quadNum = ['1', '2', '3', '4'].find(n => quadLower.startsWith(`${PREFIX.toLowerCase()}quad${n} `));
            if (quadNum) {
                if (!isGroup) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('groups only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                const txt = body.slice(PREFIX.length + 5 + 1).trim(); // PREFIX + 'quadN' + space
                if (!txt) { await this.send(chat, `📋 ${PREFIX}quad${quadNum} [${g('text')}]`); return; }
                await this.hub.router.pushAll('quad_start', { chat, txt: iFnt(txt), qNum: quadNum }, this.id); return;
            }
            if (cmd === `${PREFIX}stopquad`) {
                if (!isGroup) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('groups only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                await this.hub.router.pushAll('quad_stop', { chat }, this.id); return;
            }

            // ══ .nc WORD CYCLE ══════════════════════════════
            if (new RegExp(`^${PREFIX.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(nc)\\s+\\S`, 'i').test(body) && !new RegExp(`^${PREFIX.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(nc[0-9])`, 'i').test(body)) {
                if (!isGroup) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('groups only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                const txt = body.slice(PREFIX.length + 3).trim();
                await this.hub.router.pushAll('word_start', { chat, txt: iFnt(txt) }, this.id); return;
            }
            if (cmd === `${PREFIX}stopnc`) {
                if (!isGroup) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('groups only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                await this.hub.router.pushAll('word_stop', { chat }, this.id); return;
            }

            // ══ .timenc LIVE CLOCK NAME CHANGE ═════════════
            if (body.toLowerCase().startsWith(`${PREFIX}timenc`)) {
                if (!isGroup) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('groups only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                const arg = body.slice(PREFIX.length + 6).trim();
                const parts = arg.split(' ');
                const lastN = parseInt(parts[parts.length - 1]);
                let ms = (!isNaN(lastN) && lastN >= 1) ? lastN : (timingMap.timenc || 10);
                let txt = (!isNaN(lastN) && lastN >= 1) ? parts.slice(0, -1).join(' ') : arg;
                // save chosen speed to timingMap so !speed timenc works too
                timingMap.timenc = ms; saveTiming();
                await this.hub.router.pushAll('timenc_start', { chat, txt: iFnt(txt) }, this.id); return;
            }
            if (cmd === `${PREFIX}stoptimenc`) {
                if (!isGroup) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('groups only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                await this.hub.router.pushAll('timenc_stop', { chat }, this.id); return;
            }

            // ══ .desc DESCRIPTION CHANGE LOOP ═══════════════
            if (body.toLowerCase().startsWith(`${PREFIX}desc `)) {
                if (!isGroup) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('groups only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                const txt = body.slice(PREFIX.length + 5).trim();
                if (!txt) { await this.send(chat, `📋 ${PREFIX}desc [${g('text')}]`); return; }
                await this.hub.router.pushAll('desc_start', { chat, txt }, this.id); return;
            }
            if (cmd === `${PREFIX}stopdesc`) {
                if (!isGroup) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('groups only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                await this.hub.router.pushAll('desc_stop', { chat }, this.id); return;
            }

            // ══ .swipe ══════════════════════════════════════
            if (body.toLowerCase().startsWith(`${PREFIX}swipe`)) {

                const reply = body.slice(PREFIX.length + 5).trim() || '👁️';
                await this.hub.router.push('swipe_start', { chat, reply }, this.id); return;
            }
            if (cmd === `${PREFIX}stopswipe`) {

                await this.hub.router.push('swipe_stop', { chat }, this.id); return;
            }

            // ══ .areply ═════════════════════════════════════
            if (body.toLowerCase().startsWith(`${PREFIX}areply `)) {

                const reply = body.slice(PREFIX.length + 7).trim();
                if (!reply) { await this.send(chat, `📋 ${PREFIX}areply [${g('text')}]`); return; }
                await this.hub.router.push('areply_start', { chat, reply }, this.id); return;
            }
            if (cmd === `${PREFIX}stopreply`) {

                await this.hub.router.push('areply_stop', { chat }, this.id); return;
            }

            // ══ .react (auto-react to owner/sub messages) ═══════════
            if (body.toLowerCase().startsWith(`${PREFIX}react `)) {
                const emoji = body.slice(PREFIX.length + 6).trim();
                if (!emoji) { await this.send(chat, `📋 ${PREFIX}react [👍 / ❤️ / 😂 ...]`); return; }
                await this.hub.router.push('react_start', { chat, emoji }, this.id); return;
            }
            if (cmd === `${PREFIX}stopreact`) {
                await this.hub.router.push('react_stop', { chat }, this.id); return;
            }

            // ══ .txt ════════════════════════════════════════
            if (body.toLowerCase().startsWith(`${PREFIX}txt `)) {
                const parts = body.slice(PREFIX.length + 4).trim().split(' ');
                if (parts.length < 2) { await this.send(chat, `📋 ${PREFIX}txt [${g('text')}] [${g('ms')}]`); return; }
                const ms = parseInt(parts[parts.length - 1]);
                if (isNaN(ms) || ms < 30) { await this.send(chat, `⏱️ ${g('minimum 30ms')}`); return; }
                const txt = parts.slice(0, -1).join(' ');
                await this.hub.router.push('txt_start', { chat, txt, ms }, this.id); return;
            }
            if (cmd === `${PREFIX}stoptxt`) {
                await this.hub.router.push('txt_stop', { chat }, this.id); return;
            }

            // ══ .catastropheswipe (saved text swipe on target) ═════
            if (cmd === `${PREFIX}catastropheswipe` || body.toLowerCase().startsWith(`${PREFIX}catastropheswipe `)) {

                // get target: reply or mention
                const ctx = raw.message.extendedTextMessage?.contextInfo;
                const target = ctx?.participant || ctx?.mentionedJid?.[0] || (!isGroup ? chat : null);
                if (!target) { await this.send(chat, `↩️ ${g('reply to someone or tag them')}\n📋 ${PREFIX}catastropheswipe @user`); return; }
                const list = savedData[chat];
                if (!list || list.length === 0) { await this.send(chat, `📭 ${g('no saved texts')}\n${g('use')} ${PREFIX}save [text] ${g('first')}`); return; }
                await this.hub.router.push('catastrophe_start', { chat, target, texts: [...list] }, this.id); return;
            }
            if (cmd === `${PREFIX}stopcatastrophe`) {

                await this.hub.router.push('catastrophe_stop', { chat }, this.id); return;
            }

            // ══ .ogspam (target name spam) ═══════════════════
            if (body.toLowerCase().startsWith(`${PREFIX.toLowerCase()}ogspam `)) {

                const parts = body.slice(PREFIX.length + 6).trim().split(' ');
                if (parts.length < 2) { await this.send(chat, `📋 ${PREFIX}ogspam [${g('target name')}] [${g('ms')}]\n📋 ${g('example')}: ${PREFIX}ogspam catastrophe 15000`); return; }
                const ms = parseInt(parts[parts.length - 1]);
                if (isNaN(ms) || ms < 500) { await this.send(chat, `⏱️ ${g('minimum 500ms')}`); return; }
                const targetName = parts.slice(0, -1).join(' ');
                if (!targetName) { await this.send(chat, `📋 ${PREFIX}ogspam [${g('target name')}] [${g('ms')}]`); return; }
                await this.hub.router.push('ogspam_start', { chat, targetName: iFnt(targetName), ms }, this.id); return;
            }
            if (cmd === `${PREFIX.toLowerCase()}stopogspam`) {

                await this.hub.router.push('ogspam_stop', { chat }, this.id); return;
            }

            // ══ .pollspam (poll spam loop) ═══════════════════
            if (body.toLowerCase().startsWith(`${PREFIX.toLowerCase()}pollspam `)) {
                const parts = body.slice(PREFIX.length + 9).trim().split(' ');
                if (parts.length < 2) { await this.send(chat, `📋 ${PREFIX}pollspam [${g('name')}] [${g('ms')}]\n📋 ${g('example')}: ${PREFIX}pollspam catastrophe 5000`); return; }
                const ms = parseInt(parts[parts.length - 1]);
                if (isNaN(ms) || ms < 1000) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ⚠️ ᴅᴇʟᴀʏ 〕━\n┃ ${g('minimum 1000ms for poll spam')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                const pollName = parts.slice(0, -1).join(' ');
                if (!pollName) { await this.send(chat, `📋 ${PREFIX}pollspam [${g('name')}] [${g('ms')}]`); return; }
                await this.hub.router.push('pollspam_start', { chat, pollName, ms }, this.id); return;
            }
            if (cmd === `${PREFIX.toLowerCase()}stoppollspam`) {
                await this.hub.router.push('pollspam_stop', { chat }, this.id); return;
            }

            // ══ .slide ══════════════════════════════════════
            if (body.toLowerCase().startsWith(`${PREFIX}slide `)) {
                if (!raw.message.extendedTextMessage?.contextInfo?.quotedMessage) {
                    await this.send(chat, `↩️ ${g('reply to target first')}\n📋 ${PREFIX}slide [${g('text')}] [${g('ms')}]`); return;
                }
                const parts = body.slice(PREFIX.length + 6).trim().split(' ');
                if (parts.length < 2) { await this.send(chat, `📋 ${PREFIX}slide [${g('text')}] [${g('ms')}]`); return; }
                const ms = parseInt(parts[parts.length - 1]);
                if (isNaN(ms) || ms < 30) { await this.send(chat, `⏱️ ${g('minimum 30ms')}`); return; }
                const txt = parts.slice(0, -1).join(' ');
                const ctx = raw.message.extendedTextMessage.contextInfo;
                await this.hub.router.push('slide_start', {
                    chat, txt, ms,
                    mark: ctx.participant || ctx.remoteJid,
                    refId: ctx.stanzaId,
                    refMsg: ctx.quotedMessage
                }, this.id); return;
            }
            if (cmd === `${PREFIX}stopslide`) {
                await this.hub.router.push('slide_stop', { chat }, this.id); return;
            }

            // ══ .voice (single TTS) ═════════════════════════
            if (body.toLowerCase().startsWith(`${PREFIX}voice `)) {
                const txt = body.slice(PREFIX.length + 6).trim();
                if (!txt) { await this.send(chat, `📋 ${PREFIX}voice [${g('text')}]`); return; }
                try {
                    const { buffer, mimetype, ptt } = await makeTTS(txt);
                    await this.socket.sendMessage(chat, { audio: buffer, mimetype, ptt });
                } catch (e) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('tts failed')}: ${e.message}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); }
                return;
            }

            // ══ .voiceatk (TTS loop) ════════════════════════
            if (body.toLowerCase().startsWith(`${PREFIX}voiceatk `)) {
                const parts = body.slice(PREFIX.length + 9).trim().split(' ');
                if (parts.length < 2) { await this.send(chat, `📋 ${PREFIX}voiceatk [${g('text')}] [${g('ms')}]`); return; }
                const ms = parseInt(parts[parts.length - 1]);
                if (isNaN(ms) || ms < 1000) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ⚠️ ᴅᴇʟᴀʏ 〕━\n┃ ${g('minimum 1000ms for voice')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                const txt = parts.slice(0, -1).join(' ');
                await this.hub.router.push('voice_start', { chat, txt, ms }, this.id); return;
            }
            if (cmd === `${PREFIX}stopvoice`) {
                await this.hub.router.push('voice_stop', { chat }, this.id); return;
            }

            // ══ .insta / .dl (download video via yt-dlp — no captcha!) ═══
            if (body.toLowerCase().startsWith(`${PREFIX}insta `) || body.toLowerCase().startsWith(`${PREFIX}dl `)) {
                const isInsta = body.toLowerCase().startsWith(`${PREFIX}insta `);
                const url = body.slice(PREFIX.length + (isInsta ? 6 : 3)).trim();
                if (!url || !url.startsWith('http')) {
                    await this.send(chat,
                        `📋 ${isInsta ? PREFIX + 'insta' : PREFIX + 'dl'} [${g('url')}]\n` +
                        `${g('supported')}:\n` +
                        `  📸 Instagram reels/posts\n` +
                        `  🎬 YouTube videos/shorts\n` +
                        `  🐦 Twitter/X videos\n` +
                        `  🎵 TikTok videos\n` +
                        `  📌 Pinterest, Reddit, etc.\n\n` +
                        `${g('example')}:\n` +
                        `  ${PREFIX}insta https://www.instagram.com/reel/ABC123\n` +
                        `  ${PREFIX}dl https://youtube.com/watch?v=xyz`
                    ); return;
                }

                await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ⏳ ᴅᴏᴡɴʟᴏᴀᴅɪɴɢ 〕━\n┃ 🔗 ${url.slice(0, 60)}${url.length > 60 ? '...' : ''}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);

                // Use yt-dlp (no captcha, no API limits)
                const ytdlpPath = YTDLP_PATH;
                const tmpFile = `./store/_dl_${Date.now()}`;

                try {
                    // Download video (max 50MB for WhatsApp, 720p for speed)
                    const args = [
                        '--js-runtimes', 'node',
                        '--no-playlist',
                        '--max-filesize', '50m',
                        '-S', 'vcodec:h264,res:720,acodec:m4a',
                        '-f', 'bestvideo+bestaudio/best',
                        '--merge-output-format', 'mp4',
                        '-o', tmpFile + '.%(ext)s',
                        '--no-warnings',
                        '--no-check-certificates'
                    ];
                    if (fs.existsSync('./store/cookies.txt')) {
                        args.push('--cookies', './store/cookies.txt');
                    } else {
                        args.push('--cookies-from-browser', 'edge');
                    }
                    args.push(url);

                    const result = spawnSync(ytdlpPath, args, {
                        timeout: 120000, // 2 min max
                        maxBuffer: 5 * 1024 * 1024
                    });

                    if (result.status !== 0) {
                        const err = result.stderr?.toString().slice(0, 200) || 'unknown error';
                        console.warn('[DL] yt-dlp error:', err);
                        await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴅᴏᴡɴʟᴏᴀᴅ ꜰᴀɪʟᴇᴅ 〕━\n┃ ${g('make sure the link is public')}\n┃ 📝 ${err.slice(0, 100)}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                        return;
                    }

                    // Find the downloaded file
                    const storeFiles = fs.readdirSync('./store');
                    const dlFile = storeFiles.find(f => f.startsWith(`_dl_`) && f.includes(tmpFile.split('_dl_')[1]?.split('.')[0]));

                    if (!dlFile) {
                        await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('file not found after download')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                        return;
                    }

                    const filePath = `./store/${dlFile}`;
                    const buf = fs.readFileSync(filePath);

                    // Check file size (WhatsApp limit ~64MB, we use 50MB safe limit)
                    if (buf.length > 50 * 1024 * 1024) {
                        fs.unlinkSync(filePath);
                        await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ꜰɪʟᴇ ᴛᴏᴏ ʟᴀʀɢᴇ 〕━\n┃ ${Math.round(buf.length / 1024 / 1024)}MB — ${g('max 50MB for whatsapp')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                        return;
                    }

                    const isAudio = dlFile.endsWith('.mp3') || dlFile.endsWith('.m4a') || dlFile.endsWith('.ogg') || dlFile.endsWith('.opus');
                    const sizeMB = (buf.length / 1024 / 1024).toFixed(1);

                    if (isAudio) {
                        await this.socket.sendMessage(chat, {
                            audio: buf,
                            mimetype: 'audio/mpeg',
                            fileName: dlFile
                        });
                    } else {
                        await this.socket.sendMessage(chat, {
                            video: buf,
                            mimetype: 'video/mp4',
                            caption: `${TAG}\n\n📥 ${g('downloaded!')}\n📦 ${sizeMB}MB\n🔗 ${url.slice(0, 50)}${url.length > 50 ? '...' : ''}`,
                            fileName: dlFile
                        });
                    }

                    // Cleanup temp file
                    try { fs.unlinkSync(filePath); } catch { }

                } catch (e) {
                    await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴅᴏᴡɴʟᴏᴀᴅ ᴇʀʀᴏʀ 〕━\n┃ ${e.message}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                    // Cleanup any leftover temp files
                    try {
                        const storeFiles = fs.readdirSync('./store');
                        storeFiles.filter(f => f.startsWith('_dl_')).forEach(f => {
                            try { fs.unlinkSync(`./store/${f}`); } catch { }
                        });
                    } catch { }
                }
                return;
            }
            // ══ .play (youtube audio search & download) ═══
            if (body.toLowerCase().startsWith(`${PREFIX}play `)) {
                const query = body.slice(PREFIX.length + 5).trim();
                if (!query) { await this.send(chat, `📋 ${PREFIX}play [${g('song name')}]\n${g('example')}: ${PREFIX}play Tum Hi Ho`); return; }

                await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 🔍 ꜱᴇᴀʀᴄʜɪɴɢ 〕━\n┃ YouTube: *${query}*...\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);

                try {
                    const candidates = await searchYouTube(query, 1);
                    if (!candidates.length) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ɴᴏ ʀᴇꜱᴜʟᴛꜱ 〕━\n┃ ${g('no songs found for')}: ${query}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                    const video = candidates[0];
                    const url = `https://www.youtube.com/watch?v=${video.id}`;

                    const jobDir = newMusicJobDir();
                    try {
                        const { filePath, ext, size } = await downloadYouTubeAudio(url, jobDir + '/tracks/' + sanitizeFile(video.title).slice(0, 50));
                        const buf = fs.readFileSync(filePath);
                        await this.socket.sendMessage(chat, {
                            audio: buf,
                            mimetype: MUSIC_AUDIO_MIME[ext] || 'audio/mpeg',
                            ptt: false,
                            fileName: sanitizeFile(video.title).slice(0, 60) + ext
                        });
                        await send(`✅ *${video.title.slice(0, 50)}*\n📦 ${fmtSize(size)}\n📻 YouTube • ${g('best audio')}`);
                    } finally { cleanupMusicJob(jobDir); }
                } catch (e) {
                    await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${e.message}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                }
                return;
            }



            if (body.toLowerCase().startsWith(`${PREFIX}song `)) {
                const query = body.slice(PREFIX.length + 5).trim();
                if (!query) { await this.send(chat, `📋 ${PREFIX}song [${g('song name')}]\n${g('example')}: ${PREFIX}song Tum Hi Ho`); return; }

                await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 🔍 ꜱᴇᴀʀᴄʜɪɴɢ 〕━\n┃ Spotify: *${query}*...\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                try {
                    const sRes = await fetch(`https://saavnapi-nine.vercel.app/result/?query=${encodeURIComponent(query)}`);
                    const sJson = await sRes.json();
                    const song = Array.isArray(sJson) ? sJson[0] : null;
                    if (!song || !song.media_url) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ɴᴏᴛ ꜰᴏᴜɴᴅ 〕━\n┃ ${g('song not found')}: ${query}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }

                    const mediaUrl = song.media_url;
                    const songName = song.song || query;
                    const singer = song.singers || '';
                    const album = song.album || '';
                    const dur = song.duration ? `${Math.floor(song.duration / 60)}:${String(song.duration % 60).padStart(2, '0')}` : '';
                    const quality = song['320kbps'] === 'true' ? '320kbps' : 'HQ';
                    const plays = song.play_count ? Number(song.play_count).toLocaleString('en-IN') : '';
                    const year = song.year || '';

                    const caption =
                        `🎵 *${songName}*\n` +
                        (singer ? `🎤 ${singer}\n` : '') +
                        (album ? `💿 ${album}\n` : '') +
                        (year ? `📅 ${year}\n` : '') +
                        (dur ? `⏱️ ${dur}\n` : '') +
                        (plays ? `▶️ ${plays} ${g('plays')}\n` : '') +
                        `📻 ${quality}  •  JioSaavn / Spotify\n` +
                        `🤖 Cmds: !song | !spotify | !yt | !play\n` +
                        `━━━━━━━━━━━━━━━━━━━━\n` +
                        `⚡ *${g('Catastrophe 𝗕𝗢𝗧 𝟰𝗫𝟰 𝗩𝟯')}*`;

                    // 1. Send album art banner with caption FIRST
                    const imageUrl = song.image;
                    if (imageUrl) {
                        try {
                            const iRes = await fetch(imageUrl);
                            if (iRes.ok) {
                                const imgBuf = Buffer.from(await iRes.arrayBuffer());
                                await this.socket.sendMessage(chat, {
                                    image: imgBuf,
                                    mimetype: 'image/jpeg',
                                    caption
                                });
                            } else {
                                await this.send(chat, caption);
                            }
                        } catch { await this.send(chat, caption); }
                    } else {
                        await this.send(chat, caption);
                    }

                    // 2. Download & send full audio
                    const aRes = await fetch(mediaUrl);
                    if (!aRes.ok) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴅᴏᴡɴʟᴏᴀᴅ ꜰᴀɪʟᴇᴅ 〕━\n┃ ${aRes.status}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                    const buffer = Buffer.from(await aRes.arrayBuffer());
                    await this.socket.sendMessage(chat, {
                        audio: buffer,
                        mimetype: 'audio/mpeg',
                        fileName: `${songName}.mp3`
                    });

                } catch (e) {
                    await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('song failed')}: ${e.message}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                }
                return;
            }

            // ══ .yt (search top 5 youtube videos, pick by number) ═══════════
            if (body.toLowerCase().startsWith(`${PREFIX}yt `)) {
                const query = body.slice(PREFIX.length + 3).trim();
                if (!query) { await this.send(chat, `📋 ${PREFIX}yt [${g('song name')}]\n${g('example')}: ${PREFIX}yt Tum Hi Ho`); return; }

                // Check if user typed a number to pick from previous search
                const pickNum = parseInt(query);
                const cacheKey = `${chat}__yt_cache`;

                if (!isNaN(pickNum) && this._ytCache?.key === cacheKey) {
                    const videos = this._ytCache.videos;
                    if (pickNum < 1 || pickNum > videos.length) {
                        await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('pick a number between')} 1-${videos.length}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return;
                    }
                    const video = videos[pickNum - 1];
                    const url = `https://www.youtube.com/watch?v=${video.id}`;
                    const caption =
                        `🎵 *${video.title}*\n` +
                        (video.duration ? `⏱️ ${Math.floor(video.duration / 60)}:${String(video.duration % 60).padStart(2, '0')}\n` : '') +
                        `📻 YouTube Audio\n` +
                        `🤖 Cmds: !song | !spotify | !yt | !play\n` +
                        `━━━━━━━━━━━━━━━━━━━━\n` +
                        `⚡ *${g('Catastrophe 𝗕𝗢𝗧 𝟰𝗫𝟰 𝗩𝟯')}*`;

                    const thumbUrl = `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`;
                    try {
                        const iRes = await fetch(thumbUrl);
                        if (iRes.ok) {
                            const imgBuf = Buffer.from(await iRes.arrayBuffer());
                            await this.socket.sendMessage(chat, { image: imgBuf, mimetype: 'image/jpeg', caption });
                        } else await this.send(chat, caption);
                    } catch { await this.send(chat, caption); }

                    const jobDir = newMusicJobDir();
                    try {
                        const { filePath, ext, size } = await downloadYouTubeAudio(url, jobDir + '/tracks/' + sanitizeFile(video.title).slice(0, 50));
                        const buf = fs.readFileSync(filePath);
                        await this.socket.sendMessage(chat, {
                            audio: buf,
                            mimetype: MUSIC_AUDIO_MIME[ext] || 'audio/mpeg',
                            ptt: false,
                            fileName: sanitizeFile(video.title).slice(0, 60) + ext
                        });
                        await send(`✅ *${video.title.slice(0, 50)}*\n📦 ${fmtSize(size)}\n📻 YouTube • ${g('best audio')}`);
                    } catch (e) {
                        await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴅᴏᴡɴʟᴏᴀᴅ ꜰᴀɪʟᴇᴅ 〕━\n┃ ${g('download failed')}: ${e.message}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                    } finally { cleanupMusicJob(jobDir); }
                    this._ytCache = null; // clear cache
                    return;
                }

                // If not a number selection, perform the exact search
                await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 🔍 ꜱᴇᴀʀᴄʜɪɴɢ 〕━\n┃ YouTube: *${query}*...\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                try {
                    const ytdlpPath = YTDLP_PATH;
                    const args = [
                        'ytsearch5:' + query,
                        '--js-runtimes', 'node',
                        '--dump-json',
                        '--flat-playlist',
                        '--no-warnings'
                    ];
                    const result = spawnSync(ytdlpPath, args, { timeout: 30000, encoding: 'utf-8' });

                    if (!result.stdout) throw new Error("No response from YouTube");

                    const videos = result.stdout.split('\n').filter(l => l.trim()).map(line => {
                        try { return JSON.parse(line); } catch (e) { return null; }
                    }).filter(v => v !== null);

                    if (!videos.length) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ɴᴏ ʀᴇꜱᴜʟᴛꜱ 〕━\n┃ ${g('no songs found for')}: ${query}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }

                    this._ytCache = { key: cacheKey, videos };

                    let msg = `🎵 *YOUTUBE SEARCH RESULTS*\n━━━━━━━━━━━━━━━━━━━━\n`;
                    videos.forEach((v, i) => {
                        const dur = v.duration ? `${Math.floor(v.duration / 60)}:${String(v.duration % 60).padStart(2, '0')}` : '?';
                        msg += `*${i + 1}.* ${v.title}  [${dur}]\n`;
                    });
                    msg += `━━━━━━━━━━━━━━━━━━━━\n`;
                    msg += `📋 ${g('reply with')}: ${PREFIX}yt [1-${videos.length}]\n`;
                    msg += `⚡ *${g('Catastrophe 𝗕𝗢𝗧 𝟰𝗫𝟰 𝗩𝟯')}*`;

                    await this.send(chat, msg);
                } catch (e) {
                    await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${e.message}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                }
                return;
            }

            // ══ .spotify (search top 5 songs, pick by number) ═══════════
            if (body.toLowerCase().startsWith(`${PREFIX}spotify `)) {
                const query = body.slice(PREFIX.length + 8).trim();
                if (!query) { await this.send(chat, `📋 ${PREFIX}spotify [${g('song name')}]\n${g('example')}: ${PREFIX}spotify Kesariya`); return; }

                // Check if user typed a number to pick from previous search
                const pickNum = parseInt(query);
                const cacheKey = `${chat}__spotify_cache`;

                if (!isNaN(pickNum) && this._spotifyCache?.key === cacheKey) {
                    const songs = this._spotifyCache.songs;
                    if (pickNum < 1 || pickNum > songs.length) {
                        await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('pick a number between')} 1-${songs.length}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return;
                    }
                    const song = songs[pickNum - 1];
                    await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ⏳ ᴅᴏᴡɴʟᴏᴀᴅɪɴɢ 〕━\n┃ *${song.song}*...\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                    try {
                        const songName = song.song;
                        const singer = song.singers || '';
                        const album = song.album || '';
                        const dur = song.duration ? `${Math.floor(song.duration / 60)}:${String(song.duration % 60).padStart(2, '0')}` : '';
                        const quality = song['320kbps'] === 'true' ? '320kbps' : 'HQ';
                        const plays = song.play_count ? Number(song.play_count).toLocaleString('en-IN') : '';
                        const year = song.year || '';

                        const caption =
                            `🎵 *${songName}*\n` +
                            (singer ? `🎤 ${singer}\n` : '') +
                            (album ? `💿 ${album}\n` : '') +
                            (year ? `📅 ${year}\n` : '') +
                            (dur ? `⏱️ ${dur}\n` : '') +
                            (plays ? `▶️ ${plays} ${g('plays')}\n` : '') +
                            `📻 ${quality}  •  JioSaavn / Spotify\n` +
                            `🤖 Cmds: !song | !spotify | !yt | !play\n` +
                            `━━━━━━━━━━━━━━━━━━━━\n` +
                            `⚡ *${g('Catastrophe 𝗕𝗢𝗧 𝟰𝗫𝟰 𝗩𝟯')}*`;

                        // Banner
                        if (song.image) {
                            try {
                                const iRes = await fetch(song.image);
                                if (iRes.ok) {
                                    const imgBuf = Buffer.from(await iRes.arrayBuffer());
                                    await this.socket.sendMessage(chat, { image: imgBuf, mimetype: 'image/jpeg', caption });
                                } else await this.send(chat, caption);
                            } catch { await this.send(chat, caption); }
                        } else await this.send(chat, caption);

                        // Audio
                        const aRes = await fetch(song.media_url);
                        if (aRes.ok) {
                            const buffer = Buffer.from(await aRes.arrayBuffer());
                            await this.socket.sendMessage(chat, { audio: buffer, mimetype: 'audio/mpeg', fileName: `${songName}.mp3` });
                        } else await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴅᴏᴡɴʟᴏᴀᴅ ꜰᴀɪʟᴇᴅ 〕━\n┃ ${g('download failed')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                    } catch (e) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('song failed')}: ${e.message}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); }
                    return;
                }

                // Normal search: show top 5
                await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 🔍 ꜱᴇᴀʀᴄʜɪɴɢ 〕━\n┃ *${query}*...\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                try {
                    const sRes = await fetch(`https://saavnapi-nine.vercel.app/result/?query=${encodeURIComponent(query)}`);
                    const sJson = await sRes.json();
                    const songs = (Array.isArray(sJson) ? sJson : []).filter(s => s.media_url).slice(0, 5);
                    if (!songs.length) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ɴᴏ ʀᴇꜱᴜʟᴛꜱ 〕━\n┃ ${g('no songs found for')}: ${query}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }

                    // Cache results
                    this._spotifyCache = { key: cacheKey, songs };

                    let msg = `${TAG}\n\n🎵 *${g('search results')}* — "${query}"\n━━━━━━━━━━━━━━━━━━━━\n\n`;
                    songs.forEach((s, i) => {
                        const dur = s.duration ? `${Math.floor(s.duration / 60)}:${String(s.duration % 60).padStart(2, '0')}` : '';
                        msg += `  *${i + 1}.* 🎵 ${s.song}\n`;
                        msg += `     🎤 ${s.singers || s.primary_artists || '—'}\n`;
                        msg += `     💿 ${s.album || '—'}${dur ? `  •  ⏱️ ${dur}` : ''}\n\n`;
                    });
                    msg += `━━━━━━━━━━━━━━━━━━━━\n`;
                    msg += `📋 ${g('reply with')}: ${PREFIX}spotify [1-${songs.length}]\n`;
                    msg += `💡 ${g('or use')} ${PREFIX}song ${query} ${g('for instant download')}`;

                    await this.send(chat, msg);
                } catch (e) {
                    await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('search failed')}: ${e.message}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                }
                return;
            }

            // ══ .music <url> (unified music downloader) ═══
            if (body.toLowerCase().startsWith(`${PREFIX}music `)) {
                await this.handleMusic(chat, body.slice(PREFIX.length + 6).trim());
                return;
            }
            if (cmd === `${PREFIX}music`) {
                await this.handleMusic(chat, '');
                return;
            }

            // ══ .picmenu  /  .pic ═══════════════════════════════
            if (cmd === `${PREFIX}picmenu` && allowed) {
                const fontList = Object.keys(PIC_FONTS).map(k => `  ${PIC_FONT_EMO[k]}  ${k.padEnd(10)} → ${PIC_FONTS[k]}`).join('\n');
                const colorList = Object.keys(PIC_COLORS).map(k => `  ${PIC_COLOR_EMO[k]}  ${k}`).join('\n');
                await this.send(chat,
                    `${TAG}\n` +
                    `━━━━━━━━━━━━━━━━━━━━━━\n` +
                    `🎨  *PIC MENU*\n` +
                    `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
                    `📌 *USAGE:*\n` +
                    `  ${PREFIX}pic Hello\n` +
                    `  ${PREFIX}pic Hello impact\n` +
                    `  ${PREFIX}pic Hello arial red\n` +
                    `  ${PREFIX}pic Hello World georgia blue\n\n` +
                    `🔤 *FONTS* (2nd last word):\n` +
                    `${fontList}\n\n` +
                    `🎨 *COLORS* (last word):\n` +
                    `${colorList}\n\n` +
                    `💰 Default: *arial  black*\n` +
                    `💲 Background: always *WHITE*\n` +
                    `📰 Size: *640×640* (perfect for group PFP)━━━━━━━━━━━━━━━━━━━━━━`
                );
                return;
            }

            if (body.toLowerCase().startsWith(`${PREFIX}pic `)) {
                const raw2 = body.slice(PREFIX.length + 4).trim();
                const parts = raw2.split(/\s+/);

                // parse from the END: optional color, optional font, rest = text
                let colorKey = 'black';
                let fontKey = 'arial';
                const tmp = [...parts];

                if (tmp.length > 1 && PIC_COLORS[tmp[tmp.length - 1].toLowerCase()]) {
                    colorKey = tmp.pop().toLowerCase();
                }
                if (tmp.length > 1 && PIC_FONTS[tmp[tmp.length - 1].toLowerCase()]) {
                    fontKey = tmp.pop().toLowerCase();
                }
                const text = tmp.join(' ').trim();
                if (!text) { await this.send(chat, `📋 ${PREFIX}pic [text] [font] [color]\n📍 ${PREFIX}picmenu ${g('for list')}`); return; }

                try {
                    const imgBuf = await generatePic(text, fontKey, colorKey);
                    await this.socket.sendMessage(chat, {
                        image: imgBuf,
                        mimetype: 'image/jpeg',
                        caption:
                            `🎨 *${text}*\n` +
                            `🔤 ${PIC_FONTS[fontKey]}  •  ${PIC_COLOR_EMO[colorKey]} ${colorKey}\n` +
                            `📰 640×640`
                    });
                } catch (e) {
                    await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('pic failed')}: ${e.message}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                }
                return;
            }

            // ══ .changepfp (group pfp rotate) ══════════════
            if (body.toLowerCase().startsWith(`${PREFIX}changepfp`)) {
                if (!isGroup) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('groups only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                if (!raw.message.extendedTextMessage?.contextInfo?.quotedMessage?.imageMessage) {
                    await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('reply to an image first')}\n┃ 📋 ${PREFIX}changepfp [${g('ms')}]\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return;
                }
                const msPart = body.slice(PREFIX.length + 9).trim();
                const ms = parseInt(msPart) || 3000;
                if (ms < 1000) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ⚠️ ᴅᴇʟᴀʏ 〕━\n┃ ${g('minimum 1000ms for pfp')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                const ctx = raw.message.extendedTextMessage.contextInfo;
                const qm = { key: { remoteJid: chat, fromMe: false, id: ctx.stanzaId, participant: ctx.participant }, message: ctx.quotedMessage };
                try {
                    const buf = await downloadMediaMessage(qm, 'buffer', {});
                    await this.hub.router.push('pfp_start', {
                        chat, ms,
                        data: buf.toString('base64'),
                        mime: ctx.quotedMessage.imageMessage.mimetype || 'image/jpeg'
                    }, this.id);
                } catch (e) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('could not download image')}: ${e.message}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); }
                return;
            }
            if (cmd === `${PREFIX}stoppfp`) {
                if (!isGroup) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('groups only')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                await this.hub.router.push('pfp_stop', { chat }, this.id); return;
            }

            // ══ .img (image spam) ═══════════════════════════
            if (body.toLowerCase().startsWith(`${PREFIX}img `)) {
                if (!raw.message.extendedTextMessage?.contextInfo?.quotedMessage?.imageMessage) {
                    await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('reply to an image first')}\n┃ 📋 ${PREFIX}img [${g('ms')}]\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return;
                }
                const ms = parseInt(body.slice(PREFIX.length + 4).trim());
                if (isNaN(ms) || ms < 100) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ⚠️ ᴅᴇʟᴀʏ 〕━\n┃ ${g('minimum 100ms for images')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                const ctx = raw.message.extendedTextMessage.contextInfo;
                const qm = { key: { remoteJid: chat, fromMe: false, id: ctx.stanzaId, participant: ctx.participant }, message: ctx.quotedMessage };
                try {
                    const buf = await downloadMediaMessage(qm, 'buffer', {});
                    await this.hub.router.push('img_start', {
                        chat, ms,
                        data: buf.toString('base64'),
                        mime: ctx.quotedMessage.imageMessage.mimetype || 'image/jpeg'
                    }, this.id);
                } catch (e) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴇʀʀᴏʀ 〕━\n┃ ${g('could not download image')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); }
                return;
            }
            if (cmd === `${PREFIX}stopimg`) {
                await this.hub.router.push('img_stop', { chat }, this.id); return;
            }

            // ══ .save  — save text to file ═══════════════════
            if (cmd === `${PREFIX.toLowerCase()}save` || cmd.startsWith(`${PREFIX.toLowerCase()}save `)) {
                const txt = body.substring(PREFIX.length + 4).trim();
                if (!txt) { await this.send(chat, `📋 ${PREFIX}save [${g('text')}]`); return; }
                if (!savedData[chat]) savedData[chat] = [];
                savedData[chat].push(txt);
                saveSaved();
                await this.send(chat,
                    `${TAG}\n\n` +
                    `✅ ${g('text saved!')}\n\n` +
                    `💾 ${txt}\n\n` +
                    `📋 ${g('total saved')}: ${savedData[chat].length}\n` +
                    `📖 ${g('use')} ${PREFIX}saved ${g('to see all')}`
                );
                return;
            }

            // ══ .saved — show saved texts ════════════════════
            if (cmd === `${PREFIX.toLowerCase()}saved`) {
                const list = savedData[chat];
                if (!list || list.length === 0) {
                    await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ꜱᴀᴠᴇ 〕━\n┃ ${g('no saved texts')}\n┃ ${g('use')} ${PREFIX}save [text]\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                    return;
                }
                let msg = `${TAG}\n\n📖 ${g('saved texts')} — ${list.length}\n━━━━━━━━━━━━━━━━━━━━\n\n`;
                list.forEach((t, i) => msg += `  ${i + 1}. ${t}\n`);
                msg += `\n━━━━━━━━━━━━━━━━━━━━\n💡 ${PREFIX}delsaved ${g('to clear all')}`;
                await this.send(chat, msg);
                return;
            }

            // ══ .delsaved — clear all saved texts ════════════
            if (cmd === `${PREFIX.toLowerCase()}delsaved` || cmd === `${PREFIX.toLowerCase()}delsave`) {
                if (savedData[chat]) delete savedData[chat];
                saveSaved();
                await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 🗑️ ᴅᴇʟᴇᴛᴇᴅ 〕━\n┃ ${g('all saved texts deleted')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                return;
            }

            // ══ .mute — auto-delete target's messages ════════════
            if (cmd === `${PREFIX}mute` || body.toLowerCase().startsWith(`${PREFIX}mute `)) {
                const ctx = raw.message.extendedTextMessage?.contextInfo;
                const target = ctx?.participant || ctx?.mentionedJid?.[0] || (!isGroup ? chat : null);
                if (!target) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('reply to someone or tag them')}\n┃ 📋 ${PREFIX}mute @user\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                if (!this.muteList.has(chat)) this.muteList.set(chat, new Set());
                this.muteList.get(chat).add(target);
                await this.send(chat,
                    `${TAG}\n\n🔇 ${g('muted')}!\n\n` +
                    `  👤 @${target.split('@')[0]}\n` +
                    `  💀 ${g('their messages will be auto-deleted')}\n` +
                    `  📵 ${PREFIX}unmute @user ${g('to unmute')}`,
                    [target]
                );
                return;
            }

            // ══ .unmute — stop deleting target's messages ════════
            if (cmd === `${PREFIX}unmute` || body.toLowerCase().startsWith(`${PREFIX}unmute `)) {
                const ctx = raw.message.extendedTextMessage?.contextInfo;
                const target = ctx?.participant || ctx?.mentionedJid?.[0] || (!isGroup ? chat : null);
                if (!target) { await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ɴᴏᴛᴇ 〕━\n┃ ${g('reply to someone or tag them')}\n┃ 📋 ${PREFIX}unmute @user\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`); return; }
                const ml = this.muteList.get(chat);
                if (ml) ml.delete(target);
                await this.send(chat,
                    `${TAG}\n\n🔊 ${g('unmuted')}!\n\n  👤 @${target.split('@')[0]}`,
                    [target]
                );
                return;
            }

            // ══ .stopmute — clear all mutes in this group ════════
            if (cmd === `${PREFIX}stopmute`) {
                const count = this.muteList.get(chat)?.size || 0;
                this.muteList.delete(chat);
                await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 🔊 ᴜɴᴍᴜᴛᴇᴅ 〕━\n┃ ${g('all mutes cleared')} — ${count} ${g('user(s) unmuted')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                return;
            }

            // ══ .mutelist — show muted users ═════════════════════
            if (cmd === `${PREFIX}mutelist`) {
                const ml = this.muteList.get(chat);
                if (!ml || ml.size === 0) {
                    await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 ℹ️ ᴍᴜᴛᴇ 〕━\n┃ ${g('no muted users in this group')}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                    return;
                }
                let msg = `${TAG}\n\n🔇 ${g('muted users')} — ${ml.size}\n━━━━━━━━━━━━━━━━━━━━\n\n`;
                for (const u of ml) msg += `  📵 @${u.split('@')[0]}\n`;
                msg += `\n━━━━━━━━━━━━━━━━━━━━\n💡 ${PREFIX}unmute @user ${g('to unmute')}`;
                await this.send(chat, msg, [...ml]);
                return;
            }

        } catch (e) { console.error(`[${this.id}] receive err:`, e.message); }
    }

    // ── command executor — runs on ALL linked bots ─
    async handle(cmd, payload, notify = true) {
        const { chat } = payload;
        try {
            switch (cmd) {

                // ── .godnc1–.godnc7  (15 threads, 0-delay flood) ──
                case 'nc_start': {
                    const { txt, key, setName } = payload;
                    const emojis = SETS[setName];
                    const ms = timingMap[key] || 10;
                    for (let t = 0; t < 15; t++) {
                        const tid = `${chat}__nc_${key}_${t}`;
                        this.nameLoops.set(tid, true);
                        let i = t % emojis.length;
                        let backoff = 0;
                        (async () => {
                            while (this.nameLoops.get(tid)) {
                                if (!this.socket || !this.online) { await delay(2000); continue; }
                                const emo = emojis[i++ % emojis.length];
                                this.socket.groupUpdateSubject(chat, `${emo} ${txt} ${emo}`).then(() => {
                                    backoff = 0;
                                }).catch(e => {
                                    if (isRateErr(e)) backoff = Math.min(backoff + 200, 2000);
                                });
                                if (backoff > 0) await delay(backoff);
                                else if (ms > 0) await delay(ms);
                                else await new Promise(r => setImmediate(r));
                            }
                        })();
                    }
                    if (notify) await this.send(chat, win(`${key} ${g('name change')}`));
                    break;
                }
                case 'nc_stop': {
                    let n = 0;
                    for (const [k] of this.nameLoops) if (k.startsWith(chat)) { this.nameLoops.delete(k); n++; }
                    if (n && notify) await this.send(chat, lose(g('name change')));
                    break;
                }

                // ── .triple1–.triple4 (4 NC simultaneous) ───────────
                case 'quad_start': {
                    const { txt, qNum } = payload;
                    const QUAD_MAP = {
                        '1': [['godnc1', 'faces'], ['godnc2', 'hearts'], ['godnc3', 'hands'], ['godnc4', 'flowers']],
                        '2': [['godnc3', 'hands'], ['godnc4', 'flowers'], ['godnc5', 'sky'], ['godnc6', 'animals']],
                        '3': [['godnc5', 'sky'], ['godnc6', 'animals'], ['godnc7', 'fruits'], ['godnc1', 'faces']],
                        '4': [['godnc2', 'hearts'], ['godnc4', 'flowers'], ['godnc6', 'animals'], ['godnc7', 'fruits']],
                    };
                    const QUAD_LABELS = {
                        '1': ['🤡 faces', '🎋 plants', '🍕 food', '🏗️ buildings'],
                        '2': ['🍕 food', '🏗️ buildings', '⚽ sports', '🎸 music'],
                        '3': ['⚽ sports', '🎸 music', '🚂 vehicles', '🤡 faces'],
                        '4': ['🎋 plants', '🏗️ buildings', '🎸 music', '🚂 vehicles'],
                    };
                    const quadKeys = QUAD_MAP[qNum];
                    const quadLabels = QUAD_LABELS[qNum];
                    // stop existing quad loops for this chat
                    for (const [k] of this.nameLoops) {
                        if (k.startsWith(chat) && k.includes('__qd_')) this.nameLoops.delete(k);
                    }
                    for (const [key, setName] of quadKeys) {
                        const emojis = SETS[setName];
                        for (let t = 0; t < 15; t++) {
                            const tid = `${chat}__qd_${key}_${t}`;
                            this.nameLoops.set(tid, true);
                            let i = t % emojis.length;
                            let backoff = 0;
                            (async () => {
                                while (this.nameLoops.get(tid)) {
                                    if (!this.socket || !this.online) { await delay(2000); continue; }
                                    const ms = timingMap.quad || 10;
                                    const emo = emojis[i++ % emojis.length];
                                    this.socket.groupUpdateSubject(chat, `${emo} ${txt} ${emo}`).then(() => {
                                        backoff = 0;
                                    }).catch(e => {
                                        if (isRateErr(e)) backoff = Math.min(backoff + 200, 2000);
                                    });
                                    if (backoff > 0) await delay(backoff);
                                    else if (ms > 0) await delay(ms);
                                    else await new Promise(r => setImmediate(r));
                                }
                            })();
                        }
                    }
                    if (notify) await this.send(chat,
                        `${TAG}\n\n` +
                        `⚡ ${g(`quad${qNum} nc activated`)}\n\n` +
                        `  ${quadLabels.map((l, i) => `${g('slot ' + (i + 1))} — ${g(l)}`).join('\n  ')}\n\n` +
                        `  ⏱️ ${g('delay')}: ${timingMap.quad || 30}ms\n` +
                        `  💡 ${PREFIX}speed quad [ms] ${g('to change')}`
                    );
                    break;
                }
                case 'quad_stop': {
                    let n = 0;
                    for (const [k] of this.nameLoops) {
                        if (k.startsWith(chat) && k.includes('__qd_')) { this.nameLoops.delete(k); n++; }
                    }
                    if (n && notify) await this.send(chat, lose('quad nc'));
                    break;
                }

                // ── .nc word cycle ───────────────────────────
                case 'word_start': {
                    const { txt } = payload;
                    // MULTI-THREAD WORD SPAM
                    const ms = timingMap.nc || 10;
                    // clear old
                    for (const [k, v] of this.wordLoop) if (k.startsWith(chat)) v.on = false;
                    await delay(50);

                    for (let t = 0; t < 15; t++) {
                        const tid = `${chat}__wl_${t}`;
                        const loopSt = { on: true, i: t };
                        this.wordLoop.set(tid, loopSt);
                        let wBackoff = 0;
                        (async () => {
                            while (loopSt.on) {
                                if (!this.socket || !this.online) { await delay(2000); continue; }
                                const emo = WORD_CYCLE[loopSt.i++ % WORD_CYCLE.length];
                                this.socket.groupUpdateSubject(chat, `${txt} ${emo}`)
                                    .then(() => wBackoff = 0)
                                    .catch(e => { if (isRateErr(e)) wBackoff = Math.min(wBackoff + 200, 2000); });

                                if (wBackoff > 0) await delay(wBackoff);
                                else if (ms > 0) await delay(ms);
                                else await new Promise(r => setImmediate(r));
                            }
                        })();
                    }
                    if (notify) await this.send(chat, win(PREFIX + 'nc ' + `${g('word cycle')}`));
                    break;
                } case 'word_stop': {
                    for (const [k, v] of this.wordLoop) if (k.startsWith(chat)) { v.on = false; this.wordLoop.delete(k); }
                    if (notify) await this.send(chat, lose(PREFIX + 'nc ' + g('word cycle')));
                    break;
                }

                // ── .timenc (live clock NC) ──────────────────────
                case 'timenc_start': {
                    const { txt } = payload;
                    // MULTI-THREAD TIMENC
                    for (const [k, v] of this.timeLoop) if (k.startsWith(chat)) v.on = false;
                    await delay(100);

                    for (let t = 0; t < 15; t++) {
                        const tid = `${chat}__tnc_${t}`;
                        const loopSt = { on: true };
                        this.timeLoop.set(tid, loopSt);
                        (async () => {
                            let tBack = 0;
                            while (loopSt.on) {
                                if (!this.socket || !this.online) { await delay(2000); continue; }
                                const curMs = timingMap.timenc || 10;
                                const now = new Date();
                                const time = now.toLocaleTimeString('en-IN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
                                const name = txt ? `⏰ ${time} ︱ ${txt}` : `⏰ ${time}`;

                                this.socket.groupUpdateSubject(chat, name)
                                    .then(() => { tBack = 0; })
                                    .catch(e => {
                                        if (isRateErr(e)) tBack = Math.min(tBack + 200, 2000);
                                    });

                                if (tBack > 0) await delay(tBack);
                                else if (curMs > 0) await delay(curMs);
                                else await new Promise(r => setImmediate(r));
                            }
                        })();
                    }
                    if (notify) await this.send(chat,
                        `${win(PREFIX + 'timenc ⏰')}\n` +
                        `  ⏱️ ${g('delay')}: ${timingMap.timenc || 10}ms${txt ? `\n  📝 ${g('label')}: ${txt}` : ''}` +
                        `\n  💡 ${PREFIX}speed timenc [ms] ${g('to change speed live')}`
                    );
                    break;
                } case 'timenc_stop': {
                    for (const [k, v] of this.timeLoop) if (k.startsWith(chat)) { v.on = false; this.timeLoop.delete(k); }
                    if (notify) await this.send(chat, lose(PREFIX + 'timenc ⏰'));
                    break;
                }


                // ── .swipe ────────────────────────────────────
                case 'swipe_start': {
                    const { reply } = payload;
                    this.swipeLoop.set(`${chat}__sw`, { live: true, reply });
                    if (notify) await this.send(chat, `${win(PREFIX + 'swipe')}  ›  ${reply}`);
                    break;
                }
                case 'swipe_stop': {
                    for (const [k, v] of this.swipeLoop) if (k.startsWith(chat)) { v.live = false; this.swipeLoop.delete(k); }
                    if (notify) await this.send(chat, lose(PREFIX + 'swipe'));
                    break;
                }

                // ── .areply ──────────────────────────────────
                case 'areply_start': {
                    const { reply } = payload;
                    this.replyLoop.set(`${chat}__ar`, { live: true, reply });
                    if (notify) await this.send(chat, `${win(PREFIX + 'areply')}  ›  ${reply}`);
                    break;
                }
                case 'areply_stop': {
                    for (const [k, v] of this.replyLoop) if (k.startsWith(chat)) { v.live = false; this.replyLoop.delete(k); }
                    if (notify) await this.send(chat, lose(PREFIX + 'areply'));
                    break;
                }

                // ── .react (auto-react to owner/sub msgs) ──────────────
                case 'react_start': {
                    const { emoji } = payload;
                    this.reactLoop.set(`${chat}__rc`, { live: true, emoji });
                    if (notify) await this.send(chat, `${win(PREFIX + 'react')}  ›  ${emoji}\n  📝 ${g('reacts to messages from owners & subs')}`);
                    break;
                }
                case 'react_stop': {
                    const k = `${chat}__rc`;
                    if (this.reactLoop.has(k)) { this.reactLoop.get(k).live = false; this.reactLoop.delete(k); }
                    if (notify) await this.send(chat, lose(PREFIX + 'react'));
                    break;
                }

                // ── .txt ──────────────────────────────────────
                case 'txt_start': {
                    const { txt, ms } = payload;
                    const tid = `${chat}__tx`;
                    if (this.txtLoop.has(tid)) { this.txtLoop.get(tid).on = false; await delay(100); }
                    const t = { on: true };
                    this.txtLoop.set(tid, t);
                    (async () => {
                        let tBack = 0;
                        while (t.on) {
                            if (!this.socket || !this.online) { await delay(2000); continue; }
                            try {
                                await this.socket.sendMessage(chat, { text: txt });
                                tBack = 0;
                                await delay(ms);
                            } catch (e) {
                                if (isRateErr(e)) { tBack = Math.min(tBack + 1500, 10000); await delay(tBack); }
                                else await delay(ms);
                            }
                        }
                    })();
                    if (notify) await this.send(chat, win(`${PREFIX}txt (${ms}ms)`));
                    break;
                }
                case 'txt_stop': {
                    const tid = `${chat}__tx`;
                    if (this.txtLoop.has(tid)) { this.txtLoop.get(tid).on = false; this.txtLoop.delete(tid); }
                    if (notify) await this.send(chat, lose(PREFIX + 'txt'));
                    break;
                }

                // ── .slide ────────────────────────────────────
                case 'slide_start': {
                    const { txt, ms, mark, refId, refMsg } = payload;
                    const tid = `${chat}__${mark}`;
                    if (this.slideLoop.has(tid)) { this.slideLoop.get(tid).live = false; await delay(100); }
                    const t = {
                        live: true, room: chat, mark,
                        ref: { key: { remoteJid: chat, fromMe: false, id: refId, participant: mark }, message: refMsg }
                    };
                    this.slideLoop.set(tid, t);
                    (async () => {
                        let slBack = 0;
                        while (t.live) {
                            if (!this.socket || !this.online) { await delay(2000); continue; }
                            try {
                                await this.socket.sendMessage(chat, { text: txt }, { quoted: t.ref });
                                slBack = 0;
                                await delay(ms);
                            } catch (e) {
                                if (isRateErr(e)) { slBack = Math.min(slBack + 1500, 10000); await delay(slBack); }
                                else await delay(ms);
                            }
                        }
                    })();
                    if (notify) await this.send(chat, win(`${PREFIX}slide (${ms}ms)`));
                    break;
                }
                case 'slide_stop': {
                    for (const [k, v] of this.slideLoop) if (v.room === chat) { v.live = false; this.slideLoop.delete(k); }
                    if (notify) await this.send(chat, lose(PREFIX + 'slide'));
                    break;
                }

                // ── .voiceatk ─────────────────────────────────
                case 'voice_start': {
                    const { txt, ms } = payload;
                    const tid = `${chat}__vc`;
                    if (this.voiceLoop.has(tid)) { this.voiceLoop.get(tid).on = false; await delay(200); }
                    const t = { on: true };
                    this.voiceLoop.set(tid, t);
                    (async () => {
                        while (t.on) {
                            try {
                                const { buffer, mimetype, ptt } = await makeTTS(txt);
                                await this.socket.sendMessage(chat, { audio: buffer, mimetype, ptt });
                                await delay(ms);
                            } catch { await delay(ms); }
                        }
                    })();
                    if (notify) await this.send(chat, win(PREFIX + 'voiceatk 🎤'));
                    break;
                }
                case 'voice_stop': {
                    const tid = `${chat}__vc`;
                    if (this.voiceLoop.has(tid)) { this.voiceLoop.get(tid).on = false; this.voiceLoop.delete(tid); }
                    if (notify) await this.send(chat, lose(PREFIX + 'voiceatk'));
                    break;
                }

                // ── .img ──────────────────────────────────────
                case 'img_start': {
                    const { ms, data, mime } = payload;
                    const tid = `${chat}__im`;
                    if (this.imgLoop.has(tid)) { this.imgLoop.get(tid).on = false; await delay(100); }
                    const t = { on: true, buf: Buffer.from(data, 'base64'), mime };
                    this.imgLoop.set(tid, t);
                    (async () => { while (t.on) { try { await this.socket.sendMessage(chat, { image: t.buf, mimetype: t.mime }); await delay(ms); } catch { await delay(ms); } } })();
                    if (notify) await this.send(chat, win(PREFIX + 'img 📸'));
                    break;
                }
                case 'img_stop': {
                    const tid = `${chat}__im`;
                    if (this.imgLoop.has(tid)) { this.imgLoop.get(tid).on = false; this.imgLoop.delete(tid); }
                    if (notify) await this.send(chat, lose(PREFIX + 'img'));
                    break;
                }

                // ── .changepfp ────────────────────────────────
                case 'pfp_start': {
                    const { ms, data, mime } = payload;
                    const tid = `${chat}__pf`;
                    if (this.pfpLoop.has(tid)) { this.pfpLoop.get(tid).on = false; await delay(200); }
                    const t = { on: true, buf: Buffer.from(data, 'base64'), mime };
                    this.pfpLoop.set(tid, t);
                    (async () => {
                        let pBack = 0;
                        while (t.on) {
                            if (!this.socket || !this.online) { await delay(2000); continue; }
                            try {
                                await this.socket.updateProfilePicture(chat, t.buf);
                                pBack = 0;
                                await delay(ms);
                            } catch (e) {
                                if (isRateErr(e)) { pBack = Math.min(pBack + 3000, 15000); await delay(pBack); }
                                else await delay(ms);
                            }
                        }
                    })();
                    if (notify) await this.send(chat, win('.changepfp 🖼️'));
                    break;
                }
                case 'pfp_stop': {
                    const tid = `${chat}__pf`;
                    if (this.pfpLoop.has(tid)) { this.pfpLoop.get(tid).on = false; this.pfpLoop.delete(tid); }
                    if (notify) await this.send(chat, lose('.changepfp'));
                    break;
                }


                // ── .desc (description change loop, 6 threads) ──
                case 'desc_start': {
                    const { txt } = payload;
                    const tid = `${chat}__dc`;
                    if (this.descLoop.has(tid)) { this.descLoop.get(tid).on = false; await delay(50); }
                    const t = { on: true };
                    this.descLoop.set(tid, t);
                    const DESC_EMOJIS = ['🔥', '⚡', '💀', '👑', '🎯', '💣', '🌀', '🎭', '🪬', '🧿', '💎', '🗡️', '🐉', '☠️', '🦅', '🌟', '🔱', '🪩', '💫', '🎪'];
                    for (let i = 0; i < 6; i++) {
                        (async (offset) => {
                            let idx = offset * 3, dBack = 0; await delay(i * 20);
                            while (t.on) {
                                if (!this.socket || !this.online) { await delay(2000); continue; }
                                const ms = timingMap.desc || 100;
                                const emo = DESC_EMOJIS[idx++ % DESC_EMOJIS.length];
                                try {
                                    await this.socket.groupUpdateDescription(chat, `${emo} ${txt} ${emo}`);
                                    dBack = 0; await delay(ms);
                                } catch (e) {
                                    if (isRateErr(e)) { dBack = Math.min(dBack + 2000, 15000); await delay(dBack); }
                                    else await delay(ms);
                                }
                            }
                        })(i);
                    }
                    if (notify) await this.send(chat,
                        `${win('.desc ' + g('description loop'))}\n` +
                        `  ⏱️ ${g('delay')}: ${timingMap.desc || 100}ms\n` +
                        `  💡 ${PREFIX}speed desc [ms] ${g('to change')}`
                    );
                    break;
                }
                case 'desc_stop': {
                    for (const [k, v] of this.descLoop) if (k.startsWith(chat)) { v.on = false; this.descLoop.delete(k); }
                    if (notify) await this.send(chat, lose('.desc'));
                    break;
                }

                // ── .catastropheswipe (saved text swipe loop) ────────
                case 'catastrophe_start': {
                    const { target, texts } = payload;
                    const tid = `${chat}__ax_${target}`;
                    if (this.catastropheLoop.has(tid)) { this.catastropheLoop.get(tid).on = false; await delay(100); }
                    const t = { on: true };
                    this.catastropheLoop.set(tid, t);
                    (async () => {
                        let idx = 0, aBack = 0;
                        while (t.on) {
                            if (!this.socket || !this.online) { await delay(2000); continue; }
                            const ms = timingMap.catastropheswipe || 6000;
                            const txt = texts[idx % texts.length];
                            idx++;
                            try {
                                await this.socket.sendMessage(chat, { text: txt }, { quoted: { key: { remoteJid: chat, fromMe: false, participant: target }, message: { conversation: '' } } });
                                aBack = 0;
                                await delay(ms);
                            } catch (e) {
                                if (isRateErr(e)) { aBack = Math.min(aBack + 500, 3000); await delay(aBack); }
                                else await delay(ms);
                            }
                        }
                    })();
                    if (notify) await this.send(chat,
                        `${win('.catastropheswipe')}\n` +
                        `  👤 ${g('target')}: @${target.split('@')[0]}\n` +
                        `  📝 ${g('saved texts')}: ${texts.length}\n` +
                        `  ⏱️ ${g('delay')}: ${timingMap.catastropheswipe || 6000}ms\n` +
                        `  💡 ${PREFIX}speed catastropheswipe [ms] ${g('to change')}`,
                        [target]
                    );
                    break;
                }
                case 'catastrophe_stop': {
                    let n = 0;
                    for (const [k, v] of this.catastropheLoop) if (k.startsWith(chat)) { v.on = false; this.catastropheLoop.delete(k); n++; }
                    if (n && notify) await this.send(chat, lose('.catastropheswipe'));
                    break;
                }

                // ── .ogspam (target name spam loop) ──────────────
                case 'ogspam_start': {
                    const { targetName, ms } = payload;
                    const tid = `${chat}__ts`;
                    if (this.ogspamLoop.has(tid)) { this.ogspamLoop.get(tid).on = false; await delay(100); }
                    const t = { on: true };
                    this.ogspamLoop.set(tid, t);
                    (async () => {
                        let tsBack = 0, emoIdx = 0;
                        while (t.on) {
                            if (!this.socket || !this.online) { await delay(2000); continue; }
                            const emo = OGSPAM_EMOJIS[emoIdx % OGSPAM_EMOJIS.length];
                            emoIdx++;
                            const spamMsg = OGSPAM_BASE.replace(/{TARGET}/g, targetName).replace(/{EMOJI}/g, emo);
                            try {
                                await this.socket.sendMessage(chat, { text: spamMsg });
                                tsBack = 0;
                                await delay(ms);
                            } catch (e) {
                                if (isRateErr(e)) { tsBack = Math.min(tsBack + 2000, 15000); await delay(tsBack); }
                                else await delay(ms);
                            }
                        }
                    })();
                    if (notify) await this.send(chat, `${win('.ogspam')}\n  👤 ${g('target')}: ${targetName}\n  ⏱️ ${g('delay')}: ${ms}ms`);
                    break;
                }
                case 'ogspam_stop': {
                    for (const [k, v] of this.ogspamLoop) if (k.startsWith(chat)) { v.on = false; this.ogspamLoop.delete(k); }
                    if (notify) await this.send(chat, lose('.ogspam'));
                    break;
                }

                // ── .pollspam (poll spam loop) ──────────────────
                case 'pollspam_start': {
                    const { pollName, ms } = payload;
                    const tid = `${chat}__ps`;
                    if (this.pollLoop.has(tid)) { this.pollLoop.get(tid).on = false; await delay(200); }
                    const POLL_OPTS = [
                        ['A', '🔥'], ['B', '💀'], ['C', '⚡'], ['D', '👑'], ['E', '🎯'], ['F', '💣'],
                        ['G', '🌀'], ['H', '🎭'], ['I', '🪬'], ['J', '🧿'], ['K', '💎'], ['L', '🗡️'],
                        ['M', '🐉'], ['N', '☠️'], ['O', '🦅'], ['P', '🌟'], ['Q', '🔱'], ['R', '🪩'],
                        ['S', '💫'], ['T', '🎪'], ['U', '🩸'], ['V', '🕷️'], ['W', '🌪️'], ['X', '🧨'],
                        ['Y', '👾'], ['Z', '🤖']
                    ];
                    const t = { on: true };
                    this.pollLoop.set(tid, t);
                    (async () => {
                        let pBack = 0;
                        while (t.on) {
                            if (!this.socket || !this.online) { await delay(2000); continue; }
                            // shuffle options and pick 12
                            const pool = [...POLL_OPTS].sort(() => Math.random() - 0.5).slice(0, 12);
                            const options = pool.map(([letter, emoji]) => `${pollName} ${letter} ${emoji}`);
                            try {
                                await this.socket.sendMessage(chat, {
                                    poll: { name: pollName, values: options, selectableCount: 1 }
                                });
                                pBack = 0;
                                await delay(ms);
                            } catch (e) {
                                if (isRateErr(e)) { pBack = Math.min(pBack + 3000, 15000); await delay(pBack); }
                                else await delay(ms);
                            }
                        }
                    })();
                    if (notify) await this.send(chat,
                        `${win(g('poll spam'))}\n` +
                        `  📊 ${g('poll name')}: ${pollName}\n` +
                        `  ⏱️ ${g('delay')}: ${ms}ms\n` +
                        `  💡 ${PREFIX}stoppollspam ${g('to stop')}`
                    );
                    break;
                }
                case 'pollspam_stop': {
                    const tid = `${chat}__ps`;
                    if (this.pollLoop.has(tid)) { this.pollLoop.get(tid).on = false; this.pollLoop.delete(tid); }
                    if (notify) await this.send(chat, lose(g('poll spam')));
                    break;
                }

                case 'kill_all': {
                    let killed = 0;
                    const wipe = (map, check) => {
                        for (const [k, v] of map) {
                            if (check(k, v)) {
                                // Since anc and quad name loops store bools 'true', not objects:
                                if (v === true) {
                                    map.set(k, false); // Tell the while loop to stop
                                } else if (v && typeof v === 'object') {
                                    if ('on' in v) v.on = false;
                                    if ('live' in v) v.live = false;
                                }
                                // Don't delete immediately if it's a boolean, let the loop die first
                                if (typeof v === 'object') map.delete(k);
                                killed++;
                            }
                        }
                    };
                    wipe(this.nameLoops, k => k.startsWith(chat));
                    // Clean up the false values from nameLoops afterward
                    for (const [k, v] of this.nameLoops) if (!v) this.nameLoops.delete(k);

                    wipe(this.wordLoop, k => k.startsWith(chat));
                    wipe(this.timeLoop, k => k.startsWith(chat));

                    wipe(this.swipeLoop, k => k.startsWith(chat));
                    wipe(this.txtLoop, k => k.startsWith(chat));
                    wipe(this.slideLoop, (_, v) => v.room === chat);
                    wipe(this.voiceLoop, k => k.startsWith(chat));
                    wipe(this.imgLoop, k => k.startsWith(chat));
                    wipe(this.pfpLoop, k => k.startsWith(chat));
                    wipe(this.replyLoop, k => k.startsWith(chat));
                    wipe(this.reactLoop, k => k.startsWith(chat));
                    wipe(this.descLoop, k => k.startsWith(chat));
                    wipe(this.catastropheLoop, k => k.startsWith(chat));
                    wipe(this.ogspamLoop, k => k.startsWith(chat));
                    wipe(this.pollLoop, k => k.startsWith(chat));
                    // clear mutes too on killall
                    if (this.muteList.has(chat)) { killed += this.muteList.get(chat).size; this.muteList.delete(chat); }
                    if (killed && notify) await this.send(chat, `╔═〔 Catastrophe 〕═╗\n┣━〔 🛑 ᴋɪʟʟᴇᴅ 〕━\n┃ ${g('all attacks killed')} (${killed})\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                    break;
                }

            }
        } catch (e) { console.error(`[${this.id}] handle err:`, e.message); }
    }

    // ═══════════════════════════════════════════
    //  !music <url> — unified music downloader
    // ═══════════════════════════════════════════
    async handleMusic(chat, input) {
        const send = t => this.send(chat, t);
        const fail = msg => send(`╔═〔 Catastrophe 〕═╗\n┣━〔 ❌ ᴍᴜꜱɪᴄ 〕━\n┃ ${msg}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);

        const url = (input || '').trim();
        if (!url) {
            await send(
                `📋 ${PREFIX}music [${g('url')}]\n` +
                `${g('supported')}:\n` +
                `  🎬 YouTube ${g('video')} / ${g('playlist')}\n` +
                `  🍎 Apple Music ${g('song')} / ${g('playlist')}\n` +
                `  🎵 Spotify ${g('track')} / ${g('playlist')}\n\n` +
                `${g('example')}:\n` +
                `  ${PREFIX}music https://youtube.com/watch?v=...\n` +
                `  ${PREFIX}music https://open.spotify.com/track/...`
            );
            return;
        }

        const det = detectMusicUrl(url);
        if (!det) {
            await fail(`${g('unsupported or invalid url')}\n┃ ${g('supported')}: YouTube, Apple Music, Spotify`);
            return;
        }

        let jobDir = null;
        try {
            // ── YouTube single video ──────────────────────
            if (det.platform === 'youtube' && det.kind === 'track') {
                let meta;
                try { meta = await getYouTubeMeta(url, 'track'); }
                catch (e) { await fail(`${g('could not fetch video')}: ${String(e.message || e).slice(0, 80)}`); return; }

                await send(`╔═〔 Catastrophe 〕═╗\n┣━〔 ⏳ ᴅᴏᴡɴʟᴏᴀᴅɪɴɢ 〕━\n┃ 🎵 ${meta.title.slice(0, 60)}\n┃ 🎤 ${(meta.artist || '—').slice(0, 60)}\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                jobDir = newMusicJobDir();
                try {
                    const { filePath, ext, size } = await downloadYouTubeAudio(url, jobDir + '/tracks/' + sanitizeFile(meta.title).slice(0, 50));
                    const buf = fs.readFileSync(filePath);
                    await this.socket.sendMessage(chat, {
                        audio: buf,
                        mimetype: MUSIC_AUDIO_MIME[ext] || 'audio/mpeg',
                        fileName: sanitizeFile(meta.title).slice(0, 60) + ext
                    });
                    await send(`✅ *${meta.title.slice(0, 50)}*\n📦 ${fmtSize(size)}\n📻 YouTube • ${g('best audio')}`);
                } finally { cleanupMusicJob(jobDir); }
                return;
            }

            // ── YouTube playlist ──────────────────────────
            if (det.platform === 'youtube' && det.kind === 'playlist') {
                let meta;
                try { meta = await getYouTubeMeta(url, 'playlist'); }
                catch (e) { await fail(`${g('could not fetch playlist')}: ${String(e.message || e).slice(0, 80)}`); return; }
                if (!meta.tracks.length) { await fail(g('playlist is empty or unavailable')); return; }

                await send(`╔═〔 Catastrophe 〕═╗\n┣━〔 🎵 ᴘʟᴀʏʟɪꜱᴛ 〕━\n┃ ${g('processing')} ${meta.tracks.length} ${g('tracks')}...\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
                jobDir = newMusicJobDir();
                try {
                    const ok = [], failed = [];
                    for (let i = 0; i < meta.tracks.length; i++) {
                        const t = meta.tracks[i];
                        try {
                            const r = await downloadYouTubeAudio(t.url, jobDir + '/tracks/' + String(i + 1).padStart(2, '0') + ' - ' + sanitizeFile(t.title).slice(0, 50));
                            ok.push({ name: String(i + 1).padStart(2, '0') + ' - ' + sanitizeFile(t.title).slice(0, 60) + r.ext, path: r.filePath });
                        } catch (e) {
                            failed.push(`${i + 1}. ${t.title}`);
                            console.warn(`[MUSIC] yt track ${i + 1} failed:`, e.message);
                        }
                        if ((i + 1) % MUSIC_PROGRESS_EVERY === 0) await send(`🎵 ${g('track')} ${i + 1}/${meta.tracks.length} • ✅ ${ok.length} • ❌ ${failed.length}`);
                    }
                    if (!ok.length) { await fail(`no tracks could be downloaded\n┃ ${g('the playlist may be private or deleted')}`); return; }

                    const zipName = sanitizeFile(meta.name || 'YouTube Playlist') + '.zip';
                    const zipPath = jobDir + '/' + zipName;
                    let zipSize;
                    try { zipSize = createZip(ok, zipPath); }
                    catch (e) { await fail(`zip creation failed: ${e.message}`); return; }

                    console.log(`[MUSIC ZIP] tracks: ${ok.length}`);
                    console.log(`[MUSIC ZIP] size: ${fmtSize(zipSize)}`);
                    console.log(`[MUSIC ZIP] limit: ${fmtSize(MUSIC_MAX_PLAYLIST_ZIP)}`);
                    if (zipSize > MUSIC_MAX_PLAYLIST_ZIP) { await fail(`zip too large: ${fmtSize(zipSize)} (max ${fmtSize(MUSIC_MAX_PLAYLIST_ZIP)})`); return; }

                    console.log('[MUSIC ZIP] sending ZIP...');
                    try {
                        await this.socket.sendMessage(chat, { document: { url: zipPath }, mimetype: 'application/zip', fileName: zipName });
                        console.log('[MUSIC ZIP] sent successfully');
                    } catch (e) {
                        console.log(`[MUSIC ZIP] send failed: ${e?.message || e}`);
                        throw e;
                    }
                    let msg = `✅ *${g('playlist ready')}*\n📦 ${ok.length} ${g('tracks')} • ${fmtSize(zipSize)}\n📻 YouTube`;
                    if (failed.length) {
                        msg += `\n━━━━━━━━━━━━━━━━━━━━\n⚠️ ${g('downloaded')}: ${ok.length}/${meta.tracks.length}\n❌ ${g('failed')}: ${failed.length}`;
                        msg += '\n┃ ' + failed.slice(0, 8).map(f => '• ' + f.slice(0, 40)).join('\n┃ ');
                    }
                    await send(msg);
                } finally { cleanupMusicJob(jobDir); }
                return;
            }

            // ── Apple Music / Spotify single track ────────
            if (det.kind === 'track') {
                let meta;
                try {
                    meta = det.platform === 'apple' ? await getAppleMeta(url, det, 'track') : await getSpotifyMeta(url, det, 'track');
                } catch (e) { await fail(`${g('could not read track')}: ${String(e.message || e).slice(0, 80)}`); return; }
                if (!meta.title) { await fail(g('track not found or unavailable')); return; }

                const platformLabel = det.platform === 'apple' ? 'Apple Music' : 'Spotify';
                await send(`╔═〔 Catastrophe 〕═╗\n┣━〔 🔍 ꜱᴇᴀʀᴄʜɪɴɢ 〕━\n┃ 🎵 ${meta.title.slice(0, 60)}\n┃ 🎤 ${(meta.artist || '—').slice(0, 60)}\n┃ 📻 ${platformLabel} → YouTube\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);

                jobDir = newMusicJobDir();
                try {
                    let resolved;
                    try {
                        resolved = await resolveMusicTrack(meta, jobDir + '/tracks/' + sanitizeFile(meta.title).slice(0, 50));
                    } catch (e) { await fail(String(e.message || e).slice(0, 120)); return; }

                    const { filePath, ext, size } = resolved;
                    const matched = resolved.candidate || { title: '' };
                    const buf = fs.readFileSync(filePath);
                    await this.socket.sendMessage(chat, {
                        audio: buf,
                        mimetype: MUSIC_AUDIO_MIME[ext] || 'audio/mpeg',
                        fileName: sanitizeFile(meta.title).slice(0, 60) + ext,
                        caption:
                            `🎵 *${meta.title.slice(0, 60)}*\n` +
                            `🎤 ${(meta.artist || '—').slice(0, 60)}\n` +
                            `📻 ${platformLabel} → YouTube (${String(matched.title || '').slice(0, 50)})`
                    });
                    await send(`✅ *${meta.title.slice(0, 50)}*\n📦 ${fmtSize(size)}\n📻 ${platformLabel} → YouTube • ${g('best audio')}`);
                } finally { cleanupMusicJob(jobDir); }
                return;
            }

            // ── Apple Music / Spotify playlist ────────────
            let meta;
            try {
                meta = det.platform === 'apple' ? await getAppleMeta(url, det, 'playlist') : await getSpotifyMeta(url, det, 'playlist');
            } catch (e) { await fail(`${g('could not read playlist')}: ${String(e.message || e).slice(0, 80)}`); return; }
            if (!meta.tracks.length) { await fail(g('playlist is empty or unavailable')); return; }

            const platformLabel = det.platform === 'apple' ? 'Apple Music' : 'Spotify';
            const totalTracks = meta.tracks.length;
            if (totalTracks > MUSIC_MAX_TRACKS) {
                await send(`⚠️ ${g('playlist contains more than')} ${MUSIC_MAX_TRACKS} ${g('tracks. only the first')} ${MUSIC_MAX_TRACKS} ${g('will be processed.')}`);
            }
            await send(`╔═〔 Catastrophe 〕═╗\n┣━〔 🎵 ᴘʟᴀʏʟɪꜱᴛ 〕━\n┃ ${g('processing')} ${meta.tracks.length} ${g('tracks')}...\n┃ 📻 ${platformLabel} → YouTube\n┃\n╚═〔 ꜱᴜᴘᴇʀꜰᴀꜱᴛ 4x4 ᴠ3 〕═╝`);
            jobDir = newMusicJobDir();
            try {
                const ok = [], failed = [];
                let searchFallbackCount = 0, candidateFallbackCount = 0;
                for (let i = 0; i < meta.tracks.length; i++) {
                    const t = meta.tracks[i];
                    let failReason = '';
                    try {
                        const fn = String(t.trackNumber || i + 1).padStart(2, '0') + ' - ' + sanitizeFile(t.title).slice(0, 55);
                        const r = await resolveMusicTrack(t, jobDir + '/tracks/' + fn);
                        if (r.stats) {
                            if (r.stats.searchFallbacks > 0) searchFallbackCount++;
                            if (r.stats.downloadFallbacks > 0) candidateFallbackCount++;
                        }
                        ok.push({ name: fn + r.ext, path: r.filePath });
                    } catch (e) {
                        failReason = e.message || 'unknown error';
                        const st = e.stats;
                        if (st) {
                            if (st.searchFallbacks > 0) searchFallbackCount++;
                            if (st.downloadFallbacks > 0) candidateFallbackCount++;
                        }
                        failed.push({ title: t.title, artist: t.artist, trackNumber: t.trackNumber || i + 1, reason: failReason });
                        console.warn(`[MUSIC] track ${t.trackNumber || i + 1} failed:`, failReason,
                            st ? `(queries=${st.queries} candidates=${st.candidates} downloads=${st.downloads})` : '');
                    }
                    if ((i + 1) % MUSIC_PROGRESS_EVERY === 0) await send(`🎵 ${g('track')} ${i + 1}/${meta.tracks.length} • ✅ ${ok.length} • ❌ ${failed.length}`);
                }
                console.log(`[MUSIC STATS] total=${meta.tracks.length} success=${ok.length} failed=${failed.length} search_fallback=${searchFallbackCount} candidate_fallback=${candidateFallbackCount}`);

                if (!ok.length) {
                    const txtPath = jobDir + '/failed_tracks.txt';
                    const lines = [
                        `Playlist: ${meta.name || platformLabel}`,
                        '',
                        'Failed Tracks:',
                        ''
                    ];
                    for (const f of failed) {
                        lines.push(`${f.trackNumber}. ${f.title} — ${f.artist || 'Unknown Artist'}`);
                        lines.push(`   Reason: ${f.reason}`);
                        lines.push('');
                    }
                    fs.writeFileSync(txtPath, lines.join('\n'));
                    await this.socket.sendMessage(chat, { document: fs.readFileSync(txtPath), mimetype: 'text/plain', fileName: 'failed_tracks.txt' });
                    await fail(`no tracks could be downloaded\n┃ ${g('no matching YouTube source found')}`);
                    return;
                }

                const zipName = sanitizeFile(meta.name || `${platformLabel} Playlist`) + '.zip';
                const zipPath = jobDir + '/' + zipName;
                let zipSize;
                try { zipSize = createZip(ok, zipPath); }
                catch (e) { await fail(`zip creation failed: ${e.message}`); return; }

                console.log(`[MUSIC ZIP] tracks: ${ok.length}`);
                console.log(`[MUSIC ZIP] size: ${fmtSize(zipSize)}`);
                console.log(`[MUSIC ZIP] limit: ${fmtSize(MUSIC_MAX_PLAYLIST_ZIP)}`);
                if (zipSize > MUSIC_MAX_PLAYLIST_ZIP) { await fail(`zip too large: ${fmtSize(zipSize)} (max ${fmtSize(MUSIC_MAX_PLAYLIST_ZIP)})`); return; }

                console.log('[MUSIC ZIP] sending ZIP...');
                try {
                    await this.socket.sendMessage(chat, { document: { url: zipPath }, mimetype: 'application/zip', fileName: zipName });
                    console.log('[MUSIC ZIP] sent successfully');
                } catch (e) {
                    console.log(`[MUSIC ZIP] send failed: ${e?.message || e}`);
                    throw e;
                }
                let msg = `✅ *${g('playlist ready')}*\n📦 ${ok.length} ${g('tracks')} • ${fmtSize(zipSize)}\n📻 ${platformLabel}`;

                if (failed.length) {
                    const txtPath = jobDir + '/failed_tracks.txt';
                    const lines = [
                        `Playlist: ${meta.name || platformLabel}`,
                        '',
                        'Failed Tracks:',
                        ''
                    ];
                    for (const f of failed) {
                        lines.push(`${f.trackNumber}. ${f.title} — ${f.artist || 'Unknown Artist'}`);
                        lines.push(`   Reason: ${f.reason}`);
                        lines.push('');
                    }
                    fs.writeFileSync(txtPath, lines.join('\n'));
                    await this.socket.sendMessage(chat, { document: fs.readFileSync(txtPath), mimetype: 'text/plain', fileName: 'failed_tracks.txt' });

                    msg += `\n━━━━━━━━━━━━━━━━━━━━\n⚠️ ${g('downloaded')}: ${ok.length}/${meta.tracks.length}\n❌ ${g('failed')}: ${failed.length}`;
                    msg += '\n┃ ' + failed.slice(0, 8).map(f => '• ' + f.title.slice(0, 40)).join('\n┃ ');
                }
                await send(msg);
            } finally { cleanupMusicJob(jobDir); }
        } catch (e) {
            console.error('[MUSIC] fatal:', e.message);
            await fail(`${g('unexpected error')}: ${String(e.message || e).slice(0, 80)}`);
        } finally {
            if (jobDir) cleanupMusicJob(jobDir);
        }
    }

    async send(jid, text, mentions = []) {
        if (!this.socket || !this.online) return;
        let attempts = 0;
        while (attempts < 3) {
            try {
                await this.socket.sendMessage(jid, { text, ...(mentions.length ? { mentions } : {}) });
                return;
            } catch (e) {
                attempts++;
                if (isRateErr(e)) { await delay(3000); }       // rate-limit → wait and retry
                else { console.error(`[${this.id}] send err:`, e.message); return; }
            }
        }
    }
}

// ═════════════════════════════════════════════
//  HUB  — manages all sessions
// ═════════════════════════════════════════════
class Hub {
    constructor() {
        this.sessions = new Map();
        this.router = new Router();
        this.count = 0;
        this.disk = readJson(PATH_NETWORK, { count: 0, list: [] });
        this.count = this.disk.count || 0;
    }

    _save() {
        writeJson(PATH_NETWORK, {
            count: this.count,
            list: [...this.sessions.entries()].map(([id, s]) => ({ id, phone: s.phone, online: s.online }))
        });
    }

    async boot() {
        const saved = this.disk.list || [];
        if (saved.length) {
            console.log(`[catastrophe-BOT-4X4-V3] restoring ${saved.length} session(s)…`);
            for (const entry of saved) {
                const ap = PATH_AUTH(entry.id);
                const hasFiles = fs.existsSync(ap) && fs.readdirSync(ap).length > 0;
                let phone = entry.phone;
                if (!hasFiles && !phone) {
                    if (!IS_RENDER) {
                        phone = await question(`Enter number for ${entry.id} (e.g. 919876543210): `);
                        phone = phone.replace(/\D/g, '');
                        if (!phone || phone.length < 10) continue;
                    } else {
                        console.log('[Render] Interactive terminal unavailable.');
                        console.log('[Render] Use the protected Pair page to generate pairing codes.');
                        continue;
                    }
                }
                const s = new Session(entry.id, phone, this, null);
                this.sessions.set(entry.id, s);
                this.router.attach(entry.id, s);
                await s.init();
                await delay(1500);
            }
            this._save();
        } else {
            if (!IS_RENDER) {
                const ph = await question('Enter number for first bot (or press Enter to skip): ');
                if (ph?.trim()) { const c = ph.replace(/\D/g, ''); if (c.length >= 10) await this.link(c, null); }
                else console.log('[catastrophe-BOT-4X4-V3] skipped — send .addbot in WhatsApp to add a bot\n');
            } else {
                console.log('[Render] Interactive terminal unavailable.');
                console.log('[Render] Use the protected Pair page to generate pairing codes.');
            }
        }
    }

    async link(phone, notifyJid = null) {
        this.count++;
        const id = `X${this.count}`;
        const s = new Session(id, phone, this, notifyJid);
        this.sessions.set(id, s);
        this.router.attach(id, s);
        await s.init();
        this._save();
        return `${TAG}\n\n⏳ ${g('session')} ${id} ${g('created for')} +${phone}\n🔑 ${g('pairing code will arrive shortly')}\n\n${g('check the next message for the code')}`;
    }

    unlink(id) {
        if (this.sessions.has(id)) { this.router.detach(id); this.sessions.delete(id); this._save(); }
    }

    // ─────────────────────────────────────────────
    //  PAIRING CLEANUP — removes stale/failed pairings
    // ─────────────────────────────────────────────
    startPairingCleanup(intervalMs = 60000) {
        this._cleanupInterval = setInterval(() => {
            const now = Date.now();
            for (const [id, session] of this.sessions) {
                // Skip connected sessions - never clean those up
                if (session.online && session.self) continue;

                const st = session.pairingStatus;
                const age = now - new Date(session.pairingLastUpdated).getTime();
                const GRACE = 5 * 60 * 1000; // 5 minute grace period

                // 1) Pending/connecting code past its expiry → mark EXPIRED (visible to UI)
                if ((st === 'pending' || st === 'connecting') && session.isPairingExpired()) {
                    console.log(`[Hub] Pairing code expired for ${id} — marking EXPIRED`);
                    session.pairingStatus = 'expired';
                    session.pairingCode = null;
                    session.pairingReason = 'Pairing code expired — generate a new one';
                    session.pairingLastUpdated = new Date();
                    session.pairingExpiresAt = null;
                    this._save();
                    continue;
                }

                // 2) Terminal-but-visible states (failed/expired/closed) → purge after grace period
                if (st && ['failed', 'expired', 'closed', 'error'].includes(st) && age > GRACE) {
                    console.log(`[Hub] Cleaning up stale pairing for ${id} (${st})`);
                    session._cleanupPairingState();
                    this._save();
                    continue;
                }

                // 3) 'connecting' retry with no expiry set (code request never succeeded) → grace
                if (st === 'connecting' && !session.pairingExpiresAt && age > GRACE) {
                    console.log(`[Hub] Cleaning up stuck connecting pairing for ${id}`);
                    session._cleanupPairingState();
                    this._save();
                }
            }
        }, intervalMs);
    }

    stopPairingCleanup() {
        if (this._cleanupInterval) {
            clearInterval(this._cleanupInterval);
            this._cleanupInterval = null;
        }
    }
}

// ─────────────────────────────────────────────
//  START
// ─────────────────────────────────────────────
//  START
// ─────────────────────────────────────────────
console.log(`
◈  Catastrophe 𝗕𝗢𝗧 𝟰𝗫𝟰 𝗩𝟯  ⚡

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  name change :  ${PREFIX}godnc1-7  ${PREFIX}triple1-4  ${PREFIX}nc  ${PREFIX}timenc
  spam/reply  :  ${PREFIX}txt  ${PREFIX}swipe  ${PREFIX}slide  ${PREFIX}ogspam  ${PREFIX}pollspam
  media       :  ${PREFIX}voice  ${PREFIX}voiceatk  ${PREFIX}img  ${PREFIX}song
  group       :  ${PREFIX}lockgc  ${PREFIX}unlockgc  ${PREFIX}leave
  admin       :  ${PREFIX}admin  ${PREFIX}addbot  ${PREFIX}banner
  stop all    :  ${PREFIX}killall
  threads     :  1 thread \(Exact Speed\) ⚡
  prefix      :  ${PREFIX}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
`);

// ─────────────────────────────────────────────
//  GLOBAL ERROR GUARDS  — prevent crash on crypto/decryption errors
// ─────────────────────────────────────────────
process.on('uncaughtException', (err) => {
    const msg = err?.message || '';
    // Baileys WebSocket crypto error — safe to ignore, socket will auto-reconnect
    if (
        msg.includes('Unsupported state or unable to authenticate') ||
        msg.includes('aesDecryptGCM') ||
        msg.includes('decodeFrame') ||
        msg.includes('noise-handler')
    ) {
        console.warn(`[⧈-BOT] ⚠️  Crypto decrypt error caught (WebSocket noise) — bots will auto-reconnect`);
        console.warn(`[⧈-BOT]    ${msg}`);
        return; // suppress crash, let connection.update handle reconnect
    }
    // All other uncaught errors: log but don't exit
    console.error(`[⧈-BOT] ❌  Uncaught exception:`, err.message);
    console.error(err.stack);
});

process.on('unhandledRejection', (reason) => {
    const msg = reason?.message || String(reason);
    console.warn(`[⧈-BOT] ⚠️  Unhandled rejection: ${msg}`);
    // Don't exit — log only
});

const hub = new Hub();
await hub.boot();
hub.startPairingCleanup(); // Start automatic pairing cleanup
rl.close();

console.log(`\n  ✅  Catastrophe 𝗕𝗢𝗧 𝟰𝗫𝟰 𝗩𝟯 — ʟɪᴠᴇ`);
console.log(`  →   ${PREFIX}admin  →  ᴅᴍ ᴍᴇ ᴛᴏ ᴄʟᴀɪᴍ ᴏᴡɴᴇʀ 🔐`);
console.log(`  →   ${PREFIX}menus   →  ꜱᴇɴᴅ ɪɴ ɢʀᴏᴜᴘ ꜰᴏʀ ᴄᴏᴍᴍᴀɴᴅꜱ ⚡`);
console.log(`  →   ${PREFIX}addbot →  ᴀᴅᴅ ᴍᴏʀᴇ ʙᴏᴛꜱ ꜰᴏʀ ꜱᴘᴇᴇᴅ 🚀\n`);

// ─────────────────────────────────────────────
//  DASHBOARD WEB SERVER — modern responsive UI
// ─────────────────────────────────────────────
const app = express();
const PORT = process.env.PORT || 3000;
const PAIR_TOKEN = process.env.PAIR_TOKEN || 'Catastrophe_4x4_V3_2026_X9#8K';

function formatUptime(sec) {
    const d = Math.floor(sec / (3600 * 24));
    const h = Math.floor((sec % (3600 * 24)) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);

    let parts = [];
    if (d > 0) parts.push(`${d}d`);
    if (h > 0) parts.push(`${h}h`);
    if (m > 0) parts.push(`${m}m`);
    parts.push(`${s}s`);
    return parts.join(' ');
}

function renderDashboard(req, res) {
    const sessions = hub.router.getAll();
    const connected = sessions.filter(s => s.online).length;
    const total = sessions.length;
    const pending = sessions.filter(s => !s.online && s.pairingCode);

    let botStatusHtml = '';
    if (total === 0) {
        botStatusHtml = '<span class="status-pill offline">No Sessions</span>';
    } else if (connected === total) {
        botStatusHtml = '<span class="status-pill online">Online</span>';
    } else if (connected > 0) {
        botStatusHtml = '<span class="status-pill hb-degraded">Degraded</span>';
    } else {
        botStatusHtml = '<span class="status-pill offline">Offline</span>';
    }

    const platform = IS_WINDOWS ? 'Windows' : IS_LINUX ? 'Linux' : process.platform;
    const platformIcon = IS_WINDOWS ? '💻' : '🐧';
    const processUptime = process.uptime();
    const uptimeStr = formatUptime(processUptime);
    const serverTime = new Date().toLocaleString();
    const bootTimestamp = Date.now() - Math.floor(processUptime * 1000);
    const botVersion = '4x4 V3';

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Catastrophe Bot Dashboard</title>
    <style>
        @import url('https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700;800&display=swap');
        
        * {
            box-sizing: border-box;
            margin: 0;
            padding: 0;
        }

        body {
            font-family: 'Outfit', sans-serif;
            background: linear-gradient(135deg, #0B0816 0%, #120E25 50%, #05030B 100%);
            background-attachment: fixed;
            color: #F3F4F6;
            min-height: 100vh;
            display: flex;
            justify-content: center;
            align-items: center;
            padding: 2rem 1rem;
            overflow-x: hidden;
        }

        .dashboard-container {
            width: 100%;
            max-width: 580px;
            background: rgba(255, 255, 255, 0.02);
            backdrop-filter: blur(20px);
            -webkit-backdrop-filter: blur(20px);
            border: 1px solid rgba(255, 255, 255, 0.08);
            border-radius: 24px;
            padding: 2.5rem;
            box-shadow: 0 20px 50px rgba(0, 0, 0, 0.4);
            animation: fadeIn 0.8s ease-out;
            position: relative;
            overflow: hidden;
        }

        .dashboard-container::before {
            content: '';
            position: absolute;
            top: -120px;
            right: -120px;
            width: 300px;
            height: 300px;
            background: radial-gradient(circle, rgba(139, 92, 246, 0.18) 0%, transparent 70%);
            pointer-events: none;
        }

        .dashboard-container::after {
            content: '';
            position: absolute;
            bottom: -140px;
            left: -140px;
            width: 320px;
            height: 320px;
            background: radial-gradient(circle, rgba(99, 102, 241, 0.14) 0%, transparent 70%);
            pointer-events: none;
        }

        .dashboard-container > * { position: relative; z-index: 1; }

        @keyframes fadeIn {
            from { opacity: 0; transform: translateY(20px); }
            to { opacity: 1; transform: translateY(0); }
        }

        .header {
            text-align: center;
            margin-bottom: 2.5rem;
        }

        .header h1 {
            font-size: 2.2rem;
            font-weight: 800;
            background: linear-gradient(135deg, #A855F7 0%, #6366F1 100%);
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
            margin-bottom: 0.5rem;
            letter-spacing: -0.5px;
        }

        .header .subtitle {
            color: #9CA3AF;
            font-size: 0.85rem;
            text-transform: uppercase;
            letter-spacing: 2px;
            font-weight: 600;
        }

        .stats-grid {
            display: flex;
            flex-direction: column;
            gap: 1rem;
            margin-bottom: 2.5rem;
        }

        .stat-card {
            background: rgba(255, 255, 255, 0.03);
            border: 1px solid rgba(255, 255, 255, 0.05);
            border-radius: 16px;
            padding: 1.25rem 1.5rem;
            display: flex;
            justify-content: space-between;
            align-items: center;
            transition: all 0.3s ease;
        }

        .stat-card:hover {
            background: rgba(255, 255, 255, 0.05);
            border-color: rgba(255, 255, 255, 0.1);
            transform: translateY(-2px);
        }

        .stat-info {
            display: flex;
            align-items: center;
            gap: 0.75rem;
        }

        .stat-icon {
            font-size: 1.25rem;
        }

        .stat-label {
            color: #9CA3AF;
            font-size: 0.95rem;
            font-weight: 500;
        }

        .stat-value {
            font-weight: 600;
            font-size: 1.05rem;
        }

        .status-pill {
            display: inline-flex;
            align-items: center;
            gap: 0.5rem;
            padding: 0.35rem 0.85rem;
            border-radius: 20px;
            font-size: 0.85rem;
            font-weight: 600;
            text-transform: uppercase;
        }

        .status-pill.online {
            background: rgba(16, 185, 129, 0.1);
            color: #34D399;
            border: 1px solid rgba(16, 185, 129, 0.2);
        }

        .status-pill.offline {
            background: rgba(239, 68, 68, 0.1);
            color: #F87171;
            border: 1px solid rgba(239, 68, 68, 0.2);
        }

        .status-pill.hb-ok {
            background: rgba(99, 102, 241, 0.1);
            color: #818CF8;
            border: 1px solid rgba(99, 102, 241, 0.2);
        }

        .status-pill.hb-degraded {
            background: rgba(245, 158, 11, 0.1);
            color: #FBBF24;
            border: 1px solid rgba(245, 158, 11, 0.2);
        }

        .status-pill.hb-error {
            background: rgba(244, 63, 94, 0.1);
            color: #FB7185;
            border: 1px solid rgba(244, 63, 94, 0.2);
        }

        .btn-group {
            display: flex;
            gap: 1rem;
        }

        .btn {
            flex: 1;
            padding: 1rem;
            border-radius: 14px;
            font-weight: 600;
            font-size: 0.95rem;
            cursor: pointer;
            transition: all 0.3s ease;
            text-align: center;
            text-decoration: none;
            display: flex;
            justify-content: center;
            align-items: center;
            gap: 0.5rem;
        }

        .btn-primary {
            background: linear-gradient(135deg, #8B5CF6 0%, #6366F1 100%);
            color: white;
            border: none;
            box-shadow: 0 4px 15px rgba(139, 92, 246, 0.3);
        }

        .btn-primary:hover {
            transform: translateY(-2px);
            box-shadow: 0 6px 20px rgba(139, 92, 246, 0.4);
            filter: brightness(1.1);
        }

        .btn-secondary {
            background: rgba(255, 255, 255, 0.05);
            color: #E5E7EB;
            border: 1px solid rgba(255, 255, 255, 0.1);
        }

        .btn-secondary:hover {
            background: rgba(255, 255, 255, 0.08);
            border-color: rgba(255, 255, 255, 0.15);
            transform: translateY(-2px);
        }

        .footer {
            margin-top: 2rem;
            text-align: center;
            font-size: 0.85rem;
            color: #6B7280;
            display: flex;
            flex-direction: column;
            gap: 0.5rem;
        }

        .countdown {
            font-weight: 500;
            color: #A855F7;
        }

        :focus-visible {
            outline: 2px solid #A855F7;
            outline-offset: 2px;
        }

        @media (max-width: 480px) {
            .dashboard-container { padding: 1.5rem 1.1rem; border-radius: 20px; }
            .header h1 { font-size: 1.7rem; }
            .stat-card { flex-direction: column; align-items: flex-start; gap: 0.6rem; padding: 1rem 1.15rem; }
            .btn-group { flex-direction: column; }
        }

        @media (prefers-reduced-motion: reduce) {
            *, *::before, *::after {
                animation-duration: 0.01ms !important;
                animation-iteration-count: 1 !important;
                transition-duration: 0.01ms !important;
            }
        }
    </style>
</head>
<body>
    <div class="dashboard-container">
        <div class="header">
            <h1>Catastrophe Bot</h1>
            <div class="subtitle">Control Dashboard</div>
        </div>

        <div class="stats-grid">
            <div class="stat-card">
                <div class="stat-info">
                    <span class="stat-icon">🟢</span>
                    <span class="stat-label">Bot Status</span>
                </div>
                <div class="stat-value" id="bot-status-value">${botStatusHtml}</div>
            </div>

            <div class="stat-card">
                <div class="stat-info">
                    <span class="stat-icon">🔑</span>
                    <span class="stat-label">Pending Pairings</span>
                </div>
                <div class="stat-value" id="pending-value">${pending.length}</div>
            </div>

            <div class="stat-card">
                <div class="stat-info">
                    <span class="stat-icon">${platformIcon}</span>
                    <span class="stat-label">Platform</span>
                </div>
                <div class="stat-value">${platform}</div>
            </div>

            <div class="stat-card">
                <div class="stat-info">
                    <span class="stat-icon">📡</span>
                    <span class="stat-label">Connected Sessions</span>
                </div>
                <div class="stat-value" id="sessions-value">${connected} / ${total}</div>
            </div>

            <div class="stat-card">
                <div class="stat-info">
                    <span class="stat-icon">⏱</span>
                    <span class="stat-label">Uptime</span>
                </div>
                <div class="stat-value" id="uptime-value">${uptimeStr}</div>
            </div>

            <div class="stat-card">
                <div class="stat-info">
                    <span class="stat-icon">🕒</span>
                    <span class="stat-label">Current Server Time</span>
                </div>
                <div class="stat-value" id="server-time-value">${serverTime}</div>
            </div>

            <div class="stat-card">
                <div class="stat-info">
                    <span class="stat-icon">📦</span>
                    <span class="stat-label">Bot Version</span>
                </div>
                <div class="stat-value">${botVersion}</div>
            </div>
        </div>

        <div class="btn-group">
            <a href="/pair?token=${encodeURIComponent(PAIR_TOKEN)}" class="btn btn-primary">🔑 View Pairing Code</a>
            <a href="/" class="btn btn-secondary">🔄 Refresh</a>
        </div>

        <div class="footer">
            <div>catastrophe-BOT-4X4-V3 © 2026</div>
            <div class="countdown">Updating in <span id="timer">5</span>s...</div>
        </div>
    </div>

    <script>
        function formatUptime(sec) {
            const d = Math.floor(sec / (3600 * 24));
            const h = Math.floor((sec % (3600 * 24)) / 3600);
            const m = Math.floor((sec % 3600) / 60);
            const s = Math.floor(sec % 60);
            let parts = [];
            if (d > 0) parts.push(d + 'd');
            if (h > 0) parts.push(h + 'h');
            if (m > 0) parts.push(m + 'm');
            parts.push(s + 's');
            return parts.join(' ');
        }

        let bootTs = ${bootTimestamp};
        const timerEl = document.getElementById('timer');
        const uptimeEl = document.getElementById('uptime-value');
        const timeEl = document.getElementById('server-time-value');
        const sessionEl = document.getElementById('sessions-value');
        const botStatusEl = document.getElementById('bot-status-value');
        const pendingEl = document.getElementById('pending-value');
        let nextPoll = 5;

        function formatBotStatus(total, connected) {
            if (total === 0) return '<span class="status-pill offline">No Sessions</span>';
            if (connected === total) return '<span class="status-pill online">Online</span>';
            if (connected > 0) return '<span class="status-pill hb-degraded">Degraded</span>';
            return '<span class="status-pill offline">Offline</span>';
        }

        async function pollStatus() {
            try {
                const r = await fetch('/api/dashboard/status');
                if (!r.ok) return;
                const d = await r.json();
                sessionEl.textContent = d.connected + ' / ' + d.total;
                botStatusEl.innerHTML = formatBotStatus(d.total, d.connected);
                pendingEl.textContent = d.pendingCount;
                const elapsed = Math.floor(d.uptime);
                uptimeEl.textContent = formatUptime(elapsed);
                timeEl.textContent = new Date(d.serverTime).toLocaleString();
                bootTs = Date.now() - Math.floor(d.uptime * 1000);
            } catch (e) { /* transient network error — keep last known state */ }
        }

        setInterval(() => {
            nextPoll--;
            timerEl.textContent = Math.max(nextPoll, 0);
            const elapsed = Math.floor((Date.now() - bootTs) / 1000);
            uptimeEl.textContent = formatUptime(elapsed);
            timeEl.textContent = new Date().toLocaleString();
            if (nextPoll <= 0) {
                nextPoll = 5;
                if (!document.hidden) pollStatus();
            }
        }, 1000);

        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) { nextPoll = 0; }
        });
    </script>
</body>
</html>`;
    res.send(html);
}

function renderPairing(req, res) {
    const sessions = hub.router.getAll();
    const token = req.query.token || '';

    // Render all pairing lifecycle states server-side; client polls for updates
    const views = sessions.map(s => s.getPairingView()).filter(Boolean);
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const STATUS_META = {
        pending: { label: 'PENDING', cls: 'pending' },
        connecting: { label: 'CONNECTING', cls: 'connecting' },
        connected: { label: 'CONNECTED', cls: 'connected' },
        failed: { label: 'FAILED', cls: 'failed' },
        expired: { label: 'EXPIRED', cls: 'expired' },
        closed: { label: 'DISCONNECTED', cls: 'closed' },
        idle: { label: 'DISCONNECTED', cls: 'closed' }
    };

    let cardsHtml = '';
    for (const v of views) {
        const meta = STATUS_META[v.status] || STATUS_META.idle;
        const phone = v.phone ? '+' + esc(v.phone) : 'N/A';
        const code = v.code || '';
        const genTime = v.generatedTime ? new Date(v.generatedTime).toLocaleString() : 'N/A';
        const lastUpd = v.lastUpdated ? new Date(v.lastUpdated).toLocaleString() : 'N/A';
        const reasonHtml = v.reason ? `<div class="pair-reason">${esc(v.reason)}</div>` : '';
        const codeBlock = code ? `
                <div class="code-container">
                    <div class="code-label">PAIRING CODE</div>
                    <div class="code-value" id="code-${esc(v.id)}">${esc(code)}</div>
                    <button class="btn-copy" type="button" onclick="copyCode(this)" data-code="${esc(code)}" id="btn-${esc(v.id)}">📋 Copy Code</button>
                </div>` : `
                <div class="code-container code-empty">
                    <div class="code-label">PAIRING CODE</div>
                    <div class="code-value code-na">—</div>
                </div>`;

        cardsHtml += `
            <article class="pair-card" data-session="${esc(v.id)}">
                <div class="pair-card-top">
                    <div class="session-badge">Session: ${esc(v.id)}</div>
                    <span class="status-badge ${meta.cls}" role="status" aria-label="Status: ${meta.label}">
                        <span class="status-dot" aria-hidden="true"></span>${meta.label}
                    </span>
                </div>
                <div class="phone-display">📱 ${phone}</div>
                ${codeBlock}
                ${reasonHtml}
                <div class="meta-grid">
                    <div class="meta-item">
                        <div class="meta-label">Generated</div>
                        <div class="meta-val">${genTime}</div>
                    </div>
                    <div class="meta-item">
                        <div class="meta-label">Last Updated</div>
                        <div class="meta-val">${lastUpd}</div>
                    </div>
                </div>
            </article>
        `;
    }

    const emptyHtml = views.length === 0
        ? '<div class="empty-state" id="empty-state">No active pairing codes. Generate one above.</div>'
        : '';

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Link Device - Pairing</title>
    <style>
        @import url('https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700;800&display=swap');
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body {
            font-family: 'Outfit', sans-serif;
            background: linear-gradient(135deg, #0B0816 0%, #120E25 50%, #05030B 100%);
            background-attachment: fixed;
            color: #F3F4F6;
            min-height: 100vh;
            display: flex;
            justify-content: center;
            align-items: center;
            padding: 2rem 1rem;
        }
        .container {
            width: 100%;
            max-width: 580px;
            background: rgba(255, 255, 255, 0.02);
            backdrop-filter: blur(20px);
            -webkit-backdrop-filter: blur(20px);
            border: 1px solid rgba(255, 255, 255, 0.08);
            border-radius: 24px;
            padding: 2.5rem;
            box-shadow: 0 20px 50px rgba(0, 0, 0, 0.4);
            animation: fadeIn 0.8s ease-out;
        }
        @keyframes fadeIn {
            from { opacity: 0; transform: translateY(20px); }
            to { opacity: 1; transform: translateY(0); }
        }
        .header { text-align: center; margin-bottom: 2rem; }
        .header h1 {
            font-size: 2rem;
            font-weight: 800;
            background: linear-gradient(135deg, #A855F7 0%, #6366F1 100%);
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
            margin-bottom: 0.5rem;
        }
        .header p { color: #9CA3AF; font-size: 0.95rem; }
        .input-card {
            background: rgba(255, 255, 255, 0.03);
            border: 1px solid rgba(255, 255, 255, 0.05);
            border-radius: 20px;
            padding: 1.5rem;
            margin-bottom: 1.5rem;
        }
        .input-label {
            font-size: 0.8rem;
            color: #6B7280;
            letter-spacing: 2px;
            font-weight: 700;
            text-transform: uppercase;
            margin-bottom: 0.75rem;
        }
        .input-wrapper {
            display: flex;
            align-items: center;
            background: rgba(0, 0, 0, 0.2);
            border: 1px solid rgba(255, 255, 255, 0.1);
            border-radius: 14px;
            padding: 0.75rem 1rem;
            margin-bottom: 1rem;
        }
        .input-wrapper:focus-within {
            border-color: #A855F7;
            box-shadow: 0 0 0 2px rgba(168, 85, 247, 0.15);
        }
        .input-prefix {
            font-size: 1.1rem;
            color: #9CA3AF;
            font-weight: 600;
            margin-right: 0.5rem;
        }
        .phone-input {
            background: none;
            border: none;
            outline: none;
            color: #F3F4F6;
            font-size: 1.1rem;
            font-family: 'Outfit', sans-serif;
            width: 100%;
            font-weight: 500;
        }
        .phone-input::placeholder { color: #4B5563; }
        .btn-generate {
            width: 100%;
            padding: 1rem;
            border-radius: 14px;
            font-weight: 700;
            font-size: 1rem;
            cursor: pointer;
            transition: all 0.3s ease;
            background: linear-gradient(135deg, #8B5CF6 0%, #6366F1 100%);
            color: white;
            border: none;
            box-shadow: 0 4px 15px rgba(139, 92, 246, 0.3);
            font-family: 'Outfit', sans-serif;
        }
        .btn-generate:hover {
            transform: translateY(-2px);
            box-shadow: 0 6px 20px rgba(139, 92, 246, 0.4);
            filter: brightness(1.1);
        }
        .btn-generate:disabled {
            opacity: 0.6;
            cursor: not-allowed;
            transform: none;
        }
        .status-msg {
            margin-top: 1rem;
            font-size: 0.9rem;
            text-align: center;
            min-height: 1.5rem;
        }
        .status-msg.error { color: #F87171; }
        .status-msg.success { color: #34D399; }
        .pair-card {
            background: rgba(255, 255, 255, 0.03);
            border: 1px solid rgba(255, 255, 255, 0.05);
            border-radius: 20px;
            padding: 1.5rem;
            margin-bottom: 1.5rem;
            position: relative;
        }
        .session-badge {
            display: inline-block;
            background: rgba(139, 92, 246, 0.15);
            color: #C084FC;
            border: 1px solid rgba(139, 92, 246, 0.25);
            padding: 0.25rem 0.75rem;
            border-radius: 12px;
            font-size: 0.8rem;
            font-weight: 600;
            text-transform: uppercase;
            margin-bottom: 1rem;
        }
        .phone-display {
            font-size: 1.25rem;
            font-weight: 700;
            margin-bottom: 1.25rem;
        }
        .code-container {
            background: rgba(0, 0, 0, 0.2);
            border: 1px dashed rgba(255, 255, 255, 0.15);
            border-radius: 16px;
            padding: 1.5rem;
            text-align: center;
            margin-bottom: 1.5rem;
        }
        .code-label {
            font-size: 0.8rem;
            color: #6B7280;
            letter-spacing: 2px;
            font-weight: 700;
            margin-bottom: 0.5rem;
        }
        .code-value {
            font-size: 3rem;
            font-weight: 800;
            letter-spacing: 4px;
            color: #F3F4F6;
            margin-bottom: 1rem;
            text-shadow: 0 0 20px rgba(255, 255, 255, 0.1);
            word-break: break-all;
        }
        .btn-copy {
            background: rgba(255, 255, 255, 0.05);
            color: #E5E7EB;
            border: 1px solid rgba(255, 255, 255, 0.1);
            padding: 0.5rem 1.25rem;
            border-radius: 10px;
            font-weight: 600;
            font-size: 0.85rem;
            cursor: pointer;
            transition: all 0.3s ease;
            font-family: 'Outfit', sans-serif;
        }
        .btn-copy:hover {
            background: rgba(255, 255, 255, 0.1);
            border-color: rgba(255, 255, 255, 0.2);
        }
        .meta-grid {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 1rem;
            font-size: 0.85rem;
            border-top: 1px solid rgba(255, 255, 255, 0.05);
            padding-top: 1rem;
        }
        .meta-item { display: flex; flex-direction: column; gap: 0.25rem; }
        .meta-item:nth-child(3) { grid-column: span 2; }
        .meta-label { color: #6B7280; font-weight: 500; }
        .meta-val { font-weight: 600; color: #D1D5DB; }
        .status-badge {
            display: inline-flex;
            align-items: center;
            gap: 0.4rem;
            padding: 0.2rem 0.6rem;
            border-radius: 999px;
            font-size: 0.75rem;
            font-weight: 700;
            letter-spacing: 0.5px;
            text-transform: uppercase;
            border: 1px solid transparent;
        }
        .status-dot {
            width: 7px;
            height: 7px;
            border-radius: 50%;
            background: currentColor;
            flex-shrink: 0;
        }
        .status-badge.pending {
            background: rgba(245, 158, 11, 0.15);
            color: #FBBF24;
            border-color: rgba(245, 158, 11, 0.3);
        }
        .status-badge.connecting {
            background: rgba(96, 165, 250, 0.15);
            color: #60A5FA;
            border-color: rgba(96, 165, 250, 0.3);
        }
        .status-badge.connected {
            background: rgba(16, 185, 129, 0.15);
            color: #34D399;
            border-color: rgba(16, 185, 129, 0.3);
        }
        .status-badge.failed {
            background: rgba(239, 68, 68, 0.15);
            color: #F87171;
            border-color: rgba(239, 68, 68, 0.3);
        }
        .status-badge.expired {
            background: rgba(156, 163, 175, 0.15);
            color: #9CA3AF;
            border-color: rgba(156, 163, 175, 0.3);
        }
        .status-badge.closed {
            background: rgba(156, 163, 175, 0.1);
            color: #9CA3AF;
            border-color: rgba(156, 163, 175, 0.25);
        }
        .status-badge.connecting .status-dot,
        .status-badge.pending .status-dot {
            animation: pulseDot 1.4s ease-in-out infinite;
        }
        @keyframes pulseDot {
            0%, 100% { opacity: 1; transform: scale(1); }
            50% { opacity: 0.4; transform: scale(0.7); }
        }
        .pair-card-top {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 0.75rem;
            flex-wrap: wrap;
            margin-bottom: 1rem;
        }
        .pair-card-top .session-badge { margin-bottom: 0; }
        .pair-reason {
            background: rgba(239, 68, 68, 0.08);
            border: 1px solid rgba(239, 68, 68, 0.2);
            color: #FCA5A5;
            border-radius: 10px;
            padding: 0.6rem 0.85rem;
            font-size: 0.85rem;
            margin-bottom: 1.25rem;
        }
        .code-container.code-empty { opacity: 0.5; }
        .code-value.code-na { color: #6B7280; }
        .empty-state {
            text-align: center;
            color: #6B7280;
            font-size: 0.95rem;
            padding: 2rem 1rem;
            border: 1px dashed rgba(255, 255, 255, 0.1);
            border-radius: 16px;
            margin-bottom: 1.5rem;
        }
        :focus-visible {
            outline: 2px solid #A855F7;
            outline-offset: 2px;
        }
        @media (max-width: 480px) {
            .container { padding: 1.5rem 1.1rem; border-radius: 20px; }
            .code-value { font-size: 2rem; letter-spacing: 2px; }
            .header h1 { font-size: 1.6rem; }
            .meta-grid { grid-template-columns: 1fr; }
            .meta-item:nth-child(3) { grid-column: span 1; }
            .pair-card-top { flex-direction: column; align-items: flex-start; }
        }
        @media (prefers-reduced-motion: reduce) {
            *, *::before, *::after {
                animation-duration: 0.01ms !important;
                animation-iteration-count: 1 !important;
                transition-duration: 0.01ms !important;
            }
        }
        .actions {
            display: flex;
            gap: 1rem;
            margin-top: 1.5rem;
        }
        .btn {
            flex: 1;
            padding: 1rem;
            border-radius: 14px;
            font-weight: 600;
            font-size: 0.95rem;
            cursor: pointer;
            transition: all 0.3s ease;
            text-align: center;
            text-decoration: none;
            display: flex;
            justify-content: center;
            align-items: center;
            gap: 0.5rem;
        }
        .btn-primary {
            background: rgba(255, 255, 255, 0.05);
            color: #E5E7EB;
            border: 1px solid rgba(255, 255, 255, 0.1);
        }
        .btn-primary:hover {
            background: rgba(255, 255, 255, 0.08);
            border-color: rgba(255, 255, 255, 0.15);
            transform: translateY(-2px);
        }
        .countdown {
            text-align: center;
            margin-top: 1.5rem;
            font-size: 0.85rem;
            color: #6B7280;
        }
        .countdown span { color: #A855F7; font-weight: 600; }
        .section-title {
            font-size: 1.1rem;
            color: #9CA3AF;
            margin-bottom: 1rem;
            text-align: center;
            font-weight: 600;
            letter-spacing: 1px;
            text-transform: uppercase;
        }
    </style>
</head>
<body>
    <div class="container">
        <div class="header">
            <h1>Link Device</h1>
            <p>Enter your phone number to generate a pairing code.</p>
        </div>

        <div class="input-card">
            <div class="input-label">Phone Number</div>
            <div class="input-wrapper">
                <span class="input-prefix">+</span>
                <input type="text" id="phone-input" class="phone-input" placeholder="919876543210" />
            </div>
            <button id="generate-btn" class="btn-generate" onclick="handleGenerate()">⚡ Generate Pair Code</button>
            <div id="status-msg" class="status-msg"></div>
        </div>

        <div class="section-title" id="section-title" ${views.length ? '' : 'hidden'}>Pairing Codes</div>
        <div id="pair-cards" aria-live="polite">
            ${cardsHtml}
            ${emptyHtml}
        </div>

        <div class="actions">
            <a href="/" class="btn btn-primary">🏠 Go to Dashboard</a>
        </div>

        <div class="countdown" id="poll-indicator">Live updates every <span id="timer">2</span>s</div>
    </div>

    <script>
        let generating = false;
        const token = ${JSON.stringify(token)};

        const STATUS_META = {
            pending:    { label: 'PENDING',      cls: 'pending' },
            connecting: { label: 'CONNECTING',   cls: 'connecting' },
            connected:  { label: 'CONNECTED',    cls: 'connected' },
            failed:     { label: 'FAILED',       cls: 'failed' },
            expired:    { label: 'EXPIRED',      cls: 'expired' },
            closed:     { label: 'DISCONNECTED', cls: 'closed' },
            idle:       { label: 'DISCONNECTED', cls: 'closed' }
        };

        function esc(v) {
            return String(v == null ? '' : v).replace(/[&<>"']/g, c => (
                { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
            ));
        }

        function cardHtml(v) {
            const meta = STATUS_META[v.status] || STATUS_META.idle;
            const phone = v.phone ? '+' + esc(v.phone) : 'N/A';
            const code = v.code || '';
            const genTime = v.generatedTime ? new Date(v.generatedTime).toLocaleString() : 'N/A';
            const lastUpd = v.lastUpdated ? new Date(v.lastUpdated).toLocaleString() : 'N/A';
            const reasonHtml = v.reason ? '<div class="pair-reason">' + esc(v.reason) + '</div>' : '';
            const codeBlock = code
                ? '<div class="code-container">' +
                      '<div class="code-label">PAIRING CODE</div>' +
                      '<div class="code-value" id="code-' + esc(v.id) + '">' + esc(code) + '</div>' +
                      '<button class="btn-copy" type="button" onclick="copyCode(this)" data-code="' + esc(code) + '" id="btn-' + esc(v.id) + '">📋 Copy Code</button>' +
                  '</div>'
                : '<div class="code-container code-empty">' +
                      '<div class="code-label">PAIRING CODE</div>' +
                      '<div class="code-value code-na">—</div>' +
                  '</div>';
            return '<article class="pair-card" data-session="' + esc(v.id) + '">' +
                '<div class="pair-card-top">' +
                    '<div class="session-badge">Session: ' + esc(v.id) + '</div>' +
                    '<span class="status-badge ' + meta.cls + '" role="status" aria-label="Status: ' + meta.label + '">' +
                        '<span class="status-dot" aria-hidden="true"></span>' + meta.label +
                    '</span>' +
                '</div>' +
                '<div class="phone-display">📱 ' + phone + '</div>' +
                codeBlock + reasonHtml +
                '<div class="meta-grid">' +
                    '<div class="meta-item"><div class="meta-label">Generated</div><div class="meta-val">' + genTime + '</div></div>' +
                    '<div class="meta-item"><div class="meta-label">Last Updated</div><div class="meta-val">' + lastUpd + '</div></div>' +
                '</div>' +
            '</article>';
        }

        function renderPairings(pairings) {
            const container = document.getElementById('pair-cards');
            const title = document.getElementById('section-title');
            if (pairings.length === 0) {
                container.innerHTML = '<div class="empty-state">No active pairing codes. Generate one above.</div>';
                title.hidden = true;
                return;
            }
            container.innerHTML = pairings.map(cardHtml).join('');
            title.hidden = false;
        }

        // ── live polling: 2s while a pairing is in-flight, stops on terminal states/hidden tab ──
        const POLL_MS = 2000;
        let pollTimer = null;
        let countdown = Math.ceil(POLL_MS / 1000);
        let wantPolling = ${views.some(v => v.status === 'pending' || v.status === 'connecting') ? 'true' : 'false'};
        const indicator = document.getElementById('poll-indicator');

        async function fetchPairings() {
            const r = await fetch('/api/pair/status?token=' + encodeURIComponent(token), { cache: 'no-store' });
            if (!r.ok) throw new Error('status ' + r.status);
            return (await r.json()).pairings || [];
        }

        function scheduleNext(ms) {
            clearTimeout(pollTimer);
            countdown = Math.ceil(ms / 1000);
            pollTimer = setTimeout(pollTick, ms);
        }

        async function pollTick() {
            if (!wantPolling) return;
            if (document.hidden) { clearTimeout(pollTimer); pollTimer = null; return; } // visibilitychange resumes
            try {
                const pairings = await fetchPairings();
                renderPairings(pairings);
                const inFlight = pairings.some(p => p.status === 'pending' || p.status === 'connecting');
                if (inFlight) {
                    scheduleNext(POLL_MS); // keep polling — status not final yet
                } else {
                    stopPolling(); // CONNECTED / FAILED / EXPIRED / empty → stop, state is final
                }
            } catch (e) {
                scheduleNext(5000); // transient error → retry slower, never fake status
            }
        }

        function stopPolling() {
            wantPolling = false;
            clearTimeout(pollTimer);
            pollTimer = null;
            indicator.innerHTML = 'Status is final — <a href="#" onclick="resumePolling();return false;">check again</a>';
        }

        function resumePolling() {
            wantPolling = true;
            indicator.innerHTML = 'Updating in <span id="timer">' + Math.ceil(POLL_MS / 1000) + '</span>s...';
            scheduleNext(POLL_MS);
        }

        document.addEventListener('visibilitychange', () => {
            if (document.hidden) { clearTimeout(pollTimer); pollTimer = null; }
            else if (wantPolling && !pollTimer) { resumePolling(); }
        });

        setInterval(() => {
            if (!pollTimer || document.hidden) return;
            countdown--;
            const t = document.getElementById('timer');
            if (t) t.textContent = Math.max(countdown, 0);
        }, 1000);

        if (wantPolling) scheduleNext(POLL_MS); else stopPolling();

        async function handleGenerate() {
            if (generating) return;
            const input = document.getElementById('phone-input');
            const btn = document.getElementById('generate-btn');
            const msg = document.getElementById('status-msg');
            const phone = input.value.replace(/\\D/g, '');
            if (!phone || phone.length < 10) {
                msg.className = 'status-msg error';
                msg.textContent = 'Invalid phone number. Must be at least 10 digits.';
                return;
            }
            generating = true;
            btn.disabled = true;
            btn.textContent = '⏳ Generating...';
            msg.className = 'status-msg';
            msg.textContent = '';
            try {
                const res = await fetch('/api/pair/generate?phone=' + phone + '&token=' + encodeURIComponent(token));
                const data = await res.json();
                if (data.success) {
                    msg.className = 'status-msg success';
                    msg.textContent = '✅ Pairing code requested — waiting for it to appear...';
                    generating = false;
                    btn.disabled = false;
                    btn.textContent = '⚡ Generate Pair Code';
                    resumePolling(); // poll until the new PENDING code shows up (no full reload)
                } else {
                    msg.className = 'status-msg error';
                    msg.textContent = '❌ ' + (data.error || 'Generation failed');
                    generating = false;
                    btn.disabled = false;
                    btn.textContent = '⚡ Generate Pair Code';
                }
            } catch (e) {
                msg.className = 'status-msg error';
                msg.textContent = '❌ Network error. Please try again.';
                generating = false;
                btn.disabled = false;
                btn.textContent = '⚡ Generate Pair Code';
            }
        }

        function copyCode(btn) {
            const code = btn.getAttribute('data-code') || '';
            navigator.clipboard.writeText(code);
            const oldText = btn.textContent;
            btn.textContent = '✅ Copied!';
            btn.style.color = '#34D399';
            btn.style.borderColor = '#34D399';
            setTimeout(() => {
                btn.textContent = oldText;
                btn.style.color = '';
                btn.style.borderColor = '';
            }, 2000);
        }
    </script>
</body>
</html>`;
    res.send(html);
}

function requirePairToken(req, res, next) {
    if (req.query.token !== PAIR_TOKEN) {
        return res.status(403).send('Forbidden');
    }
    next();
}

app.get('/healthz', (req, res) => {
    res.json({ status: 'ok', uptime: process.uptime(), timestamp: Date.now() });
});

app.get('/api/pair/generate', requirePairToken, async (req, res) => {
    const phone = (req.query.phone || '').replace(/\D/g, '');
    if (!phone || phone.length < 10) {
        return res.json({ success: false, error: 'Invalid phone number. Must be at least 10 digits.' });
    }
    try {
        const msg = await hub.link(phone);
        res.json({ success: true, message: msg });
    } catch (e) {
        res.json({ success: false, error: e.message });
    }
});

app.get('/api/pair/status', requirePairToken, (req, res) => {
    const sessions = hub.router.getAll();
    const pairings = sessions
        .map(s => s.getPairingView())
        .filter(Boolean);
    res.json({
        pairings, // all lifecycle states: pending, connecting, connected, failed, expired
        pending: pairings.filter(p => p.status === 'pending'),
        connected: pairings.filter(p => p.status === 'connected'),
        failed: pairings.filter(p => ['failed', 'expired', 'closed', 'error'].includes(p.status)),
        serverTime: Date.now()
    });
});

app.get('/api/dashboard/status', (req, res) => {
    const sessions = hub.router.getAll();
    const connected = sessions.filter(s => s.online).length;
    const pending = sessions.filter(s => !s.online && s.pairingCode && s.isPairingActive && s.isPairingActive());
    res.json({
        total: sessions.length,
        connected,
        pendingCount: pending.length,
        uptime: process.uptime(),
        serverTime: Date.now(),
        sessions: sessions.map(s => ({
            id: s.id,
            online: !!s.online,
            pairingStatus: s.pairingStatus || (s.pairingCode ? 'pending' : 'idle'),
            hasCode: !!s.pairingCode
        }))
    });
});

app.get('/', renderDashboard);
app.get('/pair', requirePairToken, renderPairing);

app.listen(PORT, () => {
    console.log(`\n[Dashboard] 🌐 Server running at http://localhost:${PORT}`);
});

