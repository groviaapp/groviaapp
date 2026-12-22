'use strict';

const { Movie, PlatformConfig } = require('../models');
const { generateTextWithProvider, getProviderConfig, cleanAiHyphens } = require('./aiProviders');

const MAX_DAILY_AI_MOVIES = 10;
const MAX_LIBRARY_MOVIES = 60;
const MOVIE_MAX_AGE_DAYS = 30;

function getTodayDateKey() {
    // WAT (UTC+1)
    const wat = new Date(Date.now() + 60 * 60 * 1000);
    return `${wat.getUTCFullYear()}-${String(wat.getUTCMonth() + 1).padStart(2, '0')}-${String(wat.getUTCDate()).padStart(2, '0')}`;
}

async function getDailyMovieQuota() {
    const cfg = await PlatformConfig.findOne({ key: 'global' }).lean().catch(() => null);
    const sng = cfg?.sngineOptions || {};
    const today = getTodayDateKey();
    const used = sng.auto_movie_daily_date === today ? Math.max(0, Number(sng.auto_movie_daily_count || 0)) : 0;
    return {
        today,
        used,
        limit: MAX_DAILY_AI_MOVIES,
        remaining: Math.max(0, MAX_DAILY_AI_MOVIES - used),
    };
}

async function recordDailyMoviesAdded(addedCount) {
    const n = Math.max(0, Number(addedCount || 0));
    if (!n) return;
    const today = getTodayDateKey();
    const cfg = await PlatformConfig.findOne({ key: 'global' }).lean().catch(() => null);
    const sng = cfg?.sngineOptions || {};
    const nextCount = (sng.auto_movie_daily_date === today ? Number(sng.auto_movie_daily_count || 0) : 0) + n;
    await PlatformConfig.updateOne(
        { key: 'global' },
        { $set: { 'sngineOptions.auto_movie_daily_date': today, 'sngineOptions.auto_movie_daily_count': nextCount } },
        { upsert: true }
    ).catch(() => {});
}

/**
 * Keeps the movie library fresh and bounded without ever removing movies users paid for.
 * - Deletes un-purchased movies older than MOVIE_MAX_AGE_DAYS (30 days).
 * - If more than MAX_LIBRARY_MOVIES (60) un-purchased movies remain, trims the oldest lowest-view entries.
 */
async function pruneOldMovies() {
    const cutoff = new Date(Date.now() - MOVIE_MAX_AGE_DAYS * 24 * 60 * 60 * 1000);
    const unpurchasedFilter = {
        $or: [
            { purchasedBy: { $exists: false } },
            { purchasedBy: { $size: 0 } },
        ],
    };

    const expiredRes = await Movie.deleteMany({
        ...unpurchasedFilter,
        createdAt: { $lt: cutoff },
    }).catch(() => ({ deletedCount: 0 }));

    let trimmedCount = 0;
    const totalUnpurchased = await Movie.countDocuments(unpurchasedFilter).catch(() => 0);
    if (totalUnpurchased > MAX_LIBRARY_MOVIES) {
        const overflow = totalUnpurchased - MAX_LIBRARY_MOVIES;
        const staleDocs = await Movie.find(unpurchasedFilter)
            .sort({ views: 1, createdAt: 1 })
            .limit(overflow)
            .select('_id')
            .lean()
            .catch(() => []);
        if (staleDocs.length) {
            const ids = staleDocs.map((d) => d._id);
            const trimRes = await Movie.deleteMany({ _id: { $in: ids } }).catch(() => ({ deletedCount: 0 }));
            trimmedCount = trimRes.deletedCount || 0;
        }
    }

    return {
        expiredDeleted: expiredRes.deletedCount || 0,
        trimmedDeleted: trimmedCount,
    };
}

function extractYoutubeId(url) {
    const m = String(url || '').trim().match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
    return m ? m[1] : '';
}

function parseDurationToMinutes(text) {
    const s = String(text || '').trim();
    if (!s) return 0;
    const parts = s.split(':').map((n) => Number(n));
    if (parts.some((n) => !Number.isFinite(n))) return 0;
    if (parts.length === 3) return parts[0] * 60 + parts[1] + Math.round(parts[2] / 60);
    if (parts.length === 2) return parts[0] + Math.round(parts[1] / 60);
    return 0;
}

async function searchYoutubeViaFirecrawl(query, apiKey, limit = 15) {
    if (!apiKey) return [];
    try {
        const resp = await fetch('https://api.firecrawl.dev/v1/search', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
                query: `${query} site:youtube.com/watch`,
                limit: Math.min(20, limit * 2),
            }),
        });
        if (!resp.ok) return [];
        const data = await resp.json();
        const rows = Array.isArray(data?.data) ? data.data : [];
        const out = [];
        for (const r of rows) {
            const ytId = extractYoutubeId(r.url);
            if (!ytId) continue;
            out.push({
                ytId,
                title: String(r.title || '').replace(/\s*-\s*YouTube$/i, '').trim(),
                description: String(r.description || '').trim(),
                channel: '',
                duration: 90,
            });
        }
        return out;
    } catch {
        return [];
    }
}

