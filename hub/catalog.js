export const categories = {
    MUSIC: '🎵 Music & Downloads', MEDIA: '🎨 Media Tools', GROUP: '👥 Group Admin',
    BOT: '⚙️ Bot Management', PDF: '📄 PDF & Documents', IMAGE: '🖼️ Image & Photos',
    ARCHIVE: '📦 Compression & Archives', AV: '🎬 Audio & Video'
};

export const operations = new Map();
function command(category, name, title, prompt) {
    operations.set('CMD_' + name.toUpperCase(), { category, name, title, prompt });
}
for (const [name, title, prompt] of [
    ['play','Music or playlist','Send a song name, YouTube link, Spotify link or Apple Music link.'],
    ['openaudio','Search open audio','Send a title or artist to find downloadable recordings on Wikimedia Commons.'],
    ['video','Download video','Send a search or YouTube video link.'], ['dl','Download from link','Send the media link.']
]) command('MUSIC', name, title, prompt);
for (const [name, title, prompt] of [
    ['sticker','Create sticker','Upload or reply to an image or short video.'],
    ['toimg','Sticker to image','Send or reply to a sticker.'],
    ['tts','Text to speech','Send the text to read aloud.'], ['pic','Quote image','Send the text for the image.']
]) command('MEDIA', name, title, prompt);
for (const [name, title] of Object.entries({
    promote:'Promote member',demote:'Demote member',kick:'Remove member',mute:'Mute member',unmute:'Unmute member',
    add:'Add member',groupinfo:'Group information',invite:'Group invite link',revoke:'Reset invite link',admins:'List admins'
})) command('GROUP', name, title, name === 'add' ? 'Send the number with country code.' :
    ['promote','demote','kick','mute','unmute'].includes(name) ? 'Mention the member or reply to their message.' : null);
for (const [name,title,prompt] of [
    ['ping','Ping'],['uptime','Uptime'],['about','About Catbot'],['stats','Runtime statistics'],
    ['admin','Claim or add owner','Mention the new owner, or send “me” to claim first ownership.'],
    ['unadmin','Remove owner','Mention the owner or reply to their message.'],['setprefix','Change prefix','Send the new prefix.'],
    ['sessions','List sessions'],['restart','Reconnect','Send “confirm” to reconnect.'],
    ['broadcast','Broadcast announcement','Send the announcement to deliver to known groups.'],['menu','Main menu']
]) command('BOT',name,title,prompt);

const image = 'jpg jpeg png webp heic heif';
const video = 'mp4 mkv mov webm';
const audio = 'mp3 wav aac m4a ogg flac';
const archive = 'zip rar 7z tar gz tgz';
const quality = ['quality','Choose image quality',['60','80','92']];
const format = ['format','Choose the output format',['jpg','png','webp']];
const size = ['size','Send the maximum width × height in pixels, for example 1200x800.'];
const password = ['password','Send the password in this private chat.'];
const optionalPassword = ['password','Send the archive password or choose No password.',['No password'],true];
const level = ['level','Choose a compression level',['light','balanced','strong']];
const trim = ['trim','Send start and end times in seconds, for example 2.5 10.'];
const resolution = ['resolution','Choose the maximum height',['480','720','1080']];
function utility(category, key, title, accepts, count = 1, options = []) {
    operations.set(category + '_' + key, {category,key,title,accepts:accepts.split(' '),count,options});
}
const pdf = (...args) => utility('PDF', ...args);
pdf('WORD','PDF to Word','pdf');
for (const [key,title,ext] of [['DOC','Word','docx'],['SHEET','Excel','xlsx'],['SLIDES','PowerPoint','pptx']])
    pdf(key,title+' to PDF',ext);
pdf('IMAGES','PDF to images','pdf');
pdf('FROM_IMAGES','Images to PDF',image,'many');
pdf('MERGE','Merge PDFs','pdf','merge');
pdf('SPLIT','Extract PDF pages','pdf',1,[['pages','Send pages in the desired order, for example 1,3-5.']]);
pdf('COMPRESS','Compress PDF','pdf',1,[level]);
pdf('TEXT','Extract PDF text','pdf');
pdf('OCR','OCR to text','pdf');
pdf('NUMBERS','Add page numbers','pdf');
pdf('WATERMARK','Text watermark','pdf',1,[['text','Send the watermark text.'],['position','Choose a position',['top','center','bottom']]]);
pdf('PROTECT','Protect PDF','pdf',1,[password]);
pdf('UNLOCK','Unlock your PDF','pdf',1,[['password','If authorized to unlock this PDF, send its password in this private chat.']]);
pdf('COMPARE','Compare PDF text','pdf',2);
const photo = (...args) => utility('IMAGE', ...args);
photo('COMPRESS','Compress images',image,'many',[quality,format]);
for (const [key,title,ext] of [['HEIC_JPG','HEIC to JPG','heic heif'],['WEBP_JPG','WebP to JPG','webp'],['WEBP_PNG','WebP to PNG','webp'],['PNG_JPG','PNG to JPG','png'],['JPG_PNG','JPG to PNG','jpg jpeg']])
    photo(key,title,ext);
