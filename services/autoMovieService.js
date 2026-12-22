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

    const providerId = String(sng.ai_blogs_provider || sng.ai_posts_provider || 'gemini').toLowerCase();
    const provCfg = getProviderConfig(sng, providerId);
    if (!provCfg || !provCfg.apiKey) {
        return { error: true, message: `Please configure an API key for "${providerId}" in AdminCP → AI Settings first.` };
    }

    const prompt = [
        `Suggest exactly ${cappedCount} real, engaging, publicly watchable movies, full-length films, acclaimed documentaries, Nollywood/African cinema classics, or classic open movies on YouTube.`,
        genre && genre !== 'Mixed' ? `Primary genre: ${genre}.` : 'Use mixed genres (Action, Comedy, Drama, Sci-Fi, Documentary, Animation, Thriller, Adventure).',
        theme ? `Extra focus / vibe: ${theme}.` : '',
        'Every entry MUST have a real, well-known YouTube video URL (https://www.youtube.com/watch?v=VIDEO_ID).',
        'Respond strictly with ONLY a raw JSON array (no markdown fences, no commentary). Each element must be an object with keys: title, description (2 engaging sentences), youtube_url, release_year (number), duration_minutes (number), stars (string), genres (array of strings).',
    ].filter(Boolean).join(' ');

    // Use dedicated jsonMode so providers return clean un-mutated JSON (Gemini responseMimeType: application/json)
    const aiRes = await generateTextWithProvider({ sng, providerId, prompt, maxWords: 0, isBlog: false, jsonMode: true });
    const rawCandidate = String(aiRes.generated_text || '')
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
    let items = [];
    const tryParseArray = (str) => {
        const parsed = JSON.parse(str);
        if (Array.isArray(parsed)) return parsed;
        if (Array.isArray(parsed?.movies)) return parsed.movies;
        if (Array.isArray(parsed?.items)) return parsed.items;
        if (Array.isArray(parsed?.content)) return parsed.content;
        return null;
    };
    try {
        items = tryParseArray(rawCandidate) || [];
    } catch {
        try {
            const jsonMatch = rawCandidate.match(/\[[\s\S]*\]/);
            if (jsonMatch) items = JSON.parse(jsonMatch[0]);
        } catch {
            // Repair truncated JSON array by slicing to the last complete object closing brace
            const startArr = rawCandidate.indexOf('[');
            const lastObj = rawCandidate.lastIndexOf('}');
            if (startArr >= 0 && lastObj > startArr) {
                try { items = JSON.parse(rawCandidate.slice(startArr, lastObj + 1) + ']'); } catch { items = []; }
            }
        }
    }
    if (!Array.isArray(items) || !items.length) {
        const snippet = rawCandidate.slice(0, 140).replace(/\s+/g, ' ');
        console.warn('[AutoMovie] Unparseable AI output:', rawCandidate.slice(0, 300));
        return { error: true, message: `AI did not return a valid movie list (${providerId}). Preview: ${snippet || '(empty)'}` };
    }

    let added = 0;
    for (const it of items.slice(0, cappedCount)) {
        const ytId = extractYoutubeId(it.youtube_url || it.source || it.url);
        if (!ytId) continue;
        const embedUrl = `https://www.youtube.com/embed/${ytId}`;
        if (await Movie.exists({ source: embedUrl })) continue;
        const mTitle = cleanAiHyphens(String(it.title || '').trim());
        if (!mTitle) continue;
        const mGenres = Array.isArray(it.genres) && it.genres.length
            ? it.genres.map((g) => String(g).trim()).filter(Boolean)
            : [genre && genre !== 'Mixed' ? genre : 'Drama'];
        await Movie.create({
            title: mTitle,
            slug: mTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `movie-${ytId}`,
            description: cleanAiHyphens(String(it.description || '').trim()),
            source: embedUrl,
            sourceType: 'youtube',
            poster: `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`,
            cover: `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`,
            stars: cleanAiHyphens(String(it.stars || '').trim()),
            releaseYear: Number(it.release_year || new Date().getFullYear()),
            duration: Math.max(10, Math.round(Number(it.duration_minutes || it.duration || 90))),
            genres: mGenres,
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

    if (added === 0) {
        return { error: true, message: 'No new unique YouTube movies could be added from the AI response.' };
    }

    return {
        success: true,
        added,
        pruned,
        quota: updatedQuota,
        message: `Added ${added} new movie${added === 1 ? '' : 's'} (${updatedQuota.used}/${MAX_DAILY_AI_MOVIES} today).`,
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
