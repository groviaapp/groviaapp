const sanitizeHtml = require('sanitize-html');

function sanitizePlain(str = '', maxLen = 5000) {
    if (typeof str !== 'string') return '';
    const cleaned = sanitizeHtml(str, { allowedTags: [], allowedAttributes: {} }).trim();
    return cleaned.slice(0, maxLen);
}

function sanitizeRichHtml(html = '') {
    if (typeof html !== 'string') return '';
    return sanitizeHtml(html, {
        allowedTags: sanitizeHtml.defaults.allowedTags.concat(['img', 'h1', 'h2', 'figure', 'figcaption', 'blockquote']),
        allowedAttributes: {
            ...sanitizeHtml.defaults.allowedAttributes,
            img: ['src', 'alt', 'class'],
            a: ['href', 'name', 'target', 'rel', 'class'],
            '*': ['class'],
        },
        allowedSchemes: ['http', 'https', 'mailto'],
    });
}

function slugify(text = '') {
    const base = String(text)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60);
    return base || 'item';
}

function extractHashtags(text = '') {
    const tags = new Set();
    for (const match of String(text).matchAll(/#([a-zA-Z0-9_]{2,40})/g)) {
        tags.add(match[1].toLowerCase());
    }
    return Array.from(tags);
}

function extractMentionUsernames(text = '') {
    const names = new Set();
    for (const match of String(text).matchAll(/@([a-zA-Z0-9_.-]{2,40})/g)) {
        names.add(match[1].toLowerCase());
    }
    return Array.from(names);
}

function safeIntlLocale(lang = 'en') {
    return String(lang || '').toLowerCase().startsWith('fr') ? 'fr-FR' : 'en-US';
}

function safeTzOpts(timeZone) {
    if (!timeZone || typeof timeZone !== 'string') return {};
    try {
        Intl.DateTimeFormat('en-US', { timeZone });
        return { timeZone };
    } catch {
        return {};
    }
}

function getDatePartsInTz(dateInput, timeZone = null) {
    const d = dateInput ? new Date(dateInput) : new Date();
    if (Number.isNaN(d.getTime())) return null;
    try {
        const opts = {
            ...safeTzOpts(timeZone),
            year: 'numeric',
            month: 'numeric',
            day: 'numeric',
            hour: 'numeric',
            minute: 'numeric',
            hour12: false,
        };
        const parts = new Intl.DateTimeFormat('en-US', opts).formatToParts(d);
        const map = {};
        for (const p of parts) map[p.type] = p.value;
        return {
            year: Number(map.year),
            month: Number(map.month) - 1,
            day: Number(map.day),
            hour: Number(map.hour) % 24,
            minute: Number(map.minute),
        };
    } catch {
        return {
            year: d.getFullYear(),
            month: d.getMonth(),
            day: d.getDate(),
            hour: d.getHours(),
            minute: d.getMinutes(),
        };
    }
}

function formatLocalDateTime(date, { timeZone = null, lang = 'en', includeTime = true } = {}) {
    if (!date) return '';
    const d = new Date(date);
    if (Number.isNaN(d.getTime())) return '';
    const locale = safeIntlLocale(lang);
    const tzOpt = safeTzOpts(timeZone);
    try {
        if (includeTime) {
            return d.toLocaleString(locale, {
                ...tzOpt,
                month: 'short',
                day: 'numeric',
                year: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
            });
        }
        return d.toLocaleDateString(locale, {
            ...tzOpt,
            month: 'short',
            day: 'numeric',
            year: 'numeric',
        });
    } catch {
        return d.toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric' });
    }
}

function timeAgo(date, { timeZone = null, lang = 'en' } = {}) {
    if (!date) return '';
    const isFr = String(lang || '').toLowerCase().startsWith('fr');
    const diffSec = Math.max(0, Math.floor((Date.now() - new Date(date).getTime()) / 1000));
    if (diffSec < 60) return isFr ? 'À l’instant' : 'Just now';
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return isFr ? `il y a ${mins} min` : `${mins}min`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return isFr ? `il y a ${hrs} h` : `${hrs}hr`;
    const days = Math.floor(hrs / 24);
    if (days < 30) return isFr ? `il y a ${days} j` : `${days}d`;
    return formatLocalDateTime(date, { timeZone, lang, includeTime: false });
}

function formatCompactNumber(num = 0) {
    const n = Number(num) || 0;
    if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
    if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
    return String(n);
}

module.exports = {
    sanitizePlain,
    sanitizeRichHtml,
    slugify,
    extractHashtags,
    extractMentionUsernames,
    safeIntlLocale,
    getDatePartsInTz,
    formatLocalDateTime,
    timeAgo,
    formatCompactNumber,
};
