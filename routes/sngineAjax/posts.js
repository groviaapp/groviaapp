'use strict';

const {
    Post,
    Comment,
    Reaction,
    SavedPost,
    HiddenPost,
    User,
    Page,
    Group,
    Event,
    BlogPost,
    MarketProduct,
    JobListing,
    CourseListing,
    FundingCampaign,
    OfferListing,
    LiveStream,
    Notification,
    SystemCatalog,
    MediaCatalog,
} = require('../../models');
const {
    isOid,
    toSnginePost,
    toSngineComment,
    getNewsfeedPosts,
    getCachedCoreData,
    formatJobAsSnginePost,
    formatCourseAsSnginePost,
    formatFundingAsSnginePost,
    formatOfferAsSnginePost,
    formatProductAsSnginePost,
    formatCategory,
    formatCountry,
} = require('../../services/sngineCoreService');
const { translateBiDirectional } = require('../../services/translationService');
const { decodeStickersInHtml, getStickers } = require('../../services/stickerService');
const sanitizeHtml = require('sanitize-html');

function sanitizeRichTextHtml(raw) {
    const html = String(raw || '').trim();
    if (!html) return '';
    return sanitizeHtml(html, {
        allowedTags: [
            'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
            'p', 'br', 'hr', 'div', 'span',
            'strong', 'b', 'em', 'i', 'u', 's', 'del', 'mark', 'sub', 'sup', 'small',
            'blockquote', 'pre', 'code',
            'ul', 'ol', 'li',
            'a', 'img',
            'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
        ],
        allowedAttributes: {
            a: ['href', 'title', 'target', 'rel'],
            img: ['src', 'alt', 'title', 'width', 'height'],
            '*': ['style', 'class', 'dir'],
            td: ['colspan', 'rowspan'],
            th: ['colspan', 'rowspan'],
        },
        allowedSchemes: ['http', 'https', 'mailto'],
        transformTags: {
            a: sanitizeHtml.simpleTransform('a', { rel: 'noopener noreferrer', target: '_blank' }),
        },
    });
}