async function searchYoutubeLive(query, limit = 15) {
    try {
        const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
        const resp = await fetch(url, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                'Accept-Language': 'en-US,en;q=0.9',
            },
        });
        if (!resp.ok) return [];
        const html = await resp.text();
        const match = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
        if (!match) return [];
        const data = JSON.parse(match[1]);
        const sections = data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
        const out = [];
        for (const sec of sections) {
            const items = sec?.itemSectionRenderer?.contents || [];
            for (const item of items) {
                const v = item?.videoRenderer;
                if (!v || !v.videoId || v.videoId.length !== 11) continue;
                const title = v.title?.runs?.map((r) => r.text).join('') || '';
                const durText = v.lengthText?.simpleText || '';
                const duration = parseDurationToMinutes(durText);
                // Keep real movies / documentaries / full films (skip tiny trailers/clips under 15 mins)
                if (duration > 0 && duration < 15) continue;
                if (/\b(trailer|teaser|reaction|review|explained|recap|shorts)\b/i.test(title)) continue;
                const channel = v.ownerText?.runs?.[0]?.text || '';
                const desc = v.detailedMetadataSnippets?.[0]?.snippetText?.runs?.map((r) => r.text).join('') || '';
                out.push({ ytId: v.videoId, title, description: desc, channel, duration: duration || 90 });
                if (out.length >= limit * 2) break;
            }
            if (out.length >= limit * 2) break;
        }
        return out;
    } catch {
        return [];
    }
}

async function verifyYoutubeOembed(ytId) {
    try {
        const resp = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${ytId}`)}&format=json`);
        if (!resp.ok) return null;
        const data = await resp.json();
        return {
            title: String(data.title || '').trim(),
            author: String(data.author_name || '').trim(),
            thumbnail: `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`,
        };
    } catch {
        return null;
    }
}