photo('PASSPORT','Passport photo sheet',image);
photo('BACKGROUND','Remove solid background',image);
photo('UPSCALE','Upscale (interpolation)',image,1,[['factor','Choose an enlargement',['2','3','4']]]);
photo('RESIZE','Resize images',image,'many',[size,format]);
photo('DPI','Adjust print DPI',image,1,[['dpi','Choose print DPI',['72','150','300','600']]]);
photo('EXIF','Read EXIF metadata',image);
photo('ZIP','Images to ZIP',image,'many');
const pack = (...args) => utility('ARCHIVE', ...args);
for (const type of ['ZIP','7Z','TAR','GZIP']) pack(type,'Create '+type,'any',type==='GZIP'?1:'many');
pack('PASSWORD','Create encrypted ZIP','any','many',[password]);
pack('FOLDER','Repack folder archive',archive,1,[['format','Choose archive format',['zip','tar','7z']],optionalPassword]);
pack('SPLIT','Split archive',archive,1,[['part','Choose part size in MiB',['1','5','10']],optionalPassword]);
pack('JOIN','Merge archive parts','part','merge',[optionalPassword]);
for (const [key,title] of [['EXTRACT','Extract archive'],['SELECT','Extract selected files'],['TEST','Test archive integrity'],['LIST','View contents']])
    pack(key,title,archive,1,key==='SELECT'?[optionalPassword,['members','Send member numbers from the contents list, for example 1,3-5.']]:[optionalPassword]);
const av = (...args) => utility('AV', ...args);
av('VCOMPRESS','Compress video',video,1,[level]);
av('VFORMAT','Convert video',video,1,[['format','Choose video format',['mp4','mkv','mov','webm']]]);
av('GIF','Video to GIF',video);
av('EXTRACT','Extract audio',video);
av('FRAMES','Extract frames',video);
av('VMERGE','Merge videos',video,'merge');
av('VTRIM','Trim video',video,1,[trim]);
av('RESOLUTION','Change resolution',video,1,[resolution]);
av('SUBTITLES','Extract text subtitles',video);
av('THUMB','Create thumbnail',video);
av('ACOMPRESS','Compress audio',audio,1,[['bitrate','Choose MP3 bitrate',['64','128','192']]]);
av('AFORMAT','Convert audio',audio,1,[['format','Choose audio format',['mp3','wav','aac','m4a','flac','ogg']]]);
av('AMERGE','Merge audio',audio,'merge');
av('ATRIM','Trim audio',audio,1,[trim]);

 // Presentation groups retain every original operation and worker key.
export const menuGroups = new Map(Object.entries({
    MUSIC_DOWNLOAD: {category:'MUSIC',title:'Download media',children:['CMD_PLAY','CMD_VIDEO','CMD_DL']},
    BOT_INFO: {category:'BOT',title:'Bot info & stats',children:['CMD_ABOUT','CMD_STATS']},
    PDF_OFFICE: {category:'PDF',title:'Office to PDF',children:['PDF_DOC','PDF_SHEET','PDF_SLIDES']},
    IMAGE_CONVERT: {category:'IMAGE',title:'Convert image',children:['IMAGE_HEIC_JPG','IMAGE_WEBP_JPG','IMAGE_WEBP_PNG','IMAGE_PNG_JPG','IMAGE_JPG_PNG']},
    IMAGE_OPTIMIZE: {category:'IMAGE',title:'Optimize images',children:['IMAGE_COMPRESS','IMAGE_RESIZE']},
    ARCHIVE_CREATE_ZIP: {category:'ARCHIVE',title:'Create ZIP',children:['ARCHIVE_ZIP','ARCHIVE_PASSWORD']},
    ARCHIVE_UNPACK: {category:'ARCHIVE',title:'Extract archive',children:['ARCHIVE_EXTRACT','ARCHIVE_SELECT']},
    AV_VIDEO_OPTIMIZE: {category:'AV',title:'Optimize video',children:['AV_VCOMPRESS','AV_RESOLUTION']},
    AV_VIDEO_IMAGES: {category:'AV',title:'Video to images',children:['AV_FRAMES','AV_THUMB']},
    AV_AUDIO_OPTIMIZE: {category:'AV',title:'Convert / compress audio',children:['AV_AFORMAT','AV_ACOMPRESS']}
}));
export const hiddenMenuOperations = new Set(['CMD_UPTIME','CMD_MENU','IMAGE_ZIP']);
export function categoryItems(category) {
    const grouped = new Map();
    for (const [id,group] of menuGroups) for (const child of group.children) grouped.set(child,id);
    const rows = new Map();
    for (const [id,op] of operations) {
        if (op.category!==category || hiddenMenuOperations.has(id)) continue;
        const groupId=grouped.get(id);
        if(groupId) rows.set(groupId,menuGroups.get(groupId).title);
        else rows.set(id,op.title);
    }
    return [...rows];
}