function stripHtmlPlain(raw) {
    return String(raw || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function extractHashtags(text) {
    const matches = String(text || '').match(/#([a-zA-Z0-9_]{2,40})/g) || [];
    return [...new Set(matches.map((t) => t.slice(1).toLowerCase()))];
}

function parseJsonSafe(raw, fallback) {
    if (typeof raw === 'object' && raw !== null) return raw;
    try { return JSON.parse(String(raw || '')); } catch { return fallback; }
}

function normalizePublisherText(raw) {
    let s = String(raw || '');
    if (!s.trim()) return '';
    if (/<\/?(p|div|br|h[1-6]|li|ul|ol|strong|em|u|s|a|span)\b/i.test(s)) {
        s = s
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/<\/(p|div|h[1-6]|li)>/gi, '\n')
            .replace(/<[^>]+>/g, '')
            .replace(/&nbsp;/gi, ' ')
            .replace(/&amp;/gi, '&')
            .replace(/&lt;/gi, '<')
            .replace(/&gt;/gi, '>')
            .replace(/&quot;/gi, '"')
            .replace(/&#39;/gi, "'");
    }
    return s.replace(/\n{3,}/g, '\n\n').trim();
}

function parseScheduleDate(raw) {
    const s = String(raw || '').trim();
    if (!s) return null;
    const normalized = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(s) ? `${s.replace(' ', 'T')}Z` : s;
    const dt = new Date(normalized);
    return Number.isNaN(dt.getTime()) ? null : dt;
}

async function computeReactionBreakdown(targetType, targetId) {
    const docs = await Reaction.find({ targetType, targetId }).select('type').lean();
    const breakdown = { like: 0, love: 0, haha: 0, yay: 0, wow: 0, sad: 0, angry: 0 };
    for (const d of docs) {
        const t = String(d.type || 'like');
        if (Object.prototype.hasOwnProperty.call(breakdown, t)) breakdown[t] += 1;
        else breakdown.like += 1;
    }
    return { breakdown, total: docs.length };
}

async function fetchPopulatedSnginePost(req, pid, viewer) {
    if (!isOid(pid)) return null;
    const post = await Post.findById(pid)
        .populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier lastActiveAt')
        .populate({
            path: 'repostOfId',
            populate: { path: 'authorId', select: 'firstName lastName username avatarUrl isVerifiedBadge planTier' },
        })
        .lean();
    if (!post) return null;
    const viewerId = viewer ? String(viewer._id) : null;
    const [myReaction, savedDoc, commentDocs, liveDoc] = await Promise.all([
        viewerId ? Reaction.findOne({ userId: viewerId, targetType: 'post', targetId: post._id }).lean() : Promise.resolve(null),
        viewerId ? SavedPost.findOne({ userId: viewerId, postId: post._id }).lean() : Promise.resolve(null),
        Comment.find({ targetType: 'post', targetId: post._id, parentCommentId: null })
            .populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier')
            .sort({ createdAt: -1 })
            .limit(30)
            .lean(),
        post.type === 'live' ? LiveStream.findOne({ postId: post._id }).lean() : Promise.resolve(null),
    ]);
    const reactionMap = new Map();
    if (myReaction) reactionMap.set(String(post._id), myReaction.type || 'like');
    const savedSet = new Set();
    if (savedDoc) savedSet.add(String(post._id));
    const commentsMap = new Map();
    commentsMap.set(
        String(post._id),
        commentDocs.map((c) => toSngineComment(c, viewerId, req.sngineStickers))
    );
    const liveStreamMap = new Map();
    if (liveDoc) liveStreamMap.set(String(post._id), liveDoc);
    return toSnginePost(post, {
        viewerId,
        viewerLang: req.viewerLang || 'en',
        isAdmin: Boolean(viewer && ['admin', 'super_admin'].includes(viewer.role)),
        reactionMap,
        savedSet,
        commentsMap,
        liveStreamMap,
        stickers: req.sngineStickers || null,
    });
}

function extractPhotoUrls(raw) {
    const parsed = parseJsonSafe(raw, null);
    const urls = [];
    if (Array.isArray(parsed)) {
        for (const item of parsed) {
            const u = typeof item === 'string' ? item : (item && (item.source || item.url));
            if (u) urls.push(u);
        }
    } else if (parsed && typeof parsed === 'object') {
        for (const val of Object.values(parsed)) {
            const u = typeof val === 'string' ? val : (val && (val.source || val.url));
            if (u) urls.push(u);
        }
    } else if (typeof raw === 'string' && raw.trim() && !raw.trim().startsWith('{') && !raw.trim().startsWith('[')) {
        urls.push(raw.trim());
    }
    return urls;
}

async function resolveCategoryName(catVal, domain, fallback = 'General') {
    const raw = String(catVal || '').trim();
    if (!raw || raw.toLowerCase() === 'select category') return fallback;
    if (isOid(raw)) {
        const doc = await SystemCatalog.findById(raw).select('name').lean();
        if (doc && doc.name) return doc.name;
    }
    return raw;
}

async function getDomainCategories(domain) {
    return getCachedCoreData(`cat:${domain}`, 120000, async () => {
        const docs = await SystemCatalog.find({ catalogType: 'category', domain }).sort({ order: 1, name: 1 }).lean();
        return docs.map((c) => formatCategory(c));
    });
}

async function getColoredPatternsList() {
    return getCachedCoreData('colored_patterns_all', 120000, async () => {
        const [mediaDocs, sysDocs] = await Promise.all([
            MediaCatalog.find({ catalogType: 'colored_pattern', active: { $ne: false } }).sort({ order: 1 }).lean().catch(() => []),
            SystemCatalog.find({ catalogType: 'colored_pattern' }).sort({ order: 1 }).lean().catch(() => []),
        ]);
        if (mediaDocs.length) {
            return mediaDocs.map((p) => ({
                pattern_id: String(p._id),
                type: p.patternType || 'color',
                background_image: p.image || '',
                background_color_1: p.backgroundColor1 || '#1d4ed8',
                background_color_2: p.backgroundColor2 || '#7c3aed',
                text_color: p.textColor || '#ffffff',
            }));
        }
        if (sysDocs.length) {
            return sysDocs.map((p) => ({
                pattern_id: String(p._id),
                type: p.meta?.type || 'color',
                background_image: p.meta?.background_image || '',
                background_color_1: p.meta?.background_color_1 || '#1d4ed8',
                background_color_2: p.meta?.background_color_2 || '#7c3aed',
                text_color: p.meta?.text_color || '#ffffff',
            }));
        }
        return DEFAULT_COLORED_PATTERNS;
    });
}

async function getCurrenciesList() {
    return getCachedCoreData('currencies_list', 120000, async () => {
        const docs = await SystemCatalog.find({ catalogType: 'currency', enabled: true }).sort({ order: 1 }).lean();
        if (docs.length) {
            return docs.map((c) => ({
                currency_id: String(c._id),
                name: c.name,
                code: c.code || 'NGN',
                symbol: c.symbol || '₦',
            }));
        }
        return [
            { currency_id: 'NGN', name: 'Nigerian Naira', code: 'NGN', symbol: '₦' },
            { currency_id: 'USD', name: 'US Dollar', code: 'USD', symbol: '$' },
            { currency_id: 'EUR', name: 'Euro', code: 'EUR', symbol: '€' },
            { currency_id: 'GBP', name: 'British Pound', code: 'GBP', symbol: '£' },
            { currency_id: 'KES', name: 'Kenyan Shilling', code: 'KES', symbol: 'KSh' },
            { currency_id: 'GHS', name: 'Ghanaian Cedi', code: 'GHS', symbol: '₵' },
            { currency_id: 'ZAR', name: 'South African Rand', code: 'ZAR', symbol: 'R' },
        ];
    });
}

const PUBLISHER_FEELINGS = [
    { icon: 'happy', action: 'Feeling', text: 'Feeling', placeholder: 'How are you feeling?' },
    { icon: 'listening', action: 'Listening To', text: 'Listening To', placeholder: 'What are you listening to?' },
    { icon: 'watching', action: 'Watching', text: 'Watching', placeholder: 'What are you watching?' },
    { icon: 'playing', action: 'Playing', text: 'Playing', placeholder: 'What are you playing?' },
    { icon: 'eating', action: 'Eating', text: 'Eating', placeholder: 'What are you eating?' },
    { icon: 'drinking', action: 'Drinking', text: 'Drinking', placeholder: 'What are you drinking?' },
    { icon: 'traveling', action: 'Traveling To', text: 'Traveling To', placeholder: 'Where are you traveling?' },
    { icon: 'reading', action: 'Reading', text: 'Reading', placeholder: 'What are you reading?' },
    { icon: 'attending', action: 'Attending', text: 'Attending', placeholder: 'What are you attending?' },
    { icon: 'celebrating', action: 'Celebrating', text: 'Celebrating', placeholder: 'What are you celebrating?' },
    { icon: 'looking', action: 'Looking For', text: 'Looking For', placeholder: 'What are you looking for?' },
];

const PUBLISHER_FEELING_TYPES = [
    { icon: 'happy', action: 'Happy', text: 'Happy' },
    { icon: 'loved', action: 'Loved', text: 'Loved' },
    { icon: 'satisfied', action: 'Satisfied', text: 'Satisfied' },
    { icon: 'strong', action: 'Strong', text: 'Strong' },
    { icon: 'sad', action: 'Sad', text: 'Sad' },
    { icon: 'crazy', action: 'Crazy', text: 'Crazy' },
    { icon: 'tired', action: 'Tired', text: 'Tired' },
    { icon: 'sleepy', action: 'Sleepy', text: 'Sleepy' },
    { icon: 'confused', action: 'Confused', text: 'Confused' },
    { icon: 'worried', action: 'Worried', text: 'Worried' },
    { icon: 'angry', action: 'Angry', text: 'Angry' },
    { icon: 'annoyed', action: 'Annoyed', text: 'Annoyed' },
    { icon: 'shocked', action: 'Shocked', text: 'Shocked' },
    { icon: 'down', action: 'Down', text: 'Down' },
    { icon: 'confounded', action: 'Confounded', text: 'Confounded' },
    { icon: 'amused', action: 'Amused', text: 'Amused' },
    { icon: 'relaxed', action: 'Relaxed', text: 'Relaxed' },
    { icon: 'determined', action: 'Determined', text: 'Determined' },
    { icon: 'blessed', action: 'Blessed', text: 'Blessed' },
    { icon: 'excited', action: 'Excited', text: 'Excited' },
    { icon: 'grateful', action: 'Grateful', text: 'Grateful' },
    { icon: 'proud', action: 'Proud', text: 'Proud' },
];

const DEFAULT_COLORED_PATTERNS = [
    { pattern_id: '1', type: 'color', background_color_1: '#1d4ed8', background_color_2: '#7c3aed', text_color: '#ffffff' },
    { pattern_id: '2', type: 'color', background_color_1: '#ec4899', background_color_2: '#f97316', text_color: '#ffffff' },
    { pattern_id: '3', type: 'color', background_color_1: '#059669', background_color_2: '#0d9488', text_color: '#ffffff' },
    { pattern_id: '4', type: 'color', background_color_1: '#0f172a', background_color_2: '#334155', text_color: '#ffffff' },
    { pattern_id: '5', type: 'color', background_color_1: '#dc2626', background_color_2: '#9333ea', text_color: '#ffffff' },
    { pattern_id: '6', type: 'color', background_color_1: '#f59e0b', background_color_2: '#ef4444', text_color: '#ffffff' },
];

function getShareTarget(body) {
    if (body.page || body.handle === 'page') return { share_to: 'page', share_to_id: String(body.page || body.id || '') };
    if (body.group || body.handle === 'group') return { share_to: 'group', share_to_id: String(body.group || body.id || '') };
    if (body.event || body.handle === 'event') return { share_to: 'event', share_to_id: String(body.event || body.id || '') };
    return { share_to: 'timeline', share_to_id: '' };
}

/**
 * Handles all 24 Sngine includes/ajax/posts/*.php actions:
 * post, publisher, reaction, comment, edit, share, filter, hashtags,
 * lightbox, lightbox-video, scraper, blog, product, job, course,
 * funding, offer, reel, rich_text,
 * who_reacts, who_shares, who_votes, who_donates, who_reviews.
 */
async function handlePostsAjax(req, res) {
    const action = String(req.params.action || '').replace(/\.php$/i, '');
    const body = { ...(req.query || {}), ...(req.body || {}) };
    const viewer = req.user || null;

    try {
        switch (action) {
            case 'post': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Please sign in to post.' });
                const rawHtml = String(body.message || body.text || '');
                const hasRichMarkup = /<(h[1-3]|ul|ol|blockquote|strong|em|u|s|a\s)\b/i.test(rawHtml);
                const message = normalizePublisherText(rawHtml);
                const photosObj = parseJsonSafe(body.photos, {});
                const photoOrder = parseJsonSafe(body.photo_order, null);
                const videoObj = parseJsonSafe(body.video, null);
                const reelObj = parseJsonSafe(body.reel, null);
                const audioObj = parseJsonSafe(body.audio, null);
                const voiceObj = parseJsonSafe(body.voice_notes, null);
                const fileObj = parseJsonSafe(body.file, null);
                const linkObj = parseJsonSafe(body.link, null);
                const gifUrl = String(body.gif || '').trim();
                const albumTitle = String(body.album || '').trim();
                const photoLayout = ['classic', 'columns', 'frame'].includes(String(body.photo_layout || '')) ? String(body.photo_layout) : 'classic';
                const rawPoll = parseJsonSafe(body.poll_options, body.poll_options);
                const pollOptions = Array.isArray(rawPoll)
                    ? rawPoll.map((x) => String(x || '').trim()).filter(Boolean)
                    : [];

                const media = [];
                const photoEntries = [];
                if (photosObj && typeof photosObj === 'object') {
                    const orderedKeys = Array.isArray(photoOrder) && photoOrder.length
                        ? [...photoOrder, ...Object.keys(photosObj).filter((k) => !photoOrder.includes(k))]
                        : Object.keys(photosObj);
                    for (const k of orderedKeys) {
                        const val = photosObj[k];
                        if (!val) continue;
                        const url = typeof val === 'string' ? val : (val && (val.source || val.url));
                        if (url) photoEntries.push({ url, thumbUrl: url, mimeType: 'image/jpeg' });
                    }
                }
                if (gifUrl) {
                    photoEntries.push({ url: gifUrl, thumbUrl: gifUrl, mimeType: 'image/gif' });
                }
                media.push(...photoEntries);

                const videoSource = typeof videoObj === 'string' ? videoObj : (videoObj && (videoObj.source || videoObj.url) ? (videoObj.source || videoObj.url) : '');
                const reelSource = typeof reelObj === 'string' ? reelObj : (reelObj && (reelObj.source || reelObj.url) ? (reelObj.source || reelObj.url) : '');
                if (videoSource) {
                    media.push({
                        url: videoSource,
                        thumbUrl: String(body.video_thumbnail || (videoObj && videoObj.thumbnail) || '').trim(),
                        mimeType: 'video/mp4',
                    });
                }
                if (reelSource) {
                    media.push({
                        url: reelSource,
                        thumbUrl: String(body.reel_thumbnail || (reelObj && reelObj.thumbnail) || '').trim(),
                        mimeType: 'video/mp4',
                    });
                }

                const voiceSource = typeof voiceObj === 'string' ? voiceObj : (voiceObj && voiceObj.source ? voiceObj.source : '');
                const audioSource = (audioObj && (audioObj.source || (typeof audioObj === 'string' ? audioObj : ''))) || voiceSource || '';
                const fileSource = fileObj && (fileObj.source || (typeof fileObj === 'string' ? fileObj : '')) ? (fileObj.source || fileObj) : '';
                const feelingAction = String(body.feeling_action || '').trim();
                const feelingValue = String(body.feeling_value || '').trim();
                const locationText = String(body.location || '').trim();
                const latNum = body.latitude !== undefined && body.latitude !== '' ? Number(body.latitude) : null;
                const lngNum = body.longitude !== undefined && body.longitude !== '' ? Number(body.longitude) : null;

                if (!message && !media.length && pollOptions.length < 2 && !audioSource && !fileSource && !(linkObj && linkObj.source_url) && !feelingValue && !locationText) {
                    return res.json({ error: true, message: 'Please write something or attach media before posting.' });
                }

                // Resolve colored pattern from DB or default palette
                let resolvedColoredPattern = null;
                if (body.colored_pattern && String(body.colored_pattern).trim()) {
                    const pidStr = String(body.colored_pattern).trim();
                    const allPatterns = await getColoredPatternsList().catch(() => DEFAULT_COLORED_PATTERNS);
                    resolvedColoredPattern = allPatterns.find((p) => String(p.pattern_id) === pidStr)
                        || (/^\d+$/.test(pidStr) ? (allPatterns[Number(pidStr) - 1] || DEFAULT_COLORED_PATTERNS[Number(pidStr) - 1]) : null)
                        || null;
                }

                // Determine exact PHP v5.1 post_type
                const mediaKindCount = (photoEntries.length > 0 ? 1 : 0) + (videoSource ? 1 : 0) + (audioSource ? 1 : 0) + (fileSource ? 1 : 0);
                let type = 'text';
                if (reelSource) type = 'reel';
                else if (mediaKindCount > 1) type = 'combo';
                else if (videoSource) type = 'video';
                else if (photoEntries.length && albumTitle) type = 'album';
                else if (photoEntries.length) type = 'photos';
                else if (pollOptions.length >= 2) type = 'poll';
                else if (resolvedColoredPattern) type = 'colored';
                else if (audioSource) type = 'audio';
                else if (fileSource) type = 'file';
                else if (linkObj && linkObj.source_url) type = 'link';
                else if (hasRichMarkup && !media.length) type = 'rich_text';
                else if (locationText && !message) type = 'map';

                const tr = message ? await translateBiDirectional(message).catch(() => ({ detectedLang: 'en', translations: {} })) : { detectedLang: 'en', translations: {} };

                const wantsSchedule = body.is_schedule === 'true' || body.is_schedule === true || body.is_schedule === '1' || body.is_schedule === 'on';
                const parsedSchedDate = wantsSchedule ? parseScheduleDate(body.schedule_date) : null;
                if (wantsSchedule && !parsedSchedDate) {
                    return res.json({ error: true, message: 'Please pick a valid future date and time to schedule your post.' });
                }
                const isScheduledFuture = Boolean(wantsSchedule && parsedSchedDate && parsedSchedDate.getTime() > Date.now());

                const privacyMap = { me: 'only_me', only_me: 'only_me', friends: 'friends', public: 'public' };
                const audience = privacyMap[String(body.privacy || 'public')] || 'public';

                // Parse collaborative users from Tagify JSON
                let collabIds = [];
                if (body.is_collaborative === 'true' || body.is_collaborative === true) {
                    const parsedCollab = parseJsonSafe(body.collaborative_users, []);
                    if (Array.isArray(parsedCollab)) {
                        collabIds = parsedCollab.map((c) => String(c.id || c.user_id || c || '')).filter(isOid);
                    }
                }

                // Resolve video category name if provided
                const videoCategory = body.video_category
                    ? await resolveCategoryName(body.video_category, 'videos', 'general')
                    : 'general';

                const postPageId = (body.handle === 'page' && isOid(body.id))
                    ? body.id
                    : (isOid(body.post_as_page) ? body.post_as_page : null);

                const created = await Post.create({
                    authorId: viewer._id,
                    pageId: postPageId,
                    groupId: body.handle === 'group' && isOid(body.id) ? body.id : null,
                    eventId: body.handle === 'event' && isOid(body.id) ? body.id : null,
                    type,
                    category: videoCategory || 'general',
                    content: message,
                    richTextHtml: type === 'rich_text' ? rawHtml.replace(/<script[\s\S]*?<\/script>/gi, '') : '',
                    detectedLang: tr.detectedLang || 'en',
                    translations: tr.translations || {},
                    hashtags: extractHashtags(message),
                    feelingAction: feelingAction || (feelingValue ? 'Feeling' : ''),
                    feelingActivity: feelingValue,
                    photoLayout,
                    albumTitle,
                    gifUrl,
                    videoWidth: Number((videoObj && videoObj.width) || 0) || 0,
                    videoHeight: Number((videoObj && videoObj.height) || 0) || 0,
                    locationCheckIn: locationText,
                    geo: {
                        ...(viewer.geo || {}),
                        label: locationText || viewer.geo?.label || '',
                        lat: Number.isFinite(latNum) ? latNum : (viewer.geo?.lat ?? null),
                        lng: Number.isFinite(lngNum) ? lngNum : (viewer.geo?.lng ?? null),
                    },
                    audience,
                    media,
                    poll: pollOptions.length >= 2 ? { question: message || 'Poll', options: pollOptions.map((text) => ({ text, votesCount: 0 })), voters: [] } : undefined,
                    coloredPatternId: isOid(body.colored_pattern) ? body.colored_pattern : null,
                    coloredPattern: resolvedColoredPattern,
                    collaborativeUserIds: collabIds,
                    audioMeta: audioSource ? { url: audioSource } : undefined,
                    fileMeta: fileSource ? { url: fileSource, name: (fileObj && fileObj.name) || 'File', size: Number((fileObj && fileObj.size) || 0) } : undefined,
                    linkMeta: linkObj && linkObj.source_url ? { url: linkObj.source_url, host: linkObj.source_host || '', title: linkObj.source_title || '', text: linkObj.source_text || '', thumbnail: linkObj.source_thumbnail || '' } : undefined,
                    isAnonymous: body.is_anonymous === 'true' || body.is_anonymous === 'on' || body.is_anonymous === true,
                    isAdult: body.for_adult === 'true' || body.for_adult === 'on' || body.for_adult === true,
                    tipsEnabled: body.tips_enabled === 'true' || body.tips_enabled === 'on' || body.tips_enabled === true,
                    forSubscriptions: body.for_subscriptions === 'true' || body.for_subscriptions === 'on' || body.for_subscriptions === true,
                    subscriptionsImage: String(body.subscriptions_image || '').trim(),
                    isPaid: body.is_paid === 'true' || body.is_paid === true || Number(body.post_price || 0) > 0,
                    paidPrice: Number(body.post_price || 0),
                    paidText: String(body.paid_text || '').trim(),
                    paidImage: String(body.paid_image || '').trim(),
                    isScheduled: isScheduledFuture,
                    scheduledAt: parsedSchedDate,
                });

                await User.updateOne({ _id: viewer._id }, { $inc: { postsCount: 1 } });
                const sngPost = await fetchPopulatedSnginePost(req, String(created._id), viewer);
                const html = res.renderNovaHtml('__feeds_post.tpl', { post: sngPost, standalone: false });
                if (isScheduledFuture) {
                    return res.json({
                        scheduled: true,
                        post_id: String(created._id),
                        message: 'Your post has been scheduled and will be published automatically. You can view it under Scheduled Posts.',
                    });
                }
                return res.json({ post: html, post_id: String(created._id) });
            }

            case 'reaction': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Please sign in first.' });
                const doAct = String(body.do || '');
                const rawId = String(body.id || '');
                const pid = rawId.includes('_') ? rawId.split('_')[0] : rawId;
                const ALLOWED_RX = ['like', 'love', 'haha', 'yay', 'wow', 'sad', 'angry'];

                if (doAct === 'update_video_size') {
                    return res.json({ ok: true });
                }

                if (!isOid(pid)) return res.json({ error: true, message: 'Invalid ID.' });

                if (doAct === 'react_post' || doAct === 'unreact_post' || doAct === 'react_photo' || doAct === 'unreact_photo') {
                    const rxType = ALLOWED_RX.includes(String(body.reaction || 'like')) ? String(body.reaction || 'like') : 'like';
                    if (doAct === 'unreact_post' || doAct === 'unreact_photo') {
                        await Reaction.deleteOne({ userId: viewer._id, targetType: 'post', targetId: pid });
                    } else {
                        await Reaction.findOneAndUpdate(
                            { userId: viewer._id, targetType: 'post', targetId: pid },
                            { $set: { type: rxType } },
                            { upsert: true }
                        );
                    }
                    const { breakdown, total } = await computeReactionBreakdown('post', pid);
                    await Post.updateOne({ _id: pid }, { $set: { likesCount: total, reactionsBreakdown: breakdown } });
                    const sngPost = await fetchPopulatedSnginePost(req, pid, viewer);
                    const template = sngPost
                        ? res.renderNovaHtml('__feeds_post.reactions_stats.tpl', { post: sngPost })
                        : '<div class="js_post-reactions-stats"></div>';
                    return res.json({
                        ok: true,
                        reactions_count: total,
                        reactions_total_count: total,
                        template,
                    });
                }

                if (doAct === 'save_post') {
                    await SavedPost.updateOne({ userId: viewer._id, postId: pid }, { $setOnInsert: { userId: viewer._id, postId: pid } }, { upsert: true });
                    return res.json({ ok: true, saved: true });
                }
                if (doAct === 'unsave_post') {
                    await SavedPost.deleteOne({ userId: viewer._id, postId: pid });
                    return res.json({ ok: true, saved: false });
                }
                if (doAct === 'hide_post') {
                    await HiddenPost.updateOne({ userId: viewer._id, postId: pid }, { $setOnInsert: { userId: viewer._id, postId: pid } }, { upsert: true });
                    return res.json({ ok: true, hidden: true });
                }
                if (doAct === 'unhide_post') {
                    await HiddenPost.deleteOne({ userId: viewer._id, postId: pid });
                    return res.json({ ok: true, hidden: false });
                }
                if (doAct === 'delete_post') {
                    const isStaff = ['admin', 'super_admin', 'moderator'].includes(viewer.role);
                    const postFilter = isStaff ? { _id: pid } : { _id: pid, authorId: viewer._id };
                    const existingPost = await Post.findOne(postFilter).select('_id listingRef').lean();
                    if (existingPost) {
                        await Post.deleteOne({ _id: existingPost._id });
                        await LiveStream.deleteMany({ postId: existingPost._id }).catch(() => {});
                        if (existingPost.listingRef && existingPost.listingRef.refId) {
                            const refId = existingPost.listingRef.refId;
                            await Promise.all([
                                BlogPost.deleteOne({ _id: refId }).catch(() => {}),
                                JobListing.deleteOne({ _id: refId }).catch(() => {}),
                                CourseListing.deleteOne({ _id: refId }).catch(() => {}),
                                FundingCampaign.deleteOne({ _id: refId }).catch(() => {}),
                                OfferListing.deleteOne({ _id: refId }).catch(() => {}),
                                MarketProduct.deleteOne({ _id: refId }).catch(() => {}),
                            ]);
                        }
                    } else {
                        const sellerFilter = isStaff ? { _id: pid } : { _id: pid, sellerId: viewer._id };
                        await Promise.all([
                            BlogPost.deleteOne(postFilter),
                            JobListing.deleteOne(postFilter),
                            CourseListing.deleteOne(postFilter),
                            FundingCampaign.deleteOne(postFilter),
                            OfferListing.deleteOne(postFilter),
                            MarketProduct.deleteOne(sellerFilter),
                            Post.deleteMany({ 'listingRef.refId': pid }).catch(() => {}),
                        ]);
                    }
                    return res.json({ ok: true, deleted: true, refresh: false });
                }
                if (doAct === 'sold_post' || doAct === 'unsold_post') {
                    const isStaff = ['admin', 'super_admin', 'moderator'].includes(viewer.role);
                    const sellerFilter = isStaff ? { _id: pid } : { _id: pid, sellerId: viewer._id };
                    await MarketProduct.updateOne(sellerFilter, {
                        $set: { status: doAct === 'sold_post' ? 'sold' : 'available' },
                    });
                    return res.json({ ok: true, sold: doAct === 'sold_post' });
                }
                if (doAct === 'closed_post' || doAct === 'unclosed_post') {
                    const isStaff = ['admin', 'super_admin', 'moderator'].includes(viewer.role);
                    const ownerFilter = isStaff ? { _id: pid } : { _id: pid, authorId: viewer._id };
                    const nextAvailable = doAct === 'unclosed_post';
                    await Promise.all([
                        JobListing.updateOne(ownerFilter, { $set: { available: nextAvailable } }),
                        CourseListing.updateOne(ownerFilter, { $set: { available: nextAvailable } }),
                    ]);
                    return res.json({ ok: true, available: nextAvailable });
                }
                if (doAct === 'pin_post' || doAct === 'unpin_post') {
                    await Post.updateOne({ _id: pid, authorId: viewer._id }, { $set: { isPinned: doAct === 'pin_post' } });
                    return res.json({ ok: true });
                }
                if (doAct === 'boost_post' || doAct === 'unboost_post') {
                    const filter = ['admin', 'super_admin', 'moderator'].includes(viewer.role)
                        ? { _id: pid }
                        : { _id: pid, authorId: viewer._id };
                    await Post.updateOne(filter, { $set: { isBoosted: doAct === 'boost_post' } });
                    return res.json({ ok: true, boosted: doAct === 'boost_post' });
                }
                if (doAct === 'disable_comments' || doAct === 'enable_comments') {
                    await Post.updateOne({ _id: pid, authorId: viewer._id }, { $set: { commentsDisabled: doAct === 'disable_comments' } });
                    return res.json({ ok: true });
                }
                if (doAct === 'add_vote' || doAct === 'delete_vote' || doAct === 'change_vote') {
                    // Sngine post.js sends { do: 'add_vote'|'delete_vote'|'change_vote', id: OPTION_ID, checked_id?: OLD_OPTION_ID }
                    let post = await Post.findOne({ 'poll.options._id': pid });
                    let optId = pid;
                    if (!post && body.option_id) {
                        post = await Post.findById(pid);
                        optId = String(body.option_id || body.id_option || '');
                    }
                    if (!post || !post.poll || !post.poll.options) {
                        return res.json({ error: true, message: 'Poll not found.' });
                    }
                    const viewerStr = String(viewer._id);
                    const voters = Array.isArray(post.poll.voters) ? post.poll.voters : [];
                    // Remove any existing vote by this user for this poll (supports change_vote and delete_vote cleanly)
                    for (let i = voters.length - 1; i >= 0; i -= 1) {
                        if (String(voters[i].userId) === viewerStr) {
                            const prevOpt = post.poll.options.id(voters[i].optionId);
                            if (prevOpt && prevOpt.votesCount > 0) prevOpt.votesCount -= 1;
                            voters.splice(i, 1);
                        }
                    }
                    if (doAct !== 'delete_vote') {
                        const targetOpt = post.poll.options.id(optId);
                        if (targetOpt) {
                            targetOpt.votesCount = (targetOpt.votesCount || 0) + 1;
                            voters.push({ userId: viewer._id, optionId: targetOpt._id });
                        }
                    }
                    post.poll.voters = voters;
                    post.markModified('poll');
                    await post.save();
                    const totalVotes = post.poll.options.reduce((sum, o) => sum + (o.votesCount || 0), 0);
                    return res.json({ ok: true, votes: totalVotes });
                }
                if (doAct === 'react_comment' || doAct === 'unreact_comment') {
                    const rxType = ALLOWED_RX.includes(String(body.reaction || 'like')) ? String(body.reaction || 'like') : 'like';
                    if (doAct === 'unreact_comment') {
                        await Reaction.deleteOne({ userId: viewer._id, targetType: 'comment', targetId: pid });
                    } else {
                        await Reaction.findOneAndUpdate(
                            { userId: viewer._id, targetType: 'comment', targetId: pid },
                            { $set: { type: rxType } },
                            { upsert: true }
                        );
                    }
                    const { breakdown, total } = await computeReactionBreakdown('comment', pid);
                    await Comment.updateOne({ _id: pid }, { $set: { likesCount: total } });
                    const commentDoc = await Comment.findById(pid).populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').lean();
                    const fmtComment = commentDoc
                        ? toSngineComment(commentDoc, viewer._id, req.sngineStickers, { breakdown, myReaction: doAct === 'unreact_comment' ? '' : rxType })
                        : null;
                    const template = fmtComment
                        ? res.renderNovaHtml('__feeds_comment.reactions_stats.tpl', { _comment: fmtComment })
                        : '';
                    return res.json({ ok: true, reactions_count: total, template });
                }
                if (doAct === 'delete_comment') {
                    const isStaff = ['admin', 'super_admin', 'moderator'].includes(viewer.role);
                    const cFilter = isStaff ? { _id: pid } : { _id: pid, authorId: viewer._id };
                    const existing = await Comment.findOne(cFilter).select('targetId targetType').lean();
                    if (existing) {
                        await Comment.deleteOne({ _id: pid });
                        if (existing.targetType === 'post') {
                            await Post.updateOne({ _id: existing.targetId, commentsCount: { $gt: 0 } }, { $inc: { commentsCount: -1 } }).catch(() => {});
                        }
                    }
                    return res.json({ ok: true });
                }
                return res.json({ ok: true });
            }

            case 'comment': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Please sign in to comment.' });
                const rawTargetId = String(body.id || body.post_id || '');
                const targetId = rawTargetId.includes('_') ? rawTargetId.split('_')[0] : rawTargetId;
                const message = String(body.message || '').trim();
                const photo = parseJsonSafe(body.photo, null);
                const voiceNote = parseJsonSafe(body.voice_note, null);
                const isReply = body.handle === 'comment';
                if (!isOid(targetId) || (!message && !photo && !voiceNote)) {
                    return res.json({ error: true, message: 'Comment cannot be empty.' });
                }
                const c = await Comment.create({
                    targetType: isReply ? 'comment' : 'post',
                    targetId,
                    authorId: viewer._id,
                    parentCommentId: isReply ? targetId : null,
                    content: message,
                    mediaUrl: (photo && photo.source) ? photo.source : (voiceNote && voiceNote.source ? voiceNote.source : ''),
                });
                if (!isReply) {
                    const postUpdated = await Post.findByIdAndUpdate(targetId, { $inc: { commentsCount: 1 } }).select('authorId').lean();
                    if (postUpdated && String(postUpdated.authorId) !== String(viewer._id)) {
                        await Notification.create({
                            recipientId: postUpdated.authorId,
                            latestActorId: viewer._id,
                            actorIds: [viewer._id],
                            type: 'comment',
                            targetType: 'post',
                            targetId,
                            message: `${viewer.firstName} commented on your post`,
                            actionUrl: `/posts/${targetId}`,
                        }).catch(() => {});
                    } else if (!postUpdated) {
                        const blogDoc = await BlogPost.findById(targetId).select('authorId slug title').lean().catch(() => null);
                        if (blogDoc && String(blogDoc.authorId) !== String(viewer._id)) {
                            await Notification.create({
                                recipientId: blogDoc.authorId,
                                latestActorId: viewer._id,
                                actorIds: [viewer._id],
                                type: 'comment',
                                targetType: 'post',
                                targetId,
                                message: `${viewer.firstName} commented on your blog article`,
                                actionUrl: `/blogs/${blogDoc._id}/${blogDoc.slug}`,
                            }).catch(() => {});
                        }
                    }
                }
                const pop = await Comment.findById(c._id).populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').lean();
                const stickers = (Array.isArray(req.sngineStickers) && req.sngineStickers.length > 0)
                    ? req.sngineStickers
                    : await getStickers();
                const commentObj = toSngineComment(pop, viewer._id, stickers);
                const html = res.renderNovaHtml('__feeds_comment.tpl', { _comment: commentObj, _is_reply: isReply });
                return res.json({ comment: html, comment_id: String(c._id) });
            }

            case 'edit': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                const pid = String(body.id || body.post_id || '');
                const handle = String(body.handle || '');
                const text = String(body.message || body.text || '').trim();
                const isStaff = ['admin', 'super_admin', 'moderator'].includes(viewer.role);
                const ownerFilter = isStaff ? { _id: pid } : { _id: pid, authorId: viewer._id };

                if (handle === 'job' && isOid(pid)) {
                    const title = String(body.title || '').trim();
                    if (!title) return res.json({ error: true, message: 'Please enter a job title.' });
                    const category = await resolveCategoryName(body.category, 'jobs', 'Technology');
                    const questions = [];
                    for (let i = 1; i <= 3; i++) {
                        const qt = String(body[`question_${i}_title`] || '').trim();
                        if (qt) {
                            questions.push({
                                type: String(body[`question_${i}_type`] || 'free_text'),
                                title: qt,
                                choices: String(body[`question_${i}_choices`] || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
                            });
                        }
                    }
                    const upd = {
                        title,
                        description: String(body.description || '').trim(),
                        category,
                        location: String(body.location || '').trim(),
                        salaryMinimum: Math.max(0, Number(body.salary_minimum || 0)),
                        salaryMaximum: Math.max(0, Number(body.salary_maximum || 0)),
                        paySalaryPer: body.pay_salary_per || 'per_month',
                        jobType: body.type || 'full_time',
                        questions,
                    };
                    if (body.cover_image) upd.coverImage = String(body.cover_image);
                    await JobListing.updateOne(ownerFilter, { $set: upd });
                    await Post.updateMany({ 'listingRef.refId': pid }, { $set: { content: `${title}\n${upd.description}`.trim() } }).catch(() => {});
                    return res.json({ callback: 'window.location.reload();' });
                }
                if (handle === 'course' && isOid(pid)) {
                    const title = String(body.title || '').trim();
                    if (!title) return res.json({ error: true, message: 'Please enter a course title.' });
                    const category = await resolveCategoryName(body.category, 'courses', 'Technology');
                    const upd = {
                        title,
                        description: String(body.description || '').trim(),
                        category,
                        location: String(body.location || '').trim(),
                        fees: Math.max(0, Number(body.fees || 0)),
                    };
                    if (body.start_date) upd.startDate = new Date(body.start_date);
                    if (body.end_date) upd.endDate = new Date(body.end_date);
                    if (body.cover_image) upd.coverImage = String(body.cover_image);
                    await CourseListing.updateOne(ownerFilter, { $set: upd });
                    await Post.updateMany({ 'listingRef.refId': pid }, { $set: { content: `${title}\n${upd.description}`.trim() } }).catch(() => {});
                    return res.json({ callback: 'window.location.reload();' });
                }
                if (handle === 'offer' && isOid(pid)) {
                    const title = String(body.title || '').trim();
                    if (!title) return res.json({ error: true, message: 'Please enter the offer title.' });
                    const category = await resolveCategoryName(body.category, 'offers', 'General');
                    const upd = {
                        title,
                        description: String(body.description || '').trim(),
                        category,
                        discountType: body.discount_type || 'discount_percent',
                        discountPercent: Number(body.discount_percent || 0),
                        discountAmount: Number(body.discount_amount || 0),
                        buyX: Number(body.buy_x || 0),
                        getY: Number(body.get_y || 0),
                        spendX: Number(body.spend_x || 0),
                        amountY: Number(body.amount_y || 0),
                        price: Number(body.price || 0),
                    };
                    if (body.end_date) upd.endDate = new Date(body.end_date);
                    if (body.thumbnail) upd.thumbnail = String(body.thumbnail);
                    await OfferListing.updateOne(ownerFilter, { $set: upd });
                    await Post.updateMany({ 'listingRef.refId': pid }, { $set: { content: `${title}\n${upd.description}`.trim() } }).catch(() => {});
                    return res.json({ callback: 'window.location.reload();' });
                }
                if (handle === 'funding' && isOid(pid)) {
                    const title = String(body.title || '').trim();
                    const amount = Number(body.amount || 0);
                    if (!title || amount <= 0) return res.json({ error: true, message: 'Please enter a valid title and target amount.' });
                    const category = await resolveCategoryName(body.category, 'funding', 'Community');
                    const upd = {
                        title,
                        description: String(body.description || '').trim(),
                        category,
                        amount,
                    };
                    if (body.cover_image) upd.coverImage = String(body.cover_image);
                    await FundingCampaign.updateOne(ownerFilter, { $set: upd });
                    await Post.updateMany({ 'listingRef.refId': pid }, { $set: { content: `${title}\n${upd.description}`.trim() } }).catch(() => {});
                    return res.json({ callback: 'window.location.reload();' });
                }
                if (handle === 'product' && isOid(pid)) {
                    const name = String(body.name || '').trim();
                    if (!name) return res.json({ error: true, message: 'Please enter a product name.' });
                    const category = await resolveCategoryName(body.category, 'market', 'General');
                    const sellerFilter = isStaff ? { _id: pid } : { _id: pid, sellerId: viewer._id };
                    const upd = {
                        name,
                        description: String(body.message || body.description || '').trim(),
                        price: Math.max(0, Number(body.price || 0)),
                        quantity: Math.max(1, Number(body.quantity || 1)),
                        category,
                        condition: body.status === 'old' || body.status === 'used' ? 'used' : 'new',
                        location: String(body.location || '').trim(),
                        isDigital: body.is_digital === 'on' || body.is_digital === 'true' || body.is_digital === '1',
                        digitalUrl: String(body.product_url || ''),
                        digitalFile: String(body.product_file || ''),
                    };
                    await MarketProduct.updateOne(sellerFilter, { $set: upd });
                    await Post.updateMany({ 'listingRef.refId': pid }, { $set: { content: `${name}\n${upd.description}`.trim() } }).catch(() => {});
                    return res.json({ callback: 'window.location.reload();' });
                }

                if (body.do === 'edit_post' && isOid(pid)) {
                    await Post.updateOne(ownerFilter, { $set: { content: text, hashtags: extractHashtags(text) } });
                    const decoded = decodeStickersInHtml(text, { stickers: req.sngineStickers || null, linkifyHashtags: true });
                    return res.json({ post: decoded, text_plain: text });
                }
                if (body.do === 'edit_comment' && isOid(pid)) {
                    await Comment.updateOne(ownerFilter, { $set: { content: text } });
                    const decoded = decodeStickersInHtml(text, { stickers: req.sngineStickers || null });
                    return res.json({ comment: decoded, text_plain: text });
                }
                if (body.do === 'edit_privacy' && isOid(pid)) {
                    await Post.updateOne(ownerFilter, { $set: { audience: body.privacy || 'public' } });
                    return res.json({ ok: true });
                }
                return res.json({ ok: true });
            }

            case 'share': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Please sign in to share posts.' });
                const pid = String(body.post_id || body.id || '');
                const baseOrigin = `${req.protocol}://${req.get('host')}`;
                if (body.do === 'publish' && isOid(pid)) {
                    const caption = normalizePublisherText(body.message || '');
                    const shareTo = String(body.share_to || 'timeline');
                    let pageId = null;
                    let groupId = null;
                    let eventId = null;
                    if (shareTo === 'page' && isOid(body.page)) pageId = body.page;
                    else if (shareTo === 'group' && isOid(body.group)) groupId = body.group;
                    else if (shareTo === 'event' && isOid(body.event)) eventId = body.event;

                    const created = await Post.create({
                        authorId: viewer._id,
                        pageId,
                        groupId,
                        eventId,
                        type: 'shared',
                        content: caption,
                        repostOfId: pid,
                        audience: 'public',
                    });
                    await Post.updateOne({ _id: pid }, { $inc: { sharesCount: 1 } });
                    await User.updateOne({ _id: viewer._id }, { $inc: { postsCount: 1 } });
                    return res.json({
                        success: true,
                        post_id: String(created._id),
                        callback: `modal('#modal-success', { title: __['Success'] || 'Success', message: __['Your post has been shared!'] || 'Your post has been shared!' });`,
                    });
                }
                const [post, myPages, myGroups, myEvents] = await Promise.all([
                    isOid(pid) ? Post.findById(pid).populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').lean() : null,
                    Page.find({ ownerId: viewer._id }).limit(20).lean(),
                    Group.find({ $or: [{ creatorId: viewer._id }, { members: viewer._id }] }).limit(20).lean(),
                    Event.find({ $or: [{ creatorId: viewer._id }, { attendees: viewer._id }] }).limit(20).lean(),
                ]);
                const sngPost = post
                    ? {
                        ...toSnginePost(post, { viewerId: String(viewer._id), viewerLang: req.viewerLang || 'en', stickers: req.sngineStickers || null }),
                        share_link: `${baseOrigin}/posts/${String(post._id)}`,
                    }
                    : { post_id: pid, share_link: `${baseOrigin}/posts/${pid}` };
                const pagesList = myPages.map((p) => ({ page_id: String(p._id), page_title: p.displayName || p.pageName || p.name }));
                const groupsList = myGroups.map((g) => ({ group_id: String(g._id), group_title: g.name }));
                const eventsList = myEvents.map((e) => ({ event_id: String(e._id), event_title: e.title }));
                const modalHtml = res.renderNovaHtml('ajax.share.publisher.tpl', {
                    post: sngPost,
                    pages: pagesList.length ? pagesList : null,
                    groups: groupsList.length ? groupsList : null,
                    events: eventsList.length ? eventsList : null,
                });
                return res.json({ modal: modalHtml });
            }

            case 'filter': {
                const posts = await getNewsfeedPosts(req, {
                    view: body.get || 'newsfeed',
                    filterType: body.filter || 'all',
                    country: body.country || '',
                    authorId: body.id && body.get === 'posts_profile' ? body.id : null,
                    pageId: body.id && body.get === 'posts_page' ? body.id : null,
                    groupId: body.id && body.get === 'posts_group' ? body.id : null,
                    eventId: body.id && body.get === 'posts_event' ? body.id : null,
                });
                const html = posts.map((post) => res.renderNovaHtml('__feeds_post.tpl', { post, standalone: false })).join('\n');
                return res.json({ posts: html });
            }

            case 'hashtags': {
                const q = String(body.query || body.term || '').replace(/^#/, '').toLowerCase();
                const posts = await Post.find(q ? { hashtags: { $regex: `^${q}` } } : { hashtags: { $exists: true, $ne: [] } }).select('hashtags').limit(50).lean();
                const set = new Set();
                for (const p of posts) for (const h of p.hashtags || []) if (!q || h.startsWith(q)) set.add(h);
                return res.json({ hashtags: [...set].slice(0, 10) });
            }

            case 'lightbox':
            case 'lightbox-video': {
                const rawId = String(body.post_id || body.id || '');
                const pid = rawId.split('_')[0];
                let sngPost = await fetchPopulatedSnginePost(req, pid, viewer);
                if (action === 'lightbox-video') {
                    if (!sngPost) return res.json({ error: true, message: 'Video post not found.' });
                    const player = res.renderNovaHtml('__video_player.tpl', { post: sngPost });
                    const lightbox = res.renderNovaHtml('ajax.lightbox-video.tpl', { post: sngPost });
                    return res.json({
                        player,
                        download: (sngPost.video && sngPost.video.source) || `/posts/${sngPost.post_id}`,
                        lightbox,
                    });
                }
                // Profile picture lightbox sends user._id as data-id; resolve their profile_picture post or synthesize full user details
                if (!sngPost && isOid(pid)) {
                    const uDoc = await User.findById(pid)
                        .select('firstName lastName username avatarUrl coverUrl bio headline designation location country geo.country isVerifiedBadge emailVerified planTier role isFounder isTrusted lastActiveAt createdAt')
                        .lean()
                        .catch(() => null);
                    if (uDoc) {
                        const picPost = await Post.findOne({ authorId: uDoc._id, type: 'profile_picture' }).sort({ createdAt: -1 }).select('_id').lean().catch(() => null);
                        if (picPost) {
                            sngPost = await fetchPopulatedSnginePost(req, String(picPost._id), viewer);
                        }
                        if (!sngPost) {
                            const { resolveUserBadges } = require('../../services/sngineCoreService');
                            const ub = resolveUserBadges(uDoc);
                            const fullName = [uDoc.firstName, uDoc.lastName].filter(Boolean).join(' ') || uDoc.username || 'Member';
                            const avatar = body.image || uDoc.avatarUrl || '/images/avatar/placeholder.jpg';
                            const bioText = [uDoc.headline || uDoc.designation, uDoc.bio].filter(Boolean).join(' · ');
                            sngPost = {
                                post_id: String(uDoc._id),
                                user_id: String(uDoc._id),
                                author_id: String(uDoc._id),
                                user_type: 'user',
                                post_type: 'profile_picture',
                                post_author_name: fullName,
                                post_author_url: `/${uDoc.username}`,
                                post_author_picture: avatar,
                                post_author_verified: ub.isVerified,
                                post_author_country_name: ub.country.name,
                                post_author_country_flag: ub.country.flag,
                                post_author_admin: ub.isAdmin,
                                post_author_moderator: ub.isModerator,
                                post_author_founder: ub.isFounder,
                                post_author_trusted: ub.isTrusted,
                                user_subscribed: ub.isPro,
                                package_name: ub.packageName,
                                post_author_online: Boolean(uDoc.lastActiveAt && (Date.now() - new Date(uDoc.lastActiveAt).getTime()) < 600000),
                                location: uDoc.location || uDoc.country || (uDoc.geo && uDoc.geo.country) || '',
                                privacy: 'public',
                                time: uDoc.createdAt ? new Date(uDoc.createdAt).toISOString() : new Date().toISOString(),
                                text: bioText,
                                text_plain: bioText,
                                photos: [{ photo_id: String(uDoc._id), source: avatar }],
                                reactions: {},
                                reactions_total_count: 0,
                                reactions_total_count_formatted: '0',
                                i_react: false,
                                i_reaction: '',
                                comments: 0,
                                comments_formatted: '0',
                                shares: 0,
                                shares_formatted: '0',
                                post_comments: [],
                            };
                        }
                    }
                }
                const photoObj = (sngPost && sngPost.photos && sngPost.photos[0])
                    ? {
                        ...sngPost.photos[0],
                        post: sngPost,
                        is_single: true,
                        reactions: sngPost.reactions,
                        reactions_total_count: sngPost.reactions_total_count,
                        reactions_total_count_formatted: sngPost.reactions_total_count_formatted,
                        i_react: sngPost.i_react,
                        i_reaction: sngPost.i_reaction,
                        comments: sngPost.comments,
                        comments_formatted: sngPost.comments_formatted,
                        photo_comments: sngPost.post_comments,
                    }
                    : {
                        photo_id: rawId || pid,
                        source: body.image || '',
                        post: sngPost || {},
                        is_single: true,
                        reactions: {},
                        reactions_total_count: 0,
                        reactions_total_count_formatted: '0',
                        comments: 0,
                        comments_formatted: '0',
                        photo_comments: [],
                    };
                const html = res.renderNovaHtml('ajax.lightbox.tpl', {
                    post: sngPost || {},
                    photo: photoObj,
                    is_single: true,
                });
                return res.json({ lightbox: html });
            }

            case 'publisher': {
                if (!viewer) {
                    return res.json({ callback: "modal('#modal-login');" });
                }
                const viewerFullName = [viewer.firstName, viewer.lastName].filter(Boolean).join(' ') || viewer.username || 'Member';
                const viewerAvatar = viewer.avatarUrl || '/images/avatar/placeholder.jpg';
                const handle = ['me', 'user', 'page', 'group', 'event'].includes(String(body.handle || 'me'))
                    ? String(body.handle || 'me')
                    : 'me';
                const targetId = isOid(body.id) ? String(body.id) : '';
                const mode = String(body.mode || '');

                let node = {
                    handle,
                    id: targetId,
                    name: viewerFullName,
                    avatar: viewerAvatar,
                    target: '',
                    privacy: handle === 'me',
                    post_as_page: false,
                    page_id: '',
                    can_monetize_content: true,
                    monetization_enabled: false,
                    monetization_plans: [],
                };

                if (handle === 'user' && targetId) {
                    const targetUser = await User.findById(targetId).select('firstName lastName username').lean();
                    if (targetUser) {
                        node.target = [targetUser.firstName, targetUser.lastName].filter(Boolean).join(' ') || targetUser.username;
                    }
                } else if (handle === 'page' && targetId) {
                    const targetPage = await Page.findById(targetId).select('displayName pageName name avatarUrl').lean();
                    if (targetPage) {
                        node.name = targetPage.displayName || targetPage.pageName || targetPage.name || viewerFullName;
                        node.avatar = targetPage.avatarUrl || viewerAvatar;
                        node.post_as_page = true;
                        node.page_id = targetId;
                    }
                } else if (handle === 'group' && targetId) {
                    const targetGroup = await Group.findById(targetId).select('name').lean();
                    if (targetGroup) node.target = targetGroup.name || '';
                } else if (handle === 'event' && targetId) {
                    const targetEvent = await Event.findById(targetId).select('title').lean();
                    if (targetEvent) node.target = targetEvent.title || '';
                }

                const [videoCats, coloredPatterns] = await Promise.all([
                    getDomainCategories('videos').catch(() => []),
                    getColoredPatternsList().catch(() => DEFAULT_COLORED_PATTERNS),
                ]);

                const isEdit = body.do === 'edit' && isOid(body.id);
                let editPost = null;
                if (isEdit) {
                    editPost = await fetchPopulatedSnginePost(req, String(body.id), viewer);
                }

                const html = res.renderNovaHtml('ajax.posts.publisher.tpl', {
                    publisher_edit: Boolean(isEdit),
                    publisher_node: node,
                    publisher_mode: mode,
                    url: body.url || '',
                    feelings: PUBLISHER_FEELINGS,
                    feelings_types: PUBLISHER_FEELING_TYPES,
                    colored_patterns: coloredPatterns,
                    videos_categories: videoCats,
                });

                let callback = "modal_content(response.publisher, true); quill_publisher(); if ($('#publisher-wapper').length > 0) { $('#publisher-wapper').data('publisher-detached', $('#publisher-wapper').contents().detach()); } $('.publisher textarea').trigger('click');";
                if (isEdit && editPost) {
                    callback = "modal_content(response.publisher, true); quill_publisher(); if ($('#publisher-wapper').length > 0) { $('#publisher-wapper').data('publisher-detached', $('#publisher-wapper').contents().detach()); } if (typeof publisher_edit_hydrate === 'function') { publisher_edit_hydrate(response.post); }";
                    return res.json({ publisher: html, post: editPost, callback });
                }
                if (mode === 'feelings') {
                    callback += " $('.publisher .js_publisher-feelings').trigger('click');";
                } else if (mode === 'location') {
                    callback += " $('.publisher .js_publisher-tab[data-tab=\"location\"]').trigger('click');";
                } else if (mode === 'poll') {
                    callback += " $('.publisher .js_publisher-tab[data-tab=\"poll\"]').trigger('click');";
                } else if (mode === 'colored') {
                    callback += " $('.publisher .js_publisher-tab[data-tab=\"colored\"]').trigger('click');";
                } else if (mode === 'photos') {
                    callback += " setTimeout(function(){ var inp = $('#modal .publisher .js_publisher-tab[data-tab=\"photos\"] input[type=\"file\"]'); if (inp.length) inp[0].click(); }, 180);";
                } else if (mode === 'video') {
                    callback += " setTimeout(function(){ var inp = $('#modal .publisher .js_publisher-tab[data-tab=\"video\"] input[type=\"file\"]'); if (inp.length) inp[0].click(); }, 180);";
                }
                return res.json({ publisher: html, modal: html, callback });
            }

            case 'product': {
                if (body.do === 'publish' && viewer) {
                    const prodObj = parseJsonSafe(body.product, body);
                    const name = String(prodObj.name || body.name || '').trim();
                    if (!name) return res.json({ error: true, message: 'Please enter a product name.' });
                    const category = await resolveCategoryName(prodObj.category || body.category, 'market', 'General');
                    const photos = extractPhotoUrls(body.photos || prodObj.photos);
                    const targetShare = getShareTarget(body);
                    const p = await MarketProduct.create({
                        sellerId: viewer._id,
                        pageId: targetShare.share_to === 'page' && isOid(targetShare.share_to_id) ? targetShare.share_to_id : null,
                        name,
                        description: String(body.message || prodObj.message || body.description || '').trim(),
                        price: Math.max(0, Number(prodObj.price ?? body.price ?? 0)),
                        quantity: Math.max(1, Number(prodObj.quantity ?? body.quantity ?? 1)),
                        category,
                        condition: prodObj.status === 'old' || prodObj.status === 'used' ? 'used' : 'new',
                        status: 'available',
                        location: String(prodObj.location || body.location || viewer.location || 'Lagos, Nigeria').trim(),
                        photos: photos.length ? photos : ['/images/post/3by2/02.jpg'],
                        isDigital: Boolean(Number(prodObj.is_digital) === 1 || prodObj.is_digital === 'on' || prodObj.is_digital === 'true'),
                        digitalUrl: String(prodObj.product_url || ''),
                        digitalFile: String(prodObj.product_file || ''),
                    });
                    const feedPost = await Post.create({
                        authorId: viewer._id,
                        pageId: targetShare.share_to === 'page' && isOid(targetShare.share_to_id) ? targetShare.share_to_id : null,
                        groupId: targetShare.share_to === 'group' && isOid(targetShare.share_to_id) ? targetShare.share_to_id : null,
                        eventId: targetShare.share_to === 'event' && isOid(targetShare.share_to_id) ? targetShare.share_to_id : null,
                        type: 'product',
                        content: `${p.name}${p.description ? '\n' + p.description : ''}`,
                        locationCheckIn: p.location,
                        geo: viewer.geo || {},
                        audience: 'public',
                        listingRef: { kind: 'product', refId: p._id },
                    }).catch(() => null);
                    if (feedPost) {
                        await MarketProduct.updateOne({ _id: p._id }, { $set: { postId: feedPost._id } }).catch(() => {});
                    }
                    return res.json({ callback: `window.location.href = "/posts/${p._id}";`, product_id: String(p._id) });
                }
                if (body.do === 'edit' && viewer && isOid(body.post_id || body.id)) {
                    const prod = await MarketProduct.findById(body.post_id || body.id).populate('sellerId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').lean();
                    const market_categories = await getDomainCategories('market');
                    const isStaff = ['admin', 'super_admin', 'moderator'].includes(viewer.role);
                    const formatted = prod ? formatProductAsSnginePost(prod, String(viewer._id), isStaff) : { product: {} };
                    const matchedCat = market_categories.find((c) => c.category_name.toLowerCase() === String(prod?.category || '').toLowerCase());
                    if (matchedCat && formatted.product) formatted.product.category_id = matchedCat.category_id;
                    return res.json({
                        modal: res.renderNovaHtml('ajax.product.editor.tpl', {
                            post: formatted,
                            market_categories,
                        }),
                    });
                }
                // do === 'create' (or GET) -> render publisher modal!
                const market_categories = await getDomainCategories('market');
                const modal = res.renderNovaHtml('ajax.product.publisher.tpl', {
                    market_categories,
                    ...getShareTarget(body),
                });
                return res.json({ modal });
            }

            case 'job': {
                if (body.do === 'publish' && viewer) {
                    const title = String(body.title || '').trim();
                    if (!title) return res.json({ error: true, message: 'Please enter a job title.' });
                    const category = await resolveCategoryName(body.category, 'jobs', 'Technology');
                    const questions = [];
                    for (let i = 1; i <= 3; i++) {
                        const qt = String(body[`question_${i}_title`] || '').trim();
                        if (qt) {
                            questions.push({
                                type: String(body[`question_${i}_type`] || 'free_text'),
                                title: qt,
                                choices: String(body[`question_${i}_choices`] || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
                            });
                        }
                    }
                    const targetShare = getShareTarget(body);
                    const j = await JobListing.create({
                        authorId: viewer._id,
                        pageId: targetShare.share_to === 'page' && isOid(targetShare.share_to_id) ? targetShare.share_to_id : null,
                        title,
                        description: String(body.description || '').trim(),
                        category,
                        location: String(body.location || viewer.location || 'Lagos, Nigeria').trim(),
                        salaryMinimum: Math.max(0, Number(body.salary_minimum || 0)),
                        salaryMaximum: Math.max(0, Number(body.salary_maximum || 0)),
                        paySalaryPer: body.pay_salary_per || 'per_month',
                        jobType: body.type || 'full_time',
                        coverImage: String(body.cover_image || body.cover || '/images/post/3by2/01.jpg'),
                        questions,
                    });
                    const feedPost = await Post.create({
                        authorId: viewer._id,
                        pageId: targetShare.share_to === 'page' && isOid(targetShare.share_to_id) ? targetShare.share_to_id : null,
                        groupId: targetShare.share_to === 'group' && isOid(targetShare.share_to_id) ? targetShare.share_to_id : null,
                        eventId: targetShare.share_to === 'event' && isOid(targetShare.share_to_id) ? targetShare.share_to_id : null,
                        type: 'job',
                        content: `${j.title}${j.description ? '\n' + j.description : ''}`,
                        locationCheckIn: j.location,
                        geo: viewer.geo || {},
                        audience: 'public',
                        listingRef: { kind: 'job', refId: j._id },
                    }).catch(() => null);
                    if (feedPost) {
                        await JobListing.updateOne({ _id: j._id }, { $set: { postId: feedPost._id } }).catch(() => {});
                    }
                    return res.json({ callback: `window.location.href = "/posts/${j._id}";`, job_id: String(j._id) });
                }
                if (body.do === 'edit' && viewer && isOid(body.post_id || body.id)) {
                    const [job, jobs_categories, currencies] = await Promise.all([
                        JobListing.findById(body.post_id || body.id).populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').lean(),
                        getDomainCategories('jobs'),
                        getCurrenciesList(),
                    ]);
                    const isStaff = ['admin', 'super_admin', 'moderator'].includes(viewer.role);
                    const formatted = job ? formatJobAsSnginePost(job, String(viewer._id), isStaff) : { job: {} };
                    const matchedCat = jobs_categories.find((c) => c.category_name.toLowerCase() === String(job?.category || '').toLowerCase());
                    if (matchedCat && formatted.job) formatted.job.category_id = matchedCat.category_id;
                    return res.json({
                        modal: res.renderNovaHtml('ajax.job.editor.tpl', {
                            post: formatted,
                            jobs_categories,
                            currencies,
                        }),
                    });
                }
                if (body.do === 'apply' && viewer && isOid(body.post_id || body.id)) {
                    const answers = [body.question_1_answer, body.question_2_answer, body.question_3_answer]
                        .map((a) => String(a || '').trim());
                    const workDescParts = [String(body.work_description || '').trim()];
                    if (body.work_from || body.work_to || body.work_now) {
                        workDescParts.unshift(`[${body.work_from || ''} - ${body.work_now ? 'Present' : (body.work_to || '')}]`);
                    }
                    const jobDoc = await JobListing.findByIdAndUpdate(
                        body.post_id || body.id,
                        {
                            $push: {
                                applications: {
                                    userId: viewer._id,
                                    name: body.name || viewer.fullName || `${viewer.firstName} ${viewer.lastName}`.trim(),
                                    email: body.email || viewer.email,
                                    phone: body.phone || '',
                                    location: body.location || viewer.location || '',
                                    workPlace: body.work_place || '',
                                    workPosition: body.work_position || '',
                                    workDescription: workDescParts.filter(Boolean).join(' '),
                                    answers,
                                    cvUrl: String(body.cv || ''),
                                },
                            },
                        },
                        { new: true }
                    ).select('authorId title').lean();
                    if (jobDoc && String(jobDoc.authorId) !== String(viewer._id)) {
                        await Notification.create({
                            recipientId: jobDoc.authorId,
                            latestActorId: viewer._id,
                            actorIds: [viewer._id],
                            type: 'celebration',
                            message: `${viewer.firstName || viewer.username} applied for your job: ${jobDoc.title}`,
                            actionUrl: `/posts/${jobDoc._id}`,
                        }).catch(() => {});
                    }
                    return res.json({ success: true, message: 'Application submitted successfully!' });
                }
                if (body.do === 'application' && isOid(body.post_id || body.id)) {
                    const job = await JobListing.findById(body.post_id || body.id).lean();
                    return res.json({
                        modal: res.renderNovaHtml('ajax.job.apply.tpl', {
                            post: {
                                post_id: String(job?._id || body.post_id || body.id),
                                job: job ? {
                                    title: job.title,
                                    location: job.location,
                                    question_1_type: job.questions?.[0]?.type || 'free_text',
                                    question_1_title: job.questions?.[0]?.title || '',
                                    question_1_choices: job.questions?.[0]?.choices || [],
                                    question_2_type: job.questions?.[1]?.type || 'free_text',
                                    question_2_title: job.questions?.[1]?.title || '',
                                    question_2_choices: job.questions?.[1]?.choices || [],
                                    question_3_type: job.questions?.[2]?.type || 'free_text',
                                    question_3_title: job.questions?.[2]?.title || '',
                                    question_3_choices: job.questions?.[2]?.choices || [],
                                } : {},
                            },
                        }),
                    });
                }
                if (body.do === 'candidates' && isOid(body.post_id || body.id)) {
                    const job = await JobListing.findById(body.post_id || body.id)
                        .populate('applications.userId', 'firstName lastName username avatarUrl')
                        .lean();
                    const mapped = (job?.applications || []).map((a) => {
                        const u = a.userId && typeof a.userId === 'object' ? a.userId : {};
                        return {
                            candidate_id: String(a._id),
                            user_id: u._id ? String(u._id) : String(a.userId || ''),
                            user_name: u.username || '',
                            user_firstname: u.firstName || '',
                            user_lastname: u.lastName || '',
                            user_picture: u.avatarUrl || '/images/avatar/placeholder.jpg',
                            name: a.name || [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username || 'Applicant',
                            email: a.email || '',
                            phone: a.phone || '',
                            location: a.location || '',
                            cv: a.cvUrl || '',
                            work_place: a.workPlace || '',
                            work_position: a.workPosition || '',
                            work_from: '',
                            work_to: '',
                            work_now: false,
                            work_description: a.workDescription || '',
                            question_1_title: job?.questions?.[0]?.title || '',
                            question_1_answer: a.answers?.[0] || '',
                            question_2_title: job?.questions?.[1]?.title || '',
                            question_2_answer: a.answers?.[1] || '',
                            question_3_title: job?.questions?.[2]?.title || '',
                            question_3_answer: a.answers?.[2] || '',
                            applied_time: a.appliedAt ? new Date(a.appliedAt).toISOString() : '',
                        };
                    });
                    return res.json({
                        modal: res.renderNovaHtml('ajax.job.candidates.tpl', {
                            post_id: String(job?._id || ''),
                            candidates: mapped.length ? mapped : null,
                            candidates_count: mapped.length,
                        }),
                    });
                }
                // do === 'create' -> render modal!
                const [jobs_categories, currencies] = await Promise.all([
                    getDomainCategories('jobs'),
                    getCurrenciesList(),
                ]);
                return res.json({
                    modal: res.renderNovaHtml('ajax.job.publisher.tpl', {
                        jobs_categories,
                        currencies,
                        ...getShareTarget(body),
                    }),
                });
            }

            case 'course': {
                if (body.do === 'publish' && viewer) {
                    const title = String(body.title || '').trim();
                    if (!title) return res.json({ error: true, message: 'Please enter a course title.' });
                    const category = await resolveCategoryName(body.category, 'courses', 'Technology');
                    const targetShare = getShareTarget(body);
                    const c = await CourseListing.create({
                        authorId: viewer._id,
                        pageId: targetShare.share_to === 'page' && isOid(targetShare.share_to_id) ? targetShare.share_to_id : null,
                        title,
                        description: String(body.description || '').trim(),
                        category,
                        location: String(body.location || viewer.location || 'Online / Lagos, Nigeria').trim(),
                        fees: Math.max(0, Number(body.fees || 0)),
                        startDate: body.start_date ? new Date(body.start_date) : undefined,
                        endDate: body.end_date ? new Date(body.end_date) : undefined,
                        coverImage: String(body.cover_image || body.cover || '/images/post/3by2/02.jpg'),
                    });
                    const feedPost = await Post.create({
                        authorId: viewer._id,
                        pageId: targetShare.share_to === 'page' && isOid(targetShare.share_to_id) ? targetShare.share_to_id : null,
                        groupId: targetShare.share_to === 'group' && isOid(targetShare.share_to_id) ? targetShare.share_to_id : null,
                        eventId: targetShare.share_to === 'event' && isOid(targetShare.share_to_id) ? targetShare.share_to_id : null,
                        type: 'course',
                        content: `${c.title}${c.description ? '\n' + c.description : ''}`,
                        locationCheckIn: c.location,
                        geo: viewer.geo || {},
                        audience: 'public',
                        listingRef: { kind: 'course', refId: c._id },
                    }).catch(() => null);
                    if (feedPost) {
                        await CourseListing.updateOne({ _id: c._id }, { $set: { postId: feedPost._id } }).catch(() => {});
                    }
                    return res.json({ callback: `window.location.href = "/posts/${c._id}";`, course_id: String(c._id) });
                }
                if (body.do === 'edit' && viewer && isOid(body.post_id || body.id)) {
                    const [course, courses_categories, currencies] = await Promise.all([
                        CourseListing.findById(body.post_id || body.id).populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').lean(),
                        getDomainCategories('courses'),
                        getCurrenciesList(),
                    ]);
                    const isStaff = ['admin', 'super_admin', 'moderator'].includes(viewer.role);
                    const formatted = course ? formatCourseAsSnginePost(course, String(viewer._id), isStaff) : { course: {} };
                    const matchedCat = courses_categories.find((c) => c.category_name.toLowerCase() === String(course?.category || '').toLowerCase());
                    if (matchedCat && formatted.course) formatted.course.category_id = matchedCat.category_id;
                    return res.json({
                        modal: res.renderNovaHtml('ajax.course.editor.tpl', {
                            post: formatted,
                            courses_categories,
                            currencies,
                        }),
                    });
                }
                if (body.do === 'candidates' && isOid(body.post_id || body.id)) {
                    const course = await CourseListing.findById(body.post_id || body.id)
                        .populate('applications.userId', 'firstName lastName username avatarUrl')
                        .lean();
                    const mapped = (course?.applications || []).map((a) => {
                        const u = a.userId && typeof a.userId === 'object' ? a.userId : {};
                        return {
                            candidate_id: String(a._id),
                            user_id: u._id ? String(u._id) : String(a.userId || ''),
                            user_name: u.username || '',
                            user_firstname: u.firstName || '',
                            user_lastname: u.lastName || '',
                            user_picture: u.avatarUrl || '/images/avatar/placeholder.jpg',
                            name: a.name || [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username || 'Learner',
                            email: a.email || '',
                            phone: a.phone || '',
                            location: a.location || '',
                            applied_time: a.appliedAt ? new Date(a.appliedAt).toISOString() : '',
                        };
                    });
                    return res.json({
                        modal: res.renderNovaHtml('ajax.course.candidates.tpl', {
                            post_id: String(course?._id || ''),
                            candidates: mapped.length ? mapped : null,
                            candidates_count: mapped.length,
                        }),
                    });
                }
                if (body.do === 'apply' && viewer && isOid(body.post_id || body.id)) {
                    const courseDoc = await CourseListing.findByIdAndUpdate(
                        body.post_id || body.id,
                        {
                            $push: {
                                applications: {
                                    userId: viewer._id,
                                    name: body.name || viewer.fullName || `${viewer.firstName} ${viewer.lastName}`.trim(),
                                    email: body.email || viewer.email,
                                    phone: body.phone || '',
                                    location: body.location || viewer.location || '',
                                    note: String(body.note || body.message || '').trim(),
                                },
                            },
                        },
                        { new: true }
                    ).select('authorId title').lean();
                    if (courseDoc && String(courseDoc.authorId) !== String(viewer._id)) {
                        await Notification.create({
                            recipientId: courseDoc.authorId,
                            latestActorId: viewer._id,
                            actorIds: [viewer._id],
                            type: 'celebration',
                            message: `${viewer.firstName || viewer.username} enrolled in your course: ${courseDoc.title}`,
                            actionUrl: `/posts/${courseDoc._id}`,
                        }).catch(() => {});
                    }
                    return res.json({ success: true, message: 'Course enrollment submitted!' });
                }
                if (body.do === 'application' && isOid(body.post_id || body.id)) {
                    const course = await CourseListing.findById(body.post_id || body.id).lean();
                    return res.json({
                        modal: res.renderNovaHtml('ajax.course.apply.tpl', {
                            post: { post_id: String(course?._id || body.post_id || body.id), course: course ? { title: course.title, location: course.location, fees: course.fees } : {} },
                        }),
                    });
                }
                const [courses_categories, currencies] = await Promise.all([
                    getDomainCategories('courses'),
                    getCurrenciesList(),
                ]);
                return res.json({
                    modal: res.renderNovaHtml('ajax.course.publisher.tpl', {
                        courses_categories,
                        currencies,
                        ...getShareTarget(body),
                    }),
                });
            }

            case 'funding': {
                if (body.do === 'publish' && viewer) {
                    const title = String(body.title || '').trim();
                    const amount = Number(body.amount || 0);
                    if (!title) return res.json({ error: true, message: 'Please enter a campaign title.' });
                    if (amount <= 0) return res.json({ error: true, message: 'Please enter a valid target funding amount.' });
                    const category = await resolveCategoryName(body.category, 'funding', 'Community');
                    const targetShare = getShareTarget(body);
                    const f = await FundingCampaign.create({
                        authorId: viewer._id,
                        title,
                        description: String(body.description || '').trim(),
                        category,
                        amount,
                        coverImage: String(body.cover_image || body.cover || '/images/post/3by2/03.jpg'),
                    });
                    const feedPost = await Post.create({
                        authorId: viewer._id,
                        pageId: targetShare.share_to === 'page' && isOid(targetShare.share_to_id) ? targetShare.share_to_id : null,
                        groupId: targetShare.share_to === 'group' && isOid(targetShare.share_to_id) ? targetShare.share_to_id : null,
                        eventId: targetShare.share_to === 'event' && isOid(targetShare.share_to_id) ? targetShare.share_to_id : null,
                        type: 'funding',
                        content: `${f.title}${f.description ? '\n' + f.description : ''}`,
                        geo: viewer.geo || {},
                        audience: 'public',
                        listingRef: { kind: 'funding', refId: f._id },
                    }).catch(() => null);
                    if (feedPost) {
                        await FundingCampaign.updateOne({ _id: f._id }, { $set: { postId: feedPost._id } }).catch(() => {});
                    }
                    return res.json({ callback: `window.location.href = "/posts/${f._id}";`, funding_id: String(f._id) });
                }
                if (body.do === 'edit' && viewer && isOid(body.post_id || body.id)) {
                    const [fund, funding_categories] = await Promise.all([
                        FundingCampaign.findById(body.post_id || body.id).populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').lean(),
                        getDomainCategories('funding'),
                    ]);
                    const isStaff = ['admin', 'super_admin', 'moderator'].includes(viewer.role);
                    const formatted = fund ? formatFundingAsSnginePost(fund, String(viewer._id), isStaff) : { funding: {} };
                    const matchedCat = funding_categories.find((c) => c.category_name.toLowerCase() === String(fund?.category || '').toLowerCase());
                    if (matchedCat && formatted.funding) formatted.funding.category_id = matchedCat.category_id;
                    return res.json({
                        modal: res.renderNovaHtml('ajax.funding.editor.tpl', {
                            post: formatted,
                            funding_categories,
                        }),
                    });
                }
                const funding_categories = await getDomainCategories('funding');
                return res.json({
                    modal: res.renderNovaHtml('ajax.funding.publisher.tpl', {
                        funding_categories,
                        ...getShareTarget(body),
                    }),
                });
            }

            case 'offer': {
                if (body.do === 'publish' && viewer) {
                    const title = String(body.title || '').trim();
                    if (!title) return res.json({ error: true, message: 'Please enter the discounted items or services.' });
                    const category = await resolveCategoryName(body.category, 'offers', 'General');
                    const photos = extractPhotoUrls(body.photos || body.thumbnail);
                    const targetShare = getShareTarget(body);
                    const o = await OfferListing.create({
                        authorId: viewer._id,
                        pageId: targetShare.share_to === 'page' && isOid(targetShare.share_to_id) ? targetShare.share_to_id : null,
                        title,
                        description: String(body.description || '').trim(),
                        category,
                        discountType: body.discount_type || 'discount_percent',
                        discountPercent: Number(body.discount_percent || 10),
                        discountAmount: Number(body.discount_amount || 0),
                        buyX: Number(body.buy_x || 0),
                        getY: Number(body.get_y || 0),
                        spendX: Number(body.spend_x || 0),
                        amountY: Number(body.amount_y || 0),
                        price: Number(body.price || 0),
                        endDate: body.end_date ? new Date(body.end_date) : undefined,
                        thumbnail: photos[0] || '/images/post/3by2/01.jpg',
                    });
                    const feedPost = await Post.create({
                        authorId: viewer._id,
                        pageId: targetShare.share_to === 'page' && isOid(targetShare.share_to_id) ? targetShare.share_to_id : null,
                        groupId: targetShare.share_to === 'group' && isOid(targetShare.share_to_id) ? targetShare.share_to_id : null,
                        eventId: targetShare.share_to === 'event' && isOid(targetShare.share_to_id) ? targetShare.share_to_id : null,
                        type: 'offer',
                        content: `${o.title}${o.description ? '\n' + o.description : ''}`,
                        geo: viewer.geo || {},
                        audience: 'public',
                        listingRef: { kind: 'offer', refId: o._id },
                    }).catch(() => null);
                    if (feedPost) {
                        await OfferListing.updateOne({ _id: o._id }, { $set: { postId: feedPost._id } }).catch(() => {});
                    }
                    return res.json({ callback: `window.location.href = "/posts/${o._id}";`, offer_id: String(o._id) });
                }
                if (body.do === 'edit' && viewer && isOid(body.post_id || body.id)) {
                    const [offer, offers_categories] = await Promise.all([
                        OfferListing.findById(body.post_id || body.id).populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').lean(),
                        getDomainCategories('offers'),
                    ]);
                    const isStaff = ['admin', 'super_admin', 'moderator'].includes(viewer.role);
                    const formatted = offer ? formatOfferAsSnginePost(offer, String(viewer._id), isStaff) : { offer: {} };
                    const matchedCat = offers_categories.find((c) => c.category_name.toLowerCase() === String(offer?.category || '').toLowerCase());
                    if (matchedCat && formatted.offer) formatted.offer.category_id = matchedCat.category_id;
                    return res.json({
                        modal: res.renderNovaHtml('ajax.offer.editor.tpl', {
                            post: formatted,
                            offers_categories,
                        }),
                    });
                }
                const offers_categories = await getDomainCategories('offers');
                return res.json({
                    modal: res.renderNovaHtml('ajax.offer.publisher.tpl', {
                        offers_categories,
                        ...getShareTarget(body),
                    }),
                });
            }

            case 'rich_text': {
                if (body.do === 'publish' && viewer) {
                    const rawHtml = String(body.text || body.message || '').trim();
                    const cleanHtml = sanitizeRichTextHtml(rawHtml);
                    const plain = stripHtmlPlain(cleanHtml);
                    if (!plain && !cleanHtml.includes('<img')) {
                        return res.json({ error: true, message: 'Please write your post content.' });
                    }
                    const shareTo = String(body.share_to || body.handle || 'me').toLowerCase();
                    const shareToId = String(body.share_to_id || body.id || '');
                    const created = await Post.create({
                        authorId: viewer._id,
                        pageId: shareTo === 'page' && isOid(shareToId) ? shareToId : null,
                        groupId: shareTo === 'group' && isOid(shareToId) ? shareToId : null,
                        eventId: shareTo === 'event' && isOid(shareToId) ? shareToId : null,
                        type: 'rich_text',
                        content: plain,
                        richTextHtml: cleanHtml,
                        hashtags: extractHashtags(plain),
                        audience: ['public', 'friends', 'only_me'].includes(body.privacy) ? body.privacy : 'public',
                    });
                    await User.updateOne({ _id: viewer._id }, { $inc: { postsCount: 1 } });
                    return res.json({ callback: `window.location.href = "/posts/${created._id}";`, post_id: String(created._id) });
                }
                if (body.do === 'update' && viewer && isOid(body.post_id || body.id)) {
                    const targetId = body.post_id || body.id;
                    const rawHtml = String(body.text || body.message || '').trim();
                    const cleanHtml = sanitizeRichTextHtml(rawHtml);
                    const plain = stripHtmlPlain(cleanHtml);
                    await Post.updateOne(
                        { _id: targetId, authorId: viewer._id },
                        { $set: { type: 'rich_text', content: plain, richTextHtml: cleanHtml, hashtags: extractHashtags(plain) } }
                    );
                    return res.json({ callback: `window.location.href = "/posts/${targetId}";` });
                }
                if (body.do === 'edit' && isOid(body.post_id || body.id)) {
                    const p = await Post.findById(body.post_id || body.id).lean();
                    const existingHtml = p ? (p.richTextHtml || p.content || '') : '';
                    return res.json({
                        modal: res.renderNovaHtml('ajax.rich_text.editor.tpl', {
                            post: p ? { post_id: String(p._id), text_plain: p.content || '', rich_text: { text: existingHtml } } : { post_id: '', text_plain: '', rich_text: { text: '' } },
                        }),
                    });
                }
                return res.json({
                    modal: res.renderNovaHtml('ajax.rich_text.publisher.tpl', {
                        ...getShareTarget(body),
                    }),
                });
            }

            case 'blog': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                if (body.do === 'edit' && isOid(body.id)) {
                    const title = String(body.title || '').trim();
                    const htmlBody = String(body.text || body.body || '').trim();
                    if (!title) return res.json({ error: true, message: 'Please enter a blog title.' });
                    const category = await resolveCategoryName(body.category, 'blogs', 'Technology');
                    const tagsRaw = parseJsonSafe(body.tags, null);
                    const tags = Array.isArray(tagsRaw)
                        ? tagsRaw.map((t) => (typeof t === 'string' ? t : t.value)).filter(Boolean)
                        : String(body.tags || '').split(',').map((s) => s.trim()).filter(Boolean);
                    const updateData = {
                        title,
                        bodyHtml: htmlBody,
                        excerpt: htmlBody.replace(/<[^>]+>/g, '').slice(0, 180),
                        category,
                        tags,
                        isPaid: body.paid_post === 'on' || body.paid_post === 'true' || Number(body.post_price || 0) > 0,
                        price: Math.max(0, Number(body.post_price || 0)),
                        paidText: String(body.paid_text || '').trim(),
                        forSubscriptions: body.subscribers_only === 'on' || body.subscribers_only === 'true',
                    };
                    if (body.cover) updateData.coverUrl = String(body.cover);
                    const updated = await BlogPost.findOneAndUpdate(
                        ['admin', 'super_admin', 'moderator'].includes(viewer.role) ? { _id: body.id } : { _id: body.id, authorId: viewer._id },
                        { $set: updateData },
                        { new: true }
                    );
                    if (!updated) return res.json({ error: true, message: 'Blog article not found.' });
                    return res.json({ callback: `window.location.href = "/blogs/${updated._id}/${updated.slug}";` });
                }
                if (body.do === 'delete' && isOid(body.id)) {
                    const filter = ['admin', 'super_admin', 'moderator'].includes(viewer.role) ? { _id: body.id } : { _id: body.id, authorId: viewer._id };
                    await BlogPost.deleteOne(filter);
                    return res.json({ callback: 'window.location.href = "/blogs";' });
                }
                // create (blogs.form.ejs submits to posts/blog.php?do=create)
                const title = String(body.title || '').trim();
                const htmlBody = String(body.text || body.body || '').trim();
                if (!title) return res.json({ error: true, message: 'Please enter a title for your blog article.' });
                if (!htmlBody) return res.json({ error: true, message: 'Please write the content of your blog article.' });
                const category = await resolveCategoryName(body.category, 'blogs', 'Technology');
                const slug = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'article'}-${Date.now().toString(36)}`;
                const tagsRaw = parseJsonSafe(body.tags, null);
                const tags = Array.isArray(tagsRaw)
                    ? tagsRaw.map((t) => (typeof t === 'string' ? t : t.value)).filter(Boolean)
                    : String(body.tags || '').split(',').map((s) => s.trim()).filter(Boolean);
                const sngBlogCfg = req.platformConfig?.sngineOptions || {};
                const blogFee = sngBlogCfg.paid_blogs_enabled ? Math.max(0, Number(sngBlogCfg.paid_blogs_cost || 0)) : 0;
                if (blogFee > 0 && !['admin', 'super_admin'].includes(viewer.role)) {
                    const debited = await User.findOneAndUpdate(
                        { _id: viewer._id, walletBalance: { $gte: blogFee } },
                        { $inc: { walletBalance: -blogFee } },
                        { new: true }
                    );
                    if (!debited) {
                        return res.json({ error: true, message: `Insufficient wallet balance. Publishing a blog requires ${blogFee}.` });
                    }
                }
                const bIsPaid = body.paid_post === 'on' || body.paid_post === 'true' || Number(body.post_price || 0) > 0;
                const bPrice = bIsPaid ? Math.max(0, Number(body.post_price || 0)) : 0;
                const bForSubs = body.subscribers_only === 'on' || body.subscribers_only === 'true';
                const b = await BlogPost.create({
                    authorId: viewer._id,
                    title,
                    slug,
                    bodyHtml: htmlBody,
                    excerpt: htmlBody.replace(/<[^>]+>/g, '').slice(0, 180),
                    category,
                    tags,
                    coverUrl: String(body.cover || '/images/post/3by2/01.jpg'),
                    isPaid: bIsPaid,
                    price: bPrice,
                    paidText: String(body.paid_text || '').trim(),
                    forSubscriptions: bForSubs,
                    readMinutes: Math.max(2, Math.round(htmlBody.replace(/<[^>]+>/g, ' ').trim().split(/\s+/).length / 200)),
                });
                const publishTo = String(body.publish_to || 'timeline').toLowerCase();
                const feedPostData = {
                    authorId: viewer._id,
                    type: 'article',
                    content: `${b.title}\n${b.excerpt || ''}`.trim(),
                    geo: viewer.geo || {},
                    audience: 'public',
                    listingRef: { kind: 'article', refId: b._id },
                };
                if (publishTo === 'page' && isOid(body.page_id)) feedPostData.pageId = body.page_id;
                else if (publishTo === 'group' && isOid(body.group_id)) feedPostData.groupId = body.group_id;
                else if (publishTo === 'event' && isOid(body.event_id)) feedPostData.eventId = body.event_id;
                await Post.create(feedPostData).catch(() => {});
                return res.json({
                    success: true,
                    message: 'Blog article published successfully!',
                    callback: `window.location.href = "/blogs/${b._id}/${b.slug}";`,
                    blog_id: String(b._id),
                });
            }

            case 'who_reacts':
            case 'who_shares':
            case 'who_votes':
            case 'who_donates':
            case 'who_reviews': {
                const pid = String(body.post_id || body.comment_id || body.message_id || body.id || '');
                const rxDocs = isOid(pid)
                    ? await Reaction.find({ targetId: pid }).populate('userId', 'firstName lastName username avatarUrl isVerifiedBadge').limit(50).lean()
                    : [];
                const users = rxDocs.filter((r) => r.userId).map((r) => ({
                    user_id: String(r.userId._id),
                    user_name: r.userId.username,
                    user_firstname: r.userId.firstName || '',
                    user_lastname: r.userId.lastName || '',
                    user_fullname: `${r.userId.firstName || ''} ${r.userId.lastName || ''}`.trim() || r.userId.username,
                    user_picture: r.userId.avatarUrl || '/images/avatar/placeholder.jpg',
                    user_verified: Boolean(r.userId.isVerifiedBadge),
                    reaction: r.type || 'like',
                }));
                const modal = res.renderNovaHtml('ajax.who_reacts.tpl', { users, reaction_type: 'all' });
                return res.json({ modal });
            }

            case 'scraper': {
                const url = String(body.query || body.url || '').trim();
                let host = '';
                try { host = new URL(url).hostname; } catch { host = url; }
                return res.json({ link: { source_url: url, source_host: host, source_title: host, source_text: url, source_thumbnail: '' } });
            }

            case 'reel': {
                const doAct = String(body.do || '');
                const pid = String(body.post_id || body.id || '');
                if (!isOid(pid)) return res.json({ error: true, message: 'Invalid reel ID.' });
                if (doAct === 'comments') {
                    const sngPost = await fetchPopulatedSnginePost(req, pid, viewer);
                    if (!sngPost) return res.json({ error: true, message: 'Reel not found.' });
                    const comments = res.renderNovaHtml('ajax.reel-comments.tpl', { post: sngPost });
                    return res.json({
                        comments,
                        count: sngPost.comments_formatted || String(sngPost.comments || 0),
                    });
                }
                if (doAct === 'view') {
                    await Post.updateOne({ _id: pid }, { $inc: { viewsCount: 1 } }).catch(() => {});
                    return res.json({ ok: true });
                }
                return res.json({ ok: true });
            }

            default:
                return res.json({ ok: true });
        }
    } catch (err) {
        return res.json({ error: true, message: err.message || 'Post action failed.' });
    }
}

module.exports = { handlePostsAjax };