async function enrichMoviesWithAi({ sng, verifiedMovies, genre }) {
    const providerId = String(sng.ai_blogs_provider || sng.ai_posts_provider || 'gemini').toLowerCase();
    const provCfg = getProviderConfig(sng, providerId);
    if (!provCfg || !provCfg.apiKey || !verifiedMovies.length) return {};
    try {
        const listText = verifiedMovies.map((m, i) => `${i + 1}. id="${m.ytId}" title="${m.title}" channel="${m.channel}"`).join('\n');
        const prompt = [
            'Write engaging, clean movie metadata for these ALREADY VERIFIED real YouTube movies.',
            `Default genre hint: ${genre || 'Drama'}.`,
            'Return ONLY a raw JSON array matching the exact "id" values below. Each object must have keys: id, clean_title, description (2 engaging sentences, no hyphens or em dashes), genres (array of 1 to 3 short genre names), release_year (number).',
            listText,
        ].join('\n');
        const aiRes = await generateTextWithProvider({ sng, providerId, prompt, maxWords: 0, isBlog: false, jsonMode: true });
        const raw = String(aiRes.generated_text || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
        const parsed = JSON.parse(raw.match(/\[[\s\S]*\]/)?.[0] || raw);
        const map = {};
        if (Array.isArray(parsed)) {
            for (const row of parsed) {
                if (row && row.id) map[String(row.id)] = row;
            }
        }
        return map;
    } catch {
        return {};
    }
}

async function populateMoviesWithAi({ sng = {}, genre = 'Mixed', count = 5, theme = '', enforceDailyCap = true }) {
    const quota = await getDailyMovieQuota();
    if (enforceDailyCap && quota.remaining <= 0) {
        return {
            error: true,
            message: `Daily AI movie limit reached (${MAX_DAILY_AI_MOVIES}/${MAX_DAILY_AI_MOVIES} added today). Try again tomorrow.`,
            quota,
        };
    }

    const cappedCount = enforceDailyCap
        ? Math.max(1, Math.min(quota.remaining, Number(count || 5)))
        : Math.max(1, Math.min(MAX_DAILY_AI_MOVIES, Number(count || 5)));

    const searchQueries = genre && genre !== 'Mixed'
        ? [`${theme ? theme + ' ' : ''}${genre} full movie free english`]
        : [
            'full movie action thriller free youtube',
            'nollywood full movie drama comedy youtube',
            'award winning documentary full film youtube',
            'sci fi fantasy full movie youtube',
        ];

    const firecrawlKey = String(sng.firecrawl_api_key || process.env.FIRECRAWL_API_KEY || '').trim();
    const candidates = [];
    const seenIds = new Set();

    for (const q of searchQueries) {
        let rows = [];
        if (firecrawlKey) {
            rows = await searchYoutubeViaFirecrawl(q, firecrawlKey, cappedCount);
        }
        if (!rows.length) {
            rows = await searchYoutubeLive(q, cappedCount);
        }
        for (const r of rows) {
            if (!r.ytId || seenIds.has(r.ytId)) continue;
            seenIds.add(r.ytId);
            candidates.push(r);
        }
        if (candidates.length >= cappedCount * 3) break;
    }

    if (!candidates.length) {
        return { error: true, message: 'Could not discover live YouTube movies right now. Try adding a Firecrawl API key or try again shortly.' };
    }

    // Verify every single movie is REAL, public, and embeddable via YouTube oEmbed
    const verified = [];
    for (const c of candidates) {
        const embedUrl = `https://www.youtube.com/embed/${c.ytId}`;
        if (await Movie.exists({ source: embedUrl })) continue;
        const meta = await verifyYoutubeOembed(c.ytId);
        if (!meta) continue;
        verified.push({
            ytId: c.ytId,
            embedUrl,
            title: meta.title || c.title,
            channel: meta.author || c.channel || 'YouTube Cinema',
            description: c.description || '',
            duration: c.duration || 90,
            thumbnail: meta.thumbnail,
        });
        if (verified.length >= cappedCount) break;
    }

    if (!verified.length) {
        return { error: true, message: 'No new verified embeddable YouTube movies were found for this query.' };
    }

    // Optional AI polish for engaging descriptions & clean genres (NEVER invents video URLs!)
    const aiMetaMap = await enrichMoviesWithAi({ sng, verifiedMovies: verified, genre });

    let added = 0;
    for (const m of verified) {
        const ai = aiMetaMap[m.ytId] || {};
        const cleanTitle = cleanAiHyphens(String(ai.clean_title || m.title || 'Featured Movie').trim()).slice(0, 140);
        const cleanDesc = cleanAiHyphens(String(ai.description || m.description || `Watch ${cleanTitle} streamed directly from ${m.channel} on Grovia Cinema.`).trim());
        const genres = Array.isArray(ai.genres) && ai.genres.length
            ? ai.genres.map((g) => String(g).trim()).filter(Boolean)
            : [genre && genre !== 'Mixed' ? genre : 'Drama'];
        await Movie.create({
            title: cleanTitle,
            slug: cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || `movie-${m.ytId}`,
            description: cleanDesc,
            source: m.embedUrl,
            sourceType: 'youtube',
            poster: m.thumbnail,
            cover: m.thumbnail,
            stars: m.channel,
            releaseYear: Number(ai.release_year || new Date().getFullYear()),
            duration: Math.max(15, Math.round(Number(m.duration || 90))),
            genres,
            isPaid: false,
            price: 0,
            views: 0,
        }).catch(() => {});
        added += 1;
    }

    if (added > 0) {
        await recordDailyMoviesAdded(added);
    }
    const pruned = await pruneOldMovies();
    const updatedQuota = await getDailyMovieQuota();

    const sourceLabel = firecrawlKey ? 'Firecrawl + YouTube oEmbed' : 'Live YouTube + oEmbed';
    return {
        success: true,
        added,
        pruned,
        quota: updatedQuota,
        message: `Added ${added} verified real movie${added === 1 ? '' : 's'} via ${sourceLabel} (${updatedQuota.used}/${MAX_DAILY_AI_MOVIES} today).`,
    };
}

/**
 * Daily cron helper (called from the existing single Vercel Hobby cron /api/cron/cleanup).
 * Always prunes old un-purchased movies and adds up to 5 new movies (hard-capped at 10/day).
 */
async function runDailyAutoMovies() {
    const pruned = await pruneOldMovies();
    const cfg = await PlatformConfig.findOne({ key: 'global' }).lean().catch(() => null);
    const sng = cfg?.sngineOptions || {};
    const quota = await getDailyMovieQuota();
    if (quota.remaining <= 0) {
        return { skipped: true, reason: 'daily_limit_reached', pruned, quota };
    }
    const batchCount = Math.min(quota.remaining, 5);
    const pop = await populateMoviesWithAi({ sng, genre: 'Mixed', count: batchCount, enforceDailyCap: true }).catch((err) => ({
        error: true,
        message: err?.message || 'auto_movie_failed',
    }));
    return { ...pop, pruned };
}

module.exports = {
    MAX_DAILY_AI_MOVIES,
    MAX_LIBRARY_MOVIES,
    MOVIE_MAX_AGE_DAYS,
    getDailyMovieQuota,
    pruneOldMovies,
    populateMoviesWithAi,
    runDailyAutoMovies,
};
