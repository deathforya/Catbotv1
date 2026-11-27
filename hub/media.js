import { normalizeMessageContent } from '@whiskeysockets/baileys';

export function mediaOf(raw, kinds = ['image','video','sticker']) {
    const message = normalizeMessageContent(raw?.message);
    for (const kind of kinds) {
        const node = message?.[kind+'Message'];
        if (node) return {kind,node};
    }
    return null;
}
