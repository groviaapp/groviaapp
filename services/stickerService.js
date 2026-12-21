'use strict';

const { MediaCatalog } = require('../models');

const DEFAULT_STICKERS = Array.from({ length: 20 }, (_, idx) => {
    const num = idx + 1;
    return {
        sticker_id: String(num),
        order: num,
        image: `/nova/images/stickers/${num}.png`,
    };
});

let cachedStickers = null;
let cachedStickersAt = 0;

function invalidateStickersCache() {
    cachedStickers = null;
    cachedStickersAt = 0;
}

function normalizeStickerImage(raw, idx = 0) {
    const fallback = `/nova/images/stickers/${(idx % 20) + 1}.png`;
    const s = String(raw || '').trim();
    if (!s) return fallback;
    if (/^https?:\/\//i.test(s) || s.startsWith('/nova/')) return s;
    const m = s.match(/(?:^|\/)stickers\/(\d+)\.(png|jpg|jpeg|webp|gif)$/i);
    if (m) return `/nova/images/stickers/${m[1]}.${m[2].toLowerCase()}`;
    if (s.startsWith('/')) return s;
    return fallback;
}

async function getStickers() {
    if (cachedStickers && (Date.now() - cachedStickersAt) < 60000) {
        return cachedStickers;
    }
    try {
        const docs = await MediaCatalog.find({ catalogType: 'sticker' }).sort({ order: 1, createdAt: 1 }).lean();
        if (docs && docs.length > 0) {
            cachedStickers = docs.map((s, idx) => ({
                sticker_id: String(s._id),
                order: Number(s.order || idx + 1),
                image: normalizeStickerImage(s.image, idx),
            }));
            cachedStickersAt = Date.now();
            return cachedStickers;
        }
    } catch {
        // DB not ready yet
    }
    return DEFAULT_STICKERS;
}

function getStickersSync() {
    return (cachedStickers && cachedStickers.length > 0) ? cachedStickers : DEFAULT_STICKERS;
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function buildStickerMap(stickers) {
    const list = (Array.isArray(stickers) && stickers.length > 0) ? stickers : getStickersSync();
    const map = new Map();
    list.forEach((s, idx) => {
        if (!s || !s.image) return;
        const img = String(s.image).startsWith('/') || /^https?:\/\//i.test(String(s.image))
            ? String(s.image)
            : `/${String(s.image)}`;
        if (s.sticker_id) map.set(String(s.sticker_id), img);
        if (s.order !== undefined && s.order !== null) map.set(String(s.order), img);
        map.set(String(idx + 1), img);
    });
    return map;
}

function decodeStickersInHtml(rawText, options = {}) {
    const { stickers = null, linkifyHashtags = false } = options;
    let html = escapeHtml(rawText || '').replace(/\r?\n/g, '<br>');
    if (linkifyHashtags) {
        html = html.replace(/#([a-zA-Z0-9_]{2,40})/g, '<a href="/search/hashtag/$1">#$1</a>');
    }
    if (html.includes(':STK-')) {
        const stickerMap = buildStickerMap(stickers);
        html = html.replace(/:STK-([a-zA-Z0-9_-]+):/g, (full, id) => {
            const key = String(id);
            let img = stickerMap.get(key);
            if (!img && /^\d+$/.test(key)) {
                const n = Number(key);
                if (n >= 1 && n <= 20) img = `/nova/images/stickers/${n}.png`;
            }
            if (!img) return full;
            return `<img class="sticker" src="${escapeHtml(img)}" alt="Sticker" loading="lazy">`;
        });
    }
    return html;
}

function isStickerOnlyText(rawText) {
    const t = String(rawText || '').trim();
    if (!t || !t.includes(':STK-')) return false;
    return /^(?::STK-[a-zA-Z0-9_-]+:\s*)+$/.test(t);
}

function isEmojiOnlyText(rawText) {
    const t = String(rawText || '').trim();
    if (!t || t.includes(':STK-')) return false;
    const stripped = t.replace(/[\s\uFE0E\uFE0F\u200D]/g, '');
    if (!stripped) return false;
    if (!/\p{Extended_Pictographic}/u.test(stripped)) return false;
    const withoutEmojis = stripped.replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{1F1E6}-\u{1F1FF}\u20E3]/gu, '');
    if (withoutEmojis.length > 0) return false;
    const clusters = t.match(/\p{Extended_Pictographic}(?:\u200D\p{Extended_Pictographic}|\p{Emoji_Modifier}|\uFE0F)*/gu) || [];
    return clusters.length >= 1 && clusters.length <= 4;
}

function formatStickerPreviewText(rawText) {
    const t = String(rawText || '').trim();
    if (!t) return '';
    if (isStickerOnlyText(t)) return 'Sticker';
    return t.replace(/:STK-[a-zA-Z0-9_-]+:/g, '[Sticker]');
}

module.exports = {
    DEFAULT_STICKERS,
    getStickers,
    getStickersSync,
    invalidateStickersCache,
    decodeStickersInHtml,
    isStickerOnlyText,
    isEmojiOnlyText,
    formatStickerPreviewText,
};
