const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const {
    User,
    Role,
    Connection,
    Follow,
    Post,
    SavedPost,
    HiddenPost,
    Comment,
    Reaction,
    Story,
    Album,
    Group,
    GroupMember,
    Page,
    Event,
    EventRsvp,
    Conversation,
    Message,
    Notification,
    CelebrationWish,
    MediaAsset,
    BlogPost,
    HelpArticle,
    Report,
    AdCampaign,
} = require('../models');
const { requireAuth } = require('../middleware/auth');
const { requirePermission, requireOwnershipOrPerm, requireGroupRole } = require('../middleware/rbac');
const { apiLimiter, uploadLimiter } = require('../middleware/rateLimit');
const { PERMISSIONS } = require('../config/permissions');
const {
    createPresignedUploadIntent,
    confirmPresignedUpload,
    handleDirectBufferUpload,
    releaseMediaAsset,
} = require('../services/mediaService');
const { getRankedFeed, getViewerGraph, hydratePosts } = require('../services/feedRankerService');
const { getPeopleYouMayKnow, invalidateRecommendations } = require('../services/recommendationService');
const { getFeedStories, getSuggestedStories, filterActiveStoryItems } = require('../services/storyService');
const { queryEvents } = require('../services/eventCelebrationService');
const { queryGroups, queryPages } = require('../services/groupPageService');
const { createNotification, getUnreadSummary, markAllRead } = require('../services/notificationService');
const { getOrCreateDirectConversation, sendMessage, markConversationRead, ONLINE_WINDOW_MS, getUnviewedStoryAuthorsSet } = require('../services/messagingService');
const { globalSearch } = require('../services/searchService');
const { CHANNELS, triggerEvent } = require('../config/pusher');
const { sanitizePlain, extractHashtags, extractMentionUsernames, slugify } = require('../utils/text');
const {
    USER_GEO_COOKIE_NAME,
    USER_TZ_COOKIE_NAME,
    isValidCoordPair,
    isValidTimeZone,
    inferTimeZoneFromGeo,
    inferGeoFromText,
    resolveCoordsToItem,
    forwardGeocodeQuery,
} = require('../services/locationService');
const {
    getPricingForCurrency,
    getPaystackSettings,
    signPaystackCallback,
    initializePaystackTransaction,
} = require('../services/paystackService');
const { syncCampaignSponsoredPost, trackAdMetric } = require('../services/adService');
const { translateBiDirectional, resolveTextForViewer, getAttributionLabel } = require('../services/translationService');
const { normalizeLanguage } = require('../config/i18n');

router.use(apiLimiter);

/* ============================================================
   MEDIA & CLOUDFLARE R2
============================================================ */
router.post('/media/presign', requireAuth, requirePermission(PERMISSIONS.MEDIA_UPLOAD), uploadLimiter, async (req, res) => {
    try {
        const { filename, mimeType, sizeBytes, sha256, purpose } = req.body;
        const result = await createPresignedUploadIntent({
            userId: req.user._id,
            filename,
            mimeType,
            sizeBytes: Number(sizeBytes) || 0,
            sha256,
            purpose: purpose || 'post',
            platformConfig: req.platformConfig,
        });
        return res.json({ ok: true, ...result });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

router.post('/media/confirm', requireAuth, requirePermission(PERMISSIONS.MEDIA_UPLOAD), async (req, res) => {
    try {
        const asset = await confirmPresignedUpload({
            userId: req.user._id,
            assetId: req.body.assetId,
        });
        if (req.body.thumbUrl && typeof req.body.thumbUrl === 'string' && req.body.thumbUrl.length < 1000) {
            await MediaAsset.updateOne(
                { _id: asset._id, uploaderId: req.user._id },
                { $set: { 'variants.thumbUrl': sanitizePlain(req.body.thumbUrl, 1000) } }
            );
            asset.variants = { ...(asset.variants || {}), thumbUrl: sanitizePlain(req.body.thumbUrl, 1000) };
        }
        return res.json({ ok: true, asset });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

router.post('/media/upload', requireAuth, requirePermission(PERMISSIONS.MEDIA_UPLOAD), uploadLimiter, async (req, res) => {
    try {
        const file = req.files && (req.files.file || req.files.avatar || Object.values(req.files)[0]);
        if (!file) return res.status(400).json({ ok: false, error: 'No file provided.' });
        const purpose = req.body.purpose || req.query.purpose || 'post';
        const uploaded = await handleDirectBufferUpload({
            userId: req.user._id,
            buffer: file.data,
            originalName: file.name,
            declaredMime: file.mimetype,
            purpose,
            platformConfig: req.platformConfig,
        });
        return res.json({ ok: true, ...uploaded });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

router.delete(
    '/media/:id',
    requireAuth,
    requireOwnershipOrPerm((req) => MediaAsset.findById(req.params.id), PERMISSIONS.MEDIA_PURGE_ANY, 'uploaderId'),
    async (req, res) => {
        await releaseMediaAsset(req.targetResource._id);
        return res.json({ ok: true });
    }
);

/* ============================================================
   FEED, POSTS, POLLS, REACTIONS, COMMENTS
============================================================ */
router.get('/posts', async (req, res) => {
    try {
        const { cursor, type, category, authorId, groupId, excludeIds, format } = req.query;
        const filter = {};
        if (type) filter.type = type;
        if (category && category !== 'for-you') filter.category = category;
        if (authorId) filter.authorId = authorId;
        if (groupId) filter.groupId = groupId;

        const excludeList = typeof excludeIds === 'string' && excludeIds.trim()
            ? excludeIds.split(',').map((s) => s.trim()).filter(Boolean)
            : [];

        const data = await getRankedFeed({
            viewerId: req.user?._id || null,
            cursor: cursor || null,
            excludeIds: excludeList,
            limit: Math.min(20, Math.max(1, Number(req.query.limit) || 5)),
            filter,
            platformConfig: req.platformConfig,
            viewerGeo: req.viewerGeo || null,
            viewerLang: req.viewerLang || 'en',
        });

        if (format === 'html') {
            const renderCard = (post) => new Promise((resolve, reject) => {
                req.app.render('partials/post-card', { ...res.locals, post }, (err, html) => {
                    if (err) reject(err);
                    else resolve(html);
                });
            });
            const chunks = await Promise.all(data.posts.map(renderCard));
            return res.json({
                ok: true,
                html: chunks.join('\n'),
                count: data.posts.length,
                postIds: data.posts.map((p) => String(p._id)),
                hasMore: data.hasMore,
                nextCursor: data.nextCursor,
            });
        }

        return res.json({ ok: true, ...data });
    } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
    }
});

router.post('/posts', requireAuth, requirePermission(PERMISSIONS.POST_CREATE), async (req, res) => {
    try {
        const {
            type = 'text',
            title = '',
            content = '',
            feelingActivity = '',
            locationCheckIn = '',
            audience = 'public',
            media = [],
            externalVideoUrl = '',
            pollQuestion = '',
            pollOptions = [],
            repostOfId = null,
            eventId = null,
            groupId = null,
            pageId = null,
            category = 'general',
            isLiveVideo = false,
        } = req.body;

        const cleanContent = sanitizePlain(content, 5000);
        const cleanTitle = sanitizePlain(title, 220);

        if (groupId) {
            const member = await GroupMember.exists({ groupId, userId: req.user._id, status: 'active' });
            if (!member) return res.status(403).json({ ok: false, error: 'Must join group before posting.' });
        }

        if (pageId) {
            const page = await Page.findById(pageId).lean();
            if (!page || (String(page.ownerId) !== String(req.user._id) && !(page.roles || []).some((r) => String(r.userId) === String(req.user._id)))) {
                return res.status(403).json({ ok: false, error: 'Not authorized to post as this page.' });
            }
        }

        let resolvedType = type;
        if (pollQuestion && Array.isArray(pollOptions) && pollOptions.filter(Boolean).length >= 2) {
            resolvedType = 'poll';
        } else if (repostOfId || eventId) {
            resolvedType = 'repost';
        } else if (media.some((m) => (m.mimeType || '').startsWith('video/')) || externalVideoUrl) {
            resolvedType = 'video';
        } else if (media.length > 0) {
            resolvedType = 'photo';
        }

        if (!cleanContent && !cleanTitle && media.length === 0 && resolvedType !== 'poll' && !repostOfId && !eventId && !externalVideoUrl) {
            return res.status(400).json({ ok: false, error: 'Post cannot be empty.' });
        }

        const hashtags = extractHashtags(`${cleanTitle} ${cleanContent}`);
        const mentionUsernames = extractMentionUsernames(cleanContent);
        const mentionedUsers = mentionUsernames.length
            ? await User.find({ username: { $in: mentionUsernames } }).select('_id').lean()
            : [];

        const cleanCheckIn = sanitizePlain(locationCheckIn, 120);
        let postGeo = null;
        if (req.body.geo && isValidCoordPair(req.body.geo.lat, req.body.geo.lng)) {
            postGeo = {
                lat: Number(req.body.geo.lat),
                lng: Number(req.body.geo.lng),
                label: sanitizePlain(req.body.geo.label || cleanCheckIn, 140),
                city: sanitizePlain(req.body.geo.city || '', 60),
                state: sanitizePlain(req.body.geo.state || '', 60),
                country: sanitizePlain(req.body.geo.country || '', 60),
                source: sanitizePlain(req.body.geo.source || 'manual', 20),
            };
        } else if (cleanCheckIn) {
            postGeo = inferGeoFromText(cleanCheckIn);
        } else if (req.viewerGeo && isValidCoordPair(req.viewerGeo.lat, req.viewerGeo.lng)) {
            postGeo = {
                lat: Number(req.viewerGeo.lat),
                lng: Number(req.viewerGeo.lng),
                label: req.viewerGeo.label || '',
                city: req.viewerGeo.city || '',
                state: req.viewerGeo.state || '',
                country: req.viewerGeo.country || '',
                source: req.viewerGeo.source || 'gps',
            };
        }

        const postTrans = cleanContent
            ? await translateBiDirectional(cleanContent).catch(() => ({ detectedLang: '', translations: {} }))
            : { detectedLang: '', translations: {} };

        const postDoc = await Post.create({
            authorId: req.user._id,
            pageId: pageId || null,
            groupId: groupId || null,
            eventId: eventId || null,
            type: resolvedType,
            title: cleanTitle,
            content: cleanContent,
            detectedLang: postTrans.detectedLang,
            translations: postTrans.translations,
            hashtags,
            mentions: mentionedUsers.map((u) => u._id),
            feelingActivity: sanitizePlain(feelingActivity, 80),
            locationCheckIn: cleanCheckIn,
            ...(postGeo ? { geo: postGeo } : {}),
            audience: ['public', 'friends', 'only_me', 'custom'].includes(audience) ? audience : 'public',
            media: Array.isArray(media) ? media.slice(0, 10) : [],
            externalVideoUrl: sanitizePlain(externalVideoUrl, 400),
            poll: resolvedType === 'poll' ? {
                question: sanitizePlain(pollQuestion, 300),
                options: pollOptions.map((opt) => sanitizePlain(opt, 120)).filter(Boolean).slice(0, 6).map((text) => ({ text, votesCount: 0 })),
                expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
                voters: [],
            } : undefined,
            repostOfId: repostOfId || null,
            isLiveVideo: Boolean(isLiveVideo),
            category: sanitizePlain(category, 40) || 'general',
        });

        await User.updateOne({ _id: req.user._id }, { $inc: { postsCount: 1 } });
        if (groupId) await Group.updateOne({ _id: groupId }, { $inc: { postsCount: 1 } });
        if (repostOfId) {
            const orig = await Post.findByIdAndUpdate(repostOfId, { $inc: { sharesCount: 1 } });
            if (orig) {
                await createNotification({
                    recipientId: orig.authorId,
                    actorId: req.user._id,
                    type: 'share',
                    targetType: 'post',
                    targetId: orig._id,
                    message: `${req.user.fullName} shared your post to their feed.`,
                    actionUrl: `/posts/${orig._id}`,
                });
            }
        }

        for (const mu of mentionedUsers) {
            await createNotification({
                recipientId: mu._id,
                actorId: req.user._id,
                type: 'mention',
                targetType: 'post',
                targetId: postDoc._id,
                message: `${req.user.fullName} mentioned you in a post.`,
                actionUrl: `/posts/${postDoc._id}`,
            });
        }

        const populated = await Post.findById(postDoc._id)
            .populate('authorId', 'firstName lastName username avatarUrl headline designation isVerifiedBadge planTier isFounder')
            .populate('pageId', 'pageName displayName slug avatarUrl isVerified')
            .populate('groupId', 'name slug avatarUrl')
            .populate('eventId', 'title slug coverUrl startDate startTime startAt location isOnline category')
            .populate({
                path: 'repostOfId',
                populate: [
                    { path: 'authorId', select: 'firstName lastName username avatarUrl headline isVerifiedBadge planTier isFounder' },
                    { path: 'eventId', select: 'title slug coverUrl startDate startTime startAt location isOnline category' },
                ],
            })
            .lean();

        const graph = await getViewerGraph(req.user._id);
        const [hydrated] = await hydratePosts([populated], req.user._id, graph, { viewerLang: req.viewerLang || 'en' });
        let cardHtml = '';
        try {
            cardHtml = await new Promise((resolve, reject) => {
                req.app.render('partials/post-card', { ...res.locals, post: hydrated }, (err, html) => {
                    if (err) reject(err);
                    else resolve(html);
                });
            });
        } catch {
            cardHtml = '';
        }
        return res.status(201).json({ ok: true, post: hydrated, cardHtml });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

router.patch(
    '/posts/:id',
    requireAuth,
    requireOwnershipOrPerm((req) => Post.findById(req.params.id), PERMISSIONS.POST_MODERATE_ANY, 'authorId'),
    async (req, res) => {
        const post = req.targetResource;
        if (typeof req.body.content === 'string') {
            post.content = sanitizePlain(req.body.content, 5000);
            post.hashtags = extractHashtags(post.content);
        }
        if (req.body.audience && ['public', 'friends', 'only_me', 'custom'].includes(req.body.audience)) {
            post.audience = req.body.audience;
        }
        await post.save();
        return res.json({ ok: true, post });
    }
);

router.delete(
    '/posts/:id',
    requireAuth,
    requireOwnershipOrPerm((req) => Post.findById(req.params.id), PERMISSIONS.POST_MODERATE_ANY, 'authorId'),
    async (req, res) => {
        const post = req.targetResource;
        for (const m of post.media || []) {
            if (m.assetId) await releaseMediaAsset(m.assetId);
        }
        await Promise.all([
            Post.deleteOne({ _id: post._id }),
            Comment.deleteMany({ targetType: 'post', targetId: post._id }),
            Reaction.deleteMany({ targetType: 'post', targetId: post._id }),
            SavedPost.deleteMany({ postId: post._id }),
            User.updateOne({ _id: post.authorId, postsCount: { $gt: 0 } }, { $inc: { postsCount: -1 } }),
        ]);
        return res.json({ ok: true });
    }
);

router.post('/posts/:id/react', requireAuth, async (req, res) => {
    try {
        const type = ['like', 'love', 'haha', 'wow', 'sad', 'dislike'].includes(req.body.type) ? req.body.type : 'like';
        const post = await Post.findById(req.params.id);
        if (!post) return res.status(404).json({ ok: false, error: 'Post not found.' });

        const existing = await Reaction.findOne({ targetType: 'post', targetId: post._id, userId: req.user._id });
        let activeReaction = type;

        if (existing) {
            const oldType = existing.type;
            if (oldType === type) {
                await Reaction.deleteOne({ _id: existing._id });
                if (type === 'dislike') post.dislikesCount = Math.max(0, post.dislikesCount - 1);
                else {
                    post.likesCount = Math.max(0, post.likesCount - 1);
                    if (post.reactionsBreakdown && typeof post.reactionsBreakdown[type] === 'number') {
                        post.reactionsBreakdown[type] = Math.max(0, post.reactionsBreakdown[type] - 1);
                    }
                }
                activeReaction = null;
            } else {
                if (oldType === 'dislike' && type !== 'dislike') {
                    post.dislikesCount = Math.max(0, post.dislikesCount - 1);
                    post.likesCount += 1;
                } else if (oldType !== 'dislike' && type === 'dislike') {
                    post.likesCount = Math.max(0, post.likesCount - 1);
                    post.dislikesCount += 1;
                }
                if (post.reactionsBreakdown) {
                    if (oldType !== 'dislike' && typeof post.reactionsBreakdown[oldType] === 'number') {
                        post.reactionsBreakdown[oldType] = Math.max(0, post.reactionsBreakdown[oldType] - 1);
                    }
                    if (type !== 'dislike') {
                        post.reactionsBreakdown[type] = (post.reactionsBreakdown[type] || 0) + 1;
                    }
                }
                existing.type = type;
                await existing.save();
            }
        } else {
            await Reaction.create({ targetType: 'post', targetId: post._id, userId: req.user._id, type });
            if (type === 'dislike') post.dislikesCount += 1;
            else {
                post.likesCount += 1;
                if (!post.reactionsBreakdown) post.reactionsBreakdown = {};
                post.reactionsBreakdown[type] = (post.reactionsBreakdown[type] || 0) + 1;
            }

            if (type !== 'dislike') {
                if (post.type === 'sponsored') {
                    trackAdMetric({ postId: post._id, metric: 'engagements', viewerId: req.user._id }).catch(() => {});
                }
                const verbMap = { like: 'liked', love: 'loved', haha: 'laughed at', wow: 'reacted Wow to', sad: 'reacted to' };
                await createNotification({
                    recipientId: post.authorId,
                    actorId: req.user._id,
                    type: 'post_like',
                    targetType: 'post',
                    targetId: post._id,
                    groupKey: `post_like:${post._id}`,
                    message: `${req.user.fullName} ${verbMap[type] || 'liked'} your post.`,
                    actionUrl: `/posts/${post._id}`,
                });
            }
        }
        await post.save();
        return res.json({
            ok: true,
            activeReaction,
            likesCount: post.likesCount,
            dislikesCount: post.dislikesCount,
            reactionsBreakdown: post.reactionsBreakdown || {},
        });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

router.post('/posts/:id/poll-vote', requireAuth, async (req, res) => {
    try {
        const { optionId } = req.body;
        const post = await Post.findById(req.params.id);
        if (!post || post.type !== 'poll' || !post.poll) {
            return res.status(404).json({ ok: false, error: 'Poll not found.' });
        }
        if (post.poll.expiresAt && post.poll.expiresAt < new Date()) {
            return res.status(400).json({ ok: false, error: 'This poll has ended.' });
        }

        const already = post.poll.voters.find((v) => String(v.userId) === String(req.user._id));
        if (already) {
            if (String(already.optionId) === String(optionId)) {
                return res.json({ ok: true, poll: post.poll, selectedOptionId: String(optionId) });
            }
            const prevOpt = post.poll.options.id(already.optionId);
            if (prevOpt && prevOpt.votesCount > 0) prevOpt.votesCount -= 1;
            already.optionId = optionId;
        } else {
            post.poll.voters.push({ userId: req.user._id, optionId });
        }

        const targetOpt = post.poll.options.id(optionId);
        if (!targetOpt) return res.status(400).json({ ok: false, error: 'Invalid poll option.' });
        targetOpt.votesCount += 1;
        await post.save();

        return res.json({ ok: true, poll: post.poll, selectedOptionId: String(optionId) });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

router.post('/posts/:id/save', requireAuth, async (req, res) => {
    const postExists = await Post.exists({ _id: req.params.id });
    if (!postExists) return res.status(404).json({ ok: false, error: 'Post not found.' });
    const existing = await SavedPost.findOne({ userId: req.user._id, postId: req.params.id });
    if (existing) {
        await SavedPost.deleteOne({ _id: existing._id });
        const post = await Post.findByIdAndUpdate(
            req.params.id,
            { $inc: { bookmarksCount: -1 } },
            { new: true }
        ).select('bookmarksCount').lean();
        if (post && post.bookmarksCount < 0) await Post.updateOne({ _id: post._id }, { $set: { bookmarksCount: 0 } });
        return res.json({ ok: true, saved: false, bookmarksCount: Math.max(0, post?.bookmarksCount || 0) });
    }
    await SavedPost.create({ userId: req.user._id, postId: req.params.id });
    const post = await Post.findByIdAndUpdate(
        req.params.id,
        { $inc: { bookmarksCount: 1 } },
        { new: true }
    ).select('bookmarksCount').lean();
    return res.json({ ok: true, saved: true, bookmarksCount: post?.bookmarksCount || 1 });
});

router.post('/posts/:id/hide', requireAuth, async (req, res) => {
    await HiddenPost.updateOne(
        { userId: req.user._id, postId: req.params.id },
        { $setOnInsert: { userId: req.user._id, postId: req.params.id } },
        { upsert: true }
    );
    return res.json({ ok: true, hidden: true });
});

router.post('/posts/:id/unhide', requireAuth, async (req, res) => {
    await HiddenPost.deleteOne({ userId: req.user._id, postId: req.params.id });
    return res.json({ ok: true, hidden: false });
});

router.get('/posts/:id/comments', async (req, res) => {
    const parentId = req.query.parentId || null;
    const isAll = req.query.all === '1' || req.query.all === 'true';
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || (isAll ? 50 : 2)));
    const skip = Math.max(0, Number(req.query.offset) || 0);
    const replyLimit = isAll ? 30 : 2;

    const baseQuery = {
        targetType: 'post',
        targetId: req.params.id,
        parentCommentId: parentId,
        isHiddenByMod: false,
    };

    const [comments, totalTopLevel, postDoc] = await Promise.all([
        Comment.find(baseQuery)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier')
            .lean(),
        Comment.countDocuments(baseQuery),
        Post.findById(req.params.id).select('commentsCount').lean(),
    ]);

    const commentIds = comments.map((c) => c._id);
    const viewerId = req.user?._id || null;
    const [replies, viewerReactions] = await Promise.all([
        commentIds.length && !parentId
            ? Comment.find({ parentCommentId: { $in: commentIds }, isHiddenByMod: false })
                .sort({ createdAt: 1 })
                .limit(commentIds.length * replyLimit)
                .populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier')
                .lean()
            : Promise.resolve([]),
        viewerId && commentIds.length
            ? Reaction.find({ targetType: 'comment', targetId: { $in: commentIds }, userId: viewerId }).lean()
            : Promise.resolve([]),
    ]);

    const viewerLang = normalizeLanguage(req.viewerLang || 'en');
    const likedSet = new Set(viewerReactions.map((r) => String(r.targetId)));
    const repliesMap = new Map();
    for (const r of replies) {
        const pid = String(r.parentCommentId);
        if (!repliesMap.has(pid)) repliesMap.set(pid, []);
        if (repliesMap.get(pid).length < replyLimit) {
            const rTr = await resolveTextForViewer(r, 'content', viewerLang);
            repliesMap.get(pid).push(rTr.isTranslated ? { ...r, _translation: rTr } : r);
        }
    }

    const hydrated = await Promise.all(comments.map(async (c) => {
        const cTr = await resolveTextForViewer(c, 'content', viewerLang);
        return {
            ...c,
            viewerLiked: likedSet.has(String(c._id)),
            replies: repliesMap.get(String(c._id)) || [],
            ...(cTr.isTranslated ? { _translation: cTr } : {}),
        };
    }));
    const totalCount = Math.max(totalTopLevel, postDoc?.commentsCount || 0);
    return res.json({
        ok: true,
        comments: hydrated,
        totalTopLevel,
        totalComments: totalCount,
        hasMore: skip + comments.length < totalTopLevel,
    });
});

router.post('/posts/:id/comments', requireAuth, requirePermission(PERMISSIONS.COMMENT_CREATE), async (req, res) => {
    try {
        const content = sanitizePlain(req.body.content, 2000);
        if (!content) return res.status(400).json({ ok: false, error: 'Comment cannot be empty.' });

        const post = await Post.findById(req.params.id);
        if (!post) return res.status(404).json({ ok: false, error: 'Post not found.' });

        const parentCommentId = req.body.parentCommentId || null;
        const cTrans = await translateBiDirectional(content).catch(() => ({ detectedLang: '', translations: { en: content, fr: content } }));
        const comment = await Comment.create({
            targetType: 'post',
            targetId: post._id,
            authorId: req.user._id,
            parentCommentId,
            content,
            detectedLang: cTrans.detectedLang,
            translations: cTrans.translations,
        });

        await Post.updateOne({ _id: post._id }, { $inc: { commentsCount: 1 } });
        if (post.type === 'sponsored') {
            trackAdMetric({ postId: post._id, metric: 'engagements', viewerId: req.user._id }).catch(() => {});
        }
        if (parentCommentId) {
            const parent = await Comment.findByIdAndUpdate(parentCommentId, { $inc: { repliesCount: 1 } });
            if (parent) {
                await createNotification({
                    recipientId: parent.authorId,
                    actorId: req.user._id,
                    type: 'reply',
                    targetType: 'post',
                    targetId: post._id,
                    message: `${req.user.fullName} replied to your comment.`,
                    actionUrl: `/posts/${post._id}`,
                });
            }
        } else {
            await createNotification({
                recipientId: post.authorId,
                actorId: req.user._id,
                type: 'comment',
                targetType: 'post',
                targetId: post._id,
                groupKey: `comment:${post._id}`,
                message: `${req.user.fullName} commented on your post.`,
                actionUrl: `/posts/${post._id}`,
            });
        }

        const populated = await Comment.findById(comment._id)
            .populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier')
            .lean();
        const cTr = await resolveTextForViewer(populated, 'content', req.viewerLang || 'en');
        return res.status(201).json({
            ok: true,
            comment: cTr.isTranslated ? { ...populated, _translation: cTr } : populated,
        });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

router.delete(
    '/comments/:id',
    requireAuth,
    requireOwnershipOrPerm((req) => Comment.findById(req.params.id), PERMISSIONS.COMMENT_MODERATE_ANY, 'authorId'),
    async (req, res) => {
        const c = req.targetResource;
        await Comment.deleteOne({ _id: c._id });
        if (c.targetType === 'post') {
            await Post.updateOne({ _id: c.targetId, commentsCount: { $gt: 0 } }, { $inc: { commentsCount: -1 } });
        }
        return res.json({ ok: true });
    }
);

router.post('/comments/:id/react', requireAuth, async (req, res) => {
    const comment = await Comment.findById(req.params.id);
    if (!comment) return res.status(404).json({ ok: false, error: 'Comment not found.' });
    const existing = await Reaction.findOne({ targetType: 'comment', targetId: comment._id, userId: req.user._id });
    let liked = false;
    if (existing) {
        await Reaction.deleteOne({ _id: existing._id });
        comment.likesCount = Math.max(0, comment.likesCount - 1);
    } else {
        await Reaction.create({ targetType: 'comment', targetId: comment._id, userId: req.user._id, type: 'like' });
        comment.likesCount += 1;
        liked = true;
    }
    await comment.save();
    return res.json({ ok: true, liked, likesCount: comment.likesCount });
});

/* ============================================================
   STORIES (Zuck.js Dynamic Feed + Upload + Seen)
============================================================ */
router.get('/stories', async (req, res) => {
    const viewerId = req.user ? req.user._id : null;
    const zuckItems = await getFeedStories(viewerId, Number(req.query.limit) || 25);
    return res.json({ ok: true, stories: zuckItems });
});

router.get('/stories/suggested', async (req, res) => {
    const viewerId = req.user ? req.user._id : null;
    const suggested = await getSuggestedStories(viewerId, Number(req.query.limit) || 10);
    return res.json({ ok: true, stories: suggested });
});

router.get('/stories/mine', requireAuth, async (req, res) => {
    const now = new Date();
    const nowMs = now.getTime();
    const story = await Story.findOne({ authorId: req.user._id, expiresAt: { $gt: now } }).lean();
    if (!story) return res.json({ ok: true, storyId: null, items: [] });
    const items = filterActiveStoryItems(story, nowMs).map((it) => {
        const rawPrev = String(it.previewUrl || '').trim();
        const isVidUrl = /\.(mp4|webm|mov|m4v|ogv|3gp)(\?|$)/i.test(rawPrev);
        const hasImageThumb = Boolean(rawPrev && !isVidUrl && (it.type !== 'video' || rawPrev !== it.url));
        return {
            id: String(it._id),
            storyId: String(story._id),
            type: it.type || 'photo',
            src: it.url,
            preview: hasImageThumb ? rawPrev : '',
            hasImageThumb,
            durationSec: it.durationSec || 5,
            link: it.link || '',
            linkText: it.linkText || '',
            viewsCount: Math.max((it.seenByUserIds || []).length, (it.views || []).length),
            createdAt: it.createdAt || story.updatedAt,
            expiresAt: it.expiresAt || story.expiresAt,
        };
    });
    return res.json({ ok: true, storyId: String(story._id), items });
});

router.post('/stories', requireAuth, requirePermission(PERMISSIONS.STORY_CREATE), async (req, res) => {
    const { assetId, url, previewUrl = '', type = 'photo', link = '', linkText = '', durationSec = 5 } = req.body;
    if (!url) return res.status(400).json({ ok: false, error: 'Story media is required.' });

    const nowMs = Date.now();
    const itemExpiresAt = new Date(nowMs + 24 * 60 * 60 * 1000);
    const cleanPreview = sanitizePlain(previewUrl || '', 1000) || url;
    const newItem = {
        mediaId: assetId || null,
        type: type === 'video' ? 'video' : 'photo',
        url,
        previewUrl: cleanPreview,
        durationSec: Math.min(60, Math.max(3, Number(durationSec) || 5)),
        link: sanitizePlain(link, 300),
        linkText: sanitizePlain(linkText, 80),
        createdAt: new Date(nowMs),
        expiresAt: itemExpiresAt,
    };

    let story = await Story.findOne({ authorId: req.user._id, expiresAt: { $gt: new Date(nowMs) } });
    if (story) {
        const activeItems = filterActiveStoryItems(story, nowMs);
        story.items = activeItems;
        story.items.push(newItem);
        story.expiresAt = itemExpiresAt;
        await story.save();
    } else {
        story = await Story.create({
            authorId: req.user._id,
            items: [newItem],
            expiresAt: itemExpiresAt,
        });
    }
    return res.status(201).json({ ok: true, story });
});

router.post('/stories/:storyId/items/:itemId/seen', requireAuth, async (req, res) => {
    const story = await Story.findOne({ _id: req.params.storyId, 'items._id': req.params.itemId });
    if (!story) return res.json({ ok: true });
    const item = story.items.id(req.params.itemId);
    if (!item) return res.json({ ok: true });
    const viewerStr = String(req.user._id);
    const isAuthor = String(story.authorId) === viewerStr;
    if (!isAuthor) {
        const alreadySeen = (item.seenByUserIds || []).some((id) => String(id) === viewerStr);
        if (!alreadySeen) item.seenByUserIds.push(req.user._id);
        item.views = Array.isArray(item.views) ? item.views : [];
        const hasViewRecord = item.views.some((v) => String(v.userId) === viewerStr);
        if (!hasViewRecord) item.views.push({ userId: req.user._id, viewedAt: new Date() });
        await story.save();
    }
    const viewsCount = Math.max((item.seenByUserIds || []).length, (item.views || []).length);
    return res.json({ ok: true, viewsCount });
});

router.get('/stories/:storyId/items/:itemId/viewers', requireAuth, async (req, res) => {
    const story = await Story.findOne({ _id: req.params.storyId, 'items._id': req.params.itemId }).lean();
    if (!story) return res.status(404).json({ ok: false, error: 'Story not found.' });
    const isOwner = String(story.authorId) === String(req.user._id);
    const canModerate = req.user.role === 'admin' || req.user.role === 'super_admin' || req.user.role === 'moderator';
    if (!isOwner && !canModerate) {
        return res.status(403).json({ ok: false, error: 'Only the story owner can inspect viewers.' });
    }
    const item = (story.items || []).find((it) => String(it._id) === String(req.params.itemId));
    if (!item) return res.status(404).json({ ok: false, error: 'Status item not found.' });

    const viewerTimeMap = new Map();
    (item.views || []).forEach((v) => {
        if (v && v.userId) viewerTimeMap.set(String(v.userId), v.viewedAt || item.createdAt);
    });
    (item.seenByUserIds || []).forEach((uid) => {
        const key = String(uid);
        if (key !== String(story.authorId) && !viewerTimeMap.has(key)) {
            viewerTimeMap.set(key, item.createdAt);
        }
    });

    const viewerIds = Array.from(viewerTimeMap.keys()).filter((id) => id !== String(story.authorId));
    const users = viewerIds.length
        ? await User.find({ _id: { $in: viewerIds }, status: 'active' })
            .select('firstName lastName username avatarUrl isVerifiedBadge planTier headline')
            .lean()
        : [];
    const viewers = users.map((u) => ({
        _id: u._id,
        fullName: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username,
        username: u.username,
        avatarUrl: u.avatarUrl || '/images/avatar/placeholder.jpg',
        isVerified: Boolean(u.isVerifiedBadge || u.planTier === 'pro'),
        headline: u.headline || '',
        viewedAt: viewerTimeMap.get(String(u._id)) || null,
    })).sort((a, b) => new Date(b.viewedAt || 0).getTime() - new Date(a.viewedAt || 0).getTime());

    return res.json({ ok: true, viewsCount: viewers.length, viewers });
});

router.delete('/stories/:storyId/items/:itemId', requireAuth, async (req, res) => {
    const story = await Story.findById(req.params.storyId);
    if (!story) return res.status(404).json({ ok: false, error: 'Story not found.' });
    const isOwner = String(story.authorId) === String(req.user._id);
    const canModerate = req.user.role === 'admin' || req.user.role === 'moderator';
    if (!isOwner && !canModerate) {
        return res.status(403).json({ ok: false, error: 'Forbidden.' });
    }
    const item = story.items.id(req.params.itemId);
    if (!item) return res.status(404).json({ ok: false, error: 'Story item not found.' });
    if (item.mediaId) await releaseMediaAsset(item.mediaId);
    story.items.pull({ _id: req.params.itemId });
    if (!story.items.length) {
        await Story.deleteOne({ _id: story._id });
    } else {
        await story.save();
    }
    return res.json({ ok: true });
});

/* ============================================================
   ALBUMS
============================================================ */
router.post('/albums', requireAuth, async (req, res) => {
    const title = sanitizePlain(req.body.title, 140);
    if (!title) return res.status(400).json({ ok: false, error: 'Album name is required.' });
    const album = await Album.create({
        ownerId: req.user._id,
        title,
        audience: req.body.audience || 'public',
        media: Array.isArray(req.body.media) ? req.body.media : [],
    });
    return res.status(201).json({ ok: true, album });
});

router.delete(
    '/albums/:id',
    requireAuth,
    requireOwnershipOrPerm((req) => Album.findById(req.params.id), PERMISSIONS.POST_MODERATE_ANY, 'ownerId'),
    async (req, res) => {
        for (const m of req.targetResource.media || []) {
            if (m.assetId) await releaseMediaAsset(m.assetId);
        }
        await Album.deleteOne({ _id: req.targetResource._id });
        return res.json({ ok: true });
    }
);

router.post('/albums/:id/set-profile-image', requireAuth, async (req, res) => {
    const { imageUrl, assetId, kind = 'avatar' } = req.body;
    if (!imageUrl) return res.status(400).json({ ok: false, error: 'Image URL required.' });
    const update = kind === 'cover'
        ? { coverUrl: imageUrl, coverMediaId: assetId || null }
        : { avatarUrl: imageUrl, avatarMediaId: assetId || null };
    await User.updateOne({ _id: req.user._id }, { $set: update });
    return res.json({ ok: true, ...update });
});

/* ============================================================
   PROFILE, ABOUT CRUD & SETTINGS (ALL 6 TABS)
============================================================ */
router.post('/profile/update', requireAuth, async (req, res) => {
    const allowed = {};
    if (typeof req.body.firstName === 'string') allowed.firstName = sanitizePlain(req.body.firstName, 60);
    if (typeof req.body.lastName === 'string') allowed.lastName = sanitizePlain(req.body.lastName, 60);
    if (typeof req.body.additionalName === 'string') allowed.additionalName = sanitizePlain(req.body.additionalName, 60);
    if (typeof req.body.headline === 'string') allowed.headline = sanitizePlain(req.body.headline, 140);
    if (typeof req.body.bio === 'string') allowed.bio = sanitizePlain(req.body.bio, 500);
    if (typeof req.body.designation === 'string') allowed.designation = sanitizePlain(req.body.designation, 100);
    if (typeof req.body.location === 'string') {
        allowed.location = sanitizePlain(req.body.location, 100);
        const inferred = inferGeoFromText(allowed.location);
        if (inferred) {
            allowed.geo = {
                lat: inferred.lat,
                lng: inferred.lng,
                label: allowed.location,
                city: inferred.city,
                state: inferred.state,
                country: inferred.country,
                source: 'manual',
                updatedAt: new Date(),
            };
        }
    }
    if (typeof req.body.relationshipStatus === 'string') allowed.relationshipStatus = sanitizePlain(req.body.relationshipStatus, 40);
    if (req.body.birthday === '' || req.body.birthday === null) {
        allowed.birthday = null;
    } else if (req.body.birthday) {
        const dt = new Date(req.body.birthday);
        if (!Number.isNaN(dt.getTime())) allowed.birthday = dt;
    }
    if (typeof req.body.hideBirthday === 'boolean') {
        allowed['privacyPrefs.hideBirthday'] = req.body.hideBirthday;
    } else if (req.body.hideBirthday === 'true' || req.body.hideBirthday === 'false') {
        allowed['privacyPrefs.hideBirthday'] = req.body.hideBirthday === 'true';
    }
    if (req.body.avatarUrl) {
        allowed.avatarUrl = req.body.avatarUrl;
        if (req.body.avatarMediaId) allowed.avatarMediaId = req.body.avatarMediaId;
    }
    if (req.body.coverUrl) {
        allowed.coverUrl = req.body.coverUrl;
        if (req.body.coverMediaId) allowed.coverMediaId = req.body.coverMediaId;
    }

    if (typeof req.body.username === 'string') {
        const cleanU = slugify(req.body.username).replace(/-/g, '');
        if (cleanU && cleanU !== req.user.username) {
            const exists = await User.exists({ username: cleanU, _id: { $ne: req.user._id } });
            if (exists) return res.status(400).json({ ok: false, error: 'Username is already taken.' });
            allowed.username = cleanU;
        }
    }

    const user = await User.findByIdAndUpdate(req.user._id, { $set: allowed }, { new: true }).lean();
    return res.json({ ok: true, user });
});

router.post('/profile/lock-toggle', requireAuth, async (req, res) => {
    const nextLocked = !req.user.isProfileLocked;
    await User.updateOne({ _id: req.user._id }, { $set: { isProfileLocked: nextLocked } });
    return res.json({ ok: true, isProfileLocked: nextLocked });
});

router.post('/profile/workplace', requireAuth, async (req, res) => {
    const company = sanitizePlain(req.body.company, 120);
    if (!company) return res.status(400).json({ ok: false, error: 'Company name is required.' });
    await User.updateOne(
        { _id: req.user._id },
        {
            $push: {
                workplaces: {
                    company,
                    title: sanitizePlain(req.body.title || '', 100),
                    startDate: sanitizePlain(req.body.startDate || '', 40),
                    endDate: sanitizePlain(req.body.endDate || 'Present', 40),
                    isCurrent: Boolean(req.body.isCurrent),
                },
            },
        }
    );
    return res.json({ ok: true });
});

router.patch('/profile/workplace/:itemId', requireAuth, async (req, res) => {
    const company = sanitizePlain(req.body.company, 120);
    if (!company) return res.status(400).json({ ok: false, error: 'Company name is required.' });
    await User.updateOne(
        { _id: req.user._id, 'workplaces._id': req.params.itemId },
        {
            $set: {
                'workplaces.$.company': company,
                'workplaces.$.title': sanitizePlain(req.body.title || '', 100),
                'workplaces.$.startDate': sanitizePlain(req.body.startDate || '', 40),
                'workplaces.$.endDate': sanitizePlain(req.body.endDate || 'Present', 40),
                'workplaces.$.isCurrent': Boolean(req.body.isCurrent),
            },
        }
    );
    return res.json({ ok: true });
});

router.post('/profile/education', requireAuth, async (req, res) => {
    const school = sanitizePlain(req.body.school, 140);
    if (!school) return res.status(400).json({ ok: false, error: 'School name is required.' });
    await User.updateOne(
        { _id: req.user._id },
        {
            $push: {
                educations: {
                    school,
                    degree: sanitizePlain(req.body.degree || '', 100),
                    fieldOfStudy: sanitizePlain(req.body.fieldOfStudy || '', 100),
                    startYear: sanitizePlain(req.body.startYear || '', 10),
                    endYear: sanitizePlain(req.body.endYear || '', 10),
                },
            },
        }
    );
    return res.json({ ok: true });
});

router.patch('/profile/education/:itemId', requireAuth, async (req, res) => {
    const school = sanitizePlain(req.body.school, 140);
    if (!school) return res.status(400).json({ ok: false, error: 'School name is required.' });
    await User.updateOne(
        { _id: req.user._id, 'educations._id': req.params.itemId },
        {
            $set: {
                'educations.$.school': school,
                'educations.$.degree': sanitizePlain(req.body.degree || '', 100),
                'educations.$.fieldOfStudy': sanitizePlain(req.body.fieldOfStudy || '', 100),
                'educations.$.startYear': sanitizePlain(req.body.startYear || '', 10),
                'educations.$.endYear': sanitizePlain(req.body.endYear || '', 10),
            },
        }
    );
    return res.json({ ok: true });
});

router.delete('/profile/workplace/:itemId', requireAuth, async (req, res) => {
    await User.updateOne({ _id: req.user._id }, { $pull: { workplaces: { _id: req.params.itemId } } });
    return res.json({ ok: true });
});

router.delete('/profile/education/:itemId', requireAuth, async (req, res) => {
    await User.updateOne({ _id: req.user._id }, { $pull: { educations: { _id: req.params.itemId } } });
    return res.json({ ok: true });
});

router.post('/profile/interests/toggle', requireAuth, async (req, res) => {
    const { pageId } = req.body;
    if (!pageId) return res.status(400).json({ ok: false, error: 'Page ID required.' });
    const exists = (req.user.interests || []).some((id) => String(id) === String(pageId));
    if (exists) {
        await User.updateOne({ _id: req.user._id }, { $pull: { interests: pageId } });
        return res.json({ ok: true, added: false });
    }
    await User.updateOne({ _id: req.user._id }, { $addToSet: { interests: pageId } });
    return res.json({ ok: true, added: true });
});

router.post('/settings/save', requireAuth, async (req, res) => {
    const { section, payload } = req.body;
    const setObj = {};

    if (section === 'account') {
        if (typeof payload.firstName === 'string' && payload.firstName.trim()) {
            setObj.firstName = sanitizePlain(payload.firstName, 60);
        }
        if (typeof payload.lastName === 'string') setObj.lastName = sanitizePlain(payload.lastName, 60);
        if (typeof payload.additionalName === 'string') setObj.additionalName = sanitizePlain(payload.additionalName, 60);
        if (typeof payload.bio === 'string') setObj.bio = sanitizePlain(payload.bio, 300);
        if (payload.birthday === '' || payload.birthday === null) {
            setObj.birthday = null;
        } else if (payload.birthday) {
            const dt = new Date(payload.birthday);
            if (!Number.isNaN(dt.getTime())) setObj.birthday = dt;
        }
        if (Array.isArray(payload.phones)) {
            setObj.phones = payload.phones.map((p) => sanitizePlain(p, 30)).filter(Boolean).slice(0, 5);
        }
        if (Array.isArray(payload.secondaryEmails)) {
            setObj.secondaryEmails = payload.secondaryEmails
                .map((e) => sanitizePlain(e, 120).toLowerCase())
                .filter((e) => e && e.includes('@') && e !== req.user.email)
                .slice(0, 5);
        }
        if (typeof payload.username === 'string' && payload.username.trim()) {
            const cleanU = slugify(payload.username.replace(/^@+/, '')).replace(/-/g, '');
            if (cleanU && cleanU !== req.user.username) {
                const exists = await User.exists({ username: cleanU, _id: { $ne: req.user._id } });
                if (exists) return res.status(400).json({ ok: false, error: 'Username is already taken.' });
                setObj.username = cleanU;
            }
        }
        if (typeof payload.allowTeamAdd === 'boolean') setObj['privacyPrefs.allowTeamAdd'] = payload.allowTeamAdd;
        if (payload.preferredLanguage && ['en', 'fr'].includes(String(payload.preferredLanguage))) {
            setObj.preferredLanguage = String(payload.preferredLanguage);
            res.cookie('social_lang', setObj.preferredLanguage, { maxAge: 365 * 24 * 60 * 60 * 1000, httpOnly: false, sameSite: 'lax' });
        }
        if (typeof payload.location === 'string') {
            const locText = sanitizePlain(payload.location, 140);
            setObj.location = locText;
            const pLat = Number(payload.geoLat);
            const pLng = Number(payload.geoLng);
            if (isValidCoordPair(pLat, pLng)) {
                setObj.geo = {
                    lat: pLat,
                    lng: pLng,
                    label: locText,
                    city: sanitizePlain(payload.geoCity || '', 60),
                    state: sanitizePlain(payload.geoState || '', 60),
                    country: sanitizePlain(payload.geoCountry || '', 60),
                    source: 'manual',
                    updatedAt: new Date(),
                };
            } else if (locText) {
                const inf = inferGeoFromText(locText);
                if (inf) {
                    setObj.geo = {
                        lat: inf.lat,
                        lng: inf.lng,
                        label: locText,
                        city: inf.city,
                        state: inf.state,
                        country: inf.country,
                        source: 'manual',
                        updatedAt: new Date(),
                    };
                }
            }
        }
    } else if (section === 'notifications') {
        for (const key of ['likesAndComments', 'replyToComments', 'subscriptions', 'birthdays', 'events', 'productEmails', 'feedbackEmails', 'pushNotifications', 'weeklySummary']) {
            if (typeof payload[key] === 'boolean') {
                if (key === 'weeklySummary' && req.user.planTier !== 'pro') continue;
                setObj[`notificationPrefs.${key}`] = payload[key];
            }
        }
        if (['daily', 'weekly', 'periodically', 'off'].includes(payload.emailFrequency)) {
            setObj['notificationPrefs.emailFrequency'] = payload.emailFrequency;
        }
    } else if (section === 'privacy') {
        for (const key of ['saveSearchHistory', 'autoplayVideos', 'searchEngineIndexing', 'searchByEmail', 'hideBirthday']) {
            if (typeof payload[key] === 'boolean') setObj[`privacyPrefs.${key}`] = payload[key];
        }
        if (Array.isArray(payload.permittedServices)) {
            setObj['privacyPrefs.permittedServices'] = payload.permittedServices
                .map((s) => sanitizePlain(s, 80))
                .filter(Boolean)
                .slice(0, 15);
        }
    } else if (section === 'communications') {
        if (['everyone', 'email_known', 'mutuals'].includes(payload.connectionRequestPolicy)) {
            setObj['communicationPrefs.connectionRequestPolicy'] = payload.connectionRequestPolicy;
        }
        for (const key of ['messageRequestNotifications', 'allowGroupAddByConnections', 'allowSponsoredMessages']) {
            if (typeof payload[key] === 'boolean') setObj[`communicationPrefs.${key}`] = payload[key];
        }
        for (const key of ['searchEngineIndexing', 'searchByEmail']) {
            if (typeof payload[key] === 'boolean') setObj[`privacyPrefs.${key}`] = payload[key];
        }
    } else if (section === 'messaging') {
        for (const key of ['invitationsFromNetwork', 'replyToComments', 'pageActivityMessages', 'personaliseTips', 'readReceiptsAndTyping', 'messageSuggestions', 'messageNudges']) {
            if (typeof payload[key] === 'boolean') setObj[`messagingPrefs.${key}`] = payload[key];
        }
        if (typeof payload.messageRequestNotifications === 'boolean') {
            setObj['communicationPrefs.messageRequestNotifications'] = payload.messageRequestNotifications;
        }
        if (typeof payload.allowGroupAddByConnections === 'boolean') {
            setObj['communicationPrefs.allowGroupAddByConnections'] = payload.allowGroupAddByConnections;
        }
    } else {
        return res.status(400).json({ ok: false, error: 'Unknown settings section.' });
    }

    await User.updateOne({ _id: req.user._id }, { $set: setObj });
    return res.json({ ok: true, message: 'Settings saved.' });
});

router.get('/profile/export', requireAuth, async (req, res) => {
    const [user, posts, albums, messages] = await Promise.all([
        User.findById(req.user._id).lean(),
        Post.find({ authorId: req.user._id }).lean(),
        Album.find({ ownerId: req.user._id }).lean(),
        Message.find({ senderId: req.user._id }).limit(500).lean(),
    ]);
    res.setHeader('Content-Disposition', `attachment; filename="grovia-data-${req.user.username}.json"`);
    res.setHeader('Content-Type', 'application/json');
    return res.send(JSON.stringify({ exportedAt: new Date().toISOString(), user, posts, albums, messages }, null, 2));
});

router.delete('/profile/search-history', requireAuth, async (req, res) => {
    await User.updateOne({ _id: req.user._id }, { $set: { searchHistory: [] } });
    return res.json({ ok: true });
});

router.post('/profile/close-account', requireAuth, async (req, res) => {
    if (!req.body.confirmDelete) return res.status(400).json({ ok: false, error: 'Please confirm account closure.' });
    const user = await User.findById(req.user._id).select('+passwordHash');
    if (req.body.password) {
        const ok = await bcrypt.compare(req.body.password, user.passwordHash);
        if (!ok) return res.status(401).json({ ok: false, error: 'Incorrect password.' });
    }
    user.status = 'deactivated';
    await user.save();
    req.session.destroy(() => {
        res.clearCookie('connect.sid');
        return res.json({ ok: true, redirect: '/sign-in' });
    });
});

/* ============================================================
   CONNECTIONS, FOLLOWS, BLOCKS, MUTES
============================================================ */
router.post('/connections/request', requireAuth, requirePermission(PERMISSIONS.CONNECTION_MANAGE), async (req, res) => {
    const { recipientId, knownEmail } = req.body;
    if (!recipientId || String(recipientId) === String(req.user._id)) {
        return res.status(400).json({ ok: false, error: 'Invalid recipient.' });
    }
    const existing = await Connection.findOne({
        $or: [
            { requesterId: req.user._id, recipientId },
            { requesterId: recipientId, recipientId: req.user._id },
        ],
    });
    if (existing) {
        if (existing.status === 'blocked') return res.status(403).json({ ok: false, error: 'Unable to connect.' });
        return res.json({ ok: true, status: existing.status, connection: existing });
    }

    const recipient = await User.findById(recipientId)
        .select('email secondaryEmails communicationPrefs status')
        .lean();
    if (!recipient || recipient.status !== 'active') {
        return res.status(404).json({ ok: false, error: 'User not found.' });
    }

    const policy = recipient.communicationPrefs?.connectionRequestPolicy || 'everyone';
    if (policy === 'mutuals') {
        const [myConns, theirConns] = await Promise.all([
            Connection.find({ $or: [{ requesterId: req.user._id }, { recipientId: req.user._id }], status: 'accepted' }).lean(),
            Connection.find({ $or: [{ requesterId: recipientId }, { recipientId }], status: 'accepted' }).lean(),
        ]);
        const mySet = new Set(myConns.map((c) => String(c.requesterId) === String(req.user._id) ? String(c.recipientId) : String(c.requesterId)));
        const hasMutual = theirConns.some((c) => {
            const other = String(c.requesterId) === String(recipientId) ? String(c.recipientId) : String(c.requesterId);
            return mySet.has(other);
        });
        if (!hasMutual) {
            return res.status(403).json({
                ok: false,
                error: 'This member only accepts connection requests from mutual connections.',
            });
        }
    } else if (policy === 'email_known') {
        const validEmails = [recipient.email, ...(recipient.secondaryEmails || [])].map((e) => String(e || '').toLowerCase());
        const supplied = String(knownEmail || '').trim().toLowerCase();
        if (!supplied || !validEmails.includes(supplied)) {
            return res.status(403).json({
                ok: false,
                requiresEmailCheck: true,
                error: 'This member requires you to verify their email address before connecting.',
            });
        }
    }

    const conn = await Connection.create({
        requesterId: req.user._id,
        recipientId,
        status: 'pending',
    });
    invalidateRecommendations(req.user._id);

    await createNotification({
        recipientId,
        actorId: req.user._id,
        type: 'friend_request',
        targetType: 'connection',
        targetId: conn._id,
        message: `${req.user.fullName} sent you a friend request.`,
        actionUrl: '/my-profile-connections',
    });

    return res.status(201).json({ ok: true, status: 'pending', connection: conn });
});

router.post('/connections/:id/respond', requireAuth, async (req, res) => {
    const { action } = req.body; // 'accept' | 'decline'
    const conn = await Connection.findOne({ _id: req.params.id, recipientId: req.user._id, status: 'pending' });
    if (!conn) return res.status(404).json({ ok: false, error: 'Connection request not found.' });

    if (action === 'accept') {
        conn.status = 'accepted';
        await conn.save();
        await Promise.all([
            User.updateOne({ _id: conn.requesterId }, { $inc: { connectionsCount: 1 } }),
            User.updateOne({ _id: conn.recipientId }, { $inc: { connectionsCount: 1 } }),
            Follow.updateOne({ followerId: conn.requesterId, targetType: 'user', targetId: conn.recipientId }, { $setOnInsert: { followerId: conn.requesterId, targetType: 'user', targetId: conn.recipientId } }, { upsert: true }),
            Follow.updateOne({ followerId: conn.recipientId, targetType: 'user', targetId: conn.requesterId }, { $setOnInsert: { followerId: conn.recipientId, targetType: 'user', targetId: conn.requesterId } }, { upsert: true }),
        ]);
        invalidateRecommendations(conn.requesterId);
        invalidateRecommendations(conn.recipientId);

        await createNotification({
            recipientId: conn.requesterId,
            actorId: req.user._id,
            type: 'friend_accept',
            targetType: 'user',
            targetId: req.user._id,
            message: `${req.user.fullName} accepted your connection request.`,
            actionUrl: `/u/${req.user.username}`,
        });
    } else {
        conn.status = 'declined';
        await conn.save();
    }

    return res.json({ ok: true, status: conn.status });
});

router.delete('/connections/:id', requireAuth, async (req, res) => {
    const conn = await Connection.findOne({
        _id: req.params.id,
        $or: [{ requesterId: req.user._id }, { recipientId: req.user._id }],
    });
    if (!conn) return res.status(404).json({ ok: false, error: 'Connection not found.' });
    if (conn.status === 'accepted') {
        await Promise.all([
            User.updateOne({ _id: conn.requesterId, connectionsCount: { $gt: 0 } }, { $inc: { connectionsCount: -1 } }),
            User.updateOne({ _id: conn.recipientId, connectionsCount: { $gt: 0 } }, { $inc: { connectionsCount: -1 } }),
        ]);
    }
    await Connection.deleteOne({ _id: conn._id });
    invalidateRecommendations(req.user._id);
    return res.json({ ok: true });
});

router.post('/users/:id/follow', requireAuth, async (req, res) => {
    const targetId = req.params.id;
    if (String(targetId) === String(req.user._id)) {
        return res.status(400).json({ ok: false, error: 'Cannot follow yourself.' });
    }
    const targetUser = await User.findById(targetId).select('_id status followersCount role isFounder').lean();
    if (!targetUser || targetUser.status !== 'active') {
        return res.status(404).json({ ok: false, error: 'User not found.' });
    }

    const isProtectedAdmin = Boolean(targetUser.isFounder || targetUser.role === 'admin' || targetUser.role === 'super_admin');
    const allowUnfollowAdmin = Boolean(req.platformConfig?.allowUnfollowAdmin);
    const viewerIsAdmin = req.user.role === 'admin' || req.user.role === 'super_admin';

    const existing = await Follow.findOne({ followerId: req.user._id, targetType: 'user', targetId });
    if (existing) {
        if (isProtectedAdmin && !allowUnfollowAdmin && !viewerIsAdmin) {
            return res.status(403).json({
                ok: false,
                error: 'You cannot unfollow Grovia admin accounts unless permitted by an administrator.',
            });
        }
        await Follow.deleteOne({ _id: existing._id });
        const [viewerDoc, targetDoc] = await Promise.all([
            User.findOneAndUpdate(
                { _id: req.user._id, followingCount: { $gt: 0 } },
                { $inc: { followingCount: -1 } },
                { new: true, select: 'followingCount' }
            ).lean(),
            User.findOneAndUpdate(
                { _id: targetId, followersCount: { $gt: 0 } },
                { $inc: { followersCount: -1 } },
                { new: true, select: 'followersCount' }
            ).lean(),
        ]);
        invalidateRecommendations(req.user._id);
        return res.json({
            ok: true,
            following: false,
            canUnfollow: !(isProtectedAdmin && !allowUnfollowAdmin && !viewerIsAdmin),
            followersCount: targetDoc?.followersCount ?? Math.max(0, (targetUser.followersCount || 0) - 1),
            followingCount: viewerDoc?.followingCount ?? Math.max(0, (req.user.followingCount || 0) - 1),
        });
    }

    await Follow.create({ followerId: req.user._id, targetType: 'user', targetId });
    const [viewerDoc, targetDoc] = await Promise.all([
        User.findByIdAndUpdate(
            req.user._id,
            { $inc: { followingCount: 1 } },
            { new: true, select: 'followingCount' }
        ).lean(),
        User.findByIdAndUpdate(
            targetId,
            { $inc: { followersCount: 1 } },
            { new: true, select: 'followersCount' }
        ).lean(),
    ]);
    invalidateRecommendations(req.user._id);

    const actorName = [req.user.firstName, req.user.lastName].filter(Boolean).join(' ') || req.user.username;
    await createNotification({
        recipientId: targetId,
        actorId: req.user._id,
        type: 'follow',
        targetType: 'user',
        targetId: req.user._id,
        message: `${actorName} started following you.`,
        actionUrl: `/u/${req.user.username}`,
        groupKey: `follow:${targetId}:${req.user._id}`,
    });

    return res.json({
        ok: true,
        following: true,
        canUnfollow: !(isProtectedAdmin && !allowUnfollowAdmin && !viewerIsAdmin),
        followersCount: targetDoc?.followersCount ?? ((targetUser.followersCount || 0) + 1),
        followingCount: viewerDoc?.followingCount ?? ((req.user.followingCount || 0) + 1),
    });
});

router.post('/users/:id/block', requireAuth, async (req, res) => {
    const targetId = req.params.id;
    if (String(targetId) === String(req.user._id)) return res.status(400).json({ ok: false, error: 'Cannot block yourself.' });
    await Connection.findOneAndUpdate(
        {
            $or: [
                { requesterId: req.user._id, recipientId: targetId },
                { requesterId: targetId, recipientId: req.user._id },
            ],
        },
        { $set: { requesterId: req.user._id, recipientId: targetId, status: 'blocked', blockedBy: req.user._id } },
        { upsert: true }
    );
    await Follow.deleteMany({
        $or: [
            { followerId: req.user._id, targetId },
            { followerId: targetId, targetId: req.user._id },
        ],
    });
    const [myFoll, theirFoll, myConn, theirConn] = await Promise.all([
        Follow.countDocuments({ followerId: req.user._id, targetType: 'user' }),
        Follow.countDocuments({ targetType: 'user', targetId }),
        Connection.countDocuments({ $or: [{ requesterId: req.user._id }, { recipientId: req.user._id }], status: 'accepted' }),
        Connection.countDocuments({ $or: [{ requesterId: targetId }, { recipientId: targetId }], status: 'accepted' }),
    ]);
    await Promise.all([
        User.updateOne({ _id: req.user._id }, { $set: { followingCount: myFoll, connectionsCount: myConn } }),
        User.updateOne({ _id: targetId }, { $set: { followersCount: theirFoll, connectionsCount: theirConn } }),
    ]);
    invalidateRecommendations(req.user._id);
    invalidateRecommendations(targetId);
    return res.json({ ok: true, blocked: true });
});

router.post('/users/:id/unblock', requireAuth, async (req, res) => {
    const targetId = req.params.id;
    await Connection.deleteOne({
        $or: [
            { requesterId: req.user._id, recipientId: targetId },
            { requesterId: targetId, recipientId: req.user._id },
        ],
        status: 'blocked',
        blockedBy: req.user._id,
    });
    invalidateRecommendations(req.user._id);
    invalidateRecommendations(targetId);
    return res.json({ ok: true, blocked: false });
});

router.post('/users/:id/mute', requireAuth, async (req, res) => {
    await User.updateOne({ _id: req.user._id }, { $addToSet: { 'notificationPrefs.mutedUserIds': req.params.id } });
    return res.json({ ok: true, muted: true });
});

router.post('/preferences/language', async (req, res) => {
    const lang = normalizeLanguage(req.body?.language || req.body?.lang || 'en');
    res.cookie('social_lang', lang, { maxAge: 365 * 24 * 60 * 60 * 1000, httpOnly: false, sameSite: 'lax' });
    if (req.user) {
        await User.updateOne({ _id: req.user._id }, { $set: { preferredLanguage: lang } }).catch(() => {});
    }
    return res.json({ ok: true, language: lang });
});

router.get('/recommendations/people', requireAuth, async (req, res) => {
    const users = await getPeopleYouMayKnow(req.user._id, Number(req.query.limit) || 8, req.viewerGeo || null);
    return res.json({ ok: true, users });
});

/* ============================================================
   GROUPS, PAGES & EVENTS
============================================================ */
function normalizeOptionalUrl(raw) {
    const clean = sanitizePlain(raw || '', 240);
    if (!clean) return '';
    if (/^https?:\/\//i.test(clean)) return clean;
    if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(clean)) return `https://${clean}`;
    return clean;
}

router.get('/groups', async (req, res) => {
    const groups = await queryGroups({
        viewerId: req.user?._id || null,
        viewerLocation: req.user?.location || 'Lagos, Nigeria',
        tab: String(req.query.tab || 'suggested'),
        sort: String(req.query.sort || 'SG'),
        limit: Math.min(48, Math.max(1, Number(req.query.limit) || 24)),
    });
    return res.json({ ok: true, groups });
});

router.post('/groups', requireAuth, requirePermission(PERMISSIONS.GROUP_CREATE), async (req, res) => {
    const name = sanitizePlain(req.body.name, 140);
    if (!name) return res.status(400).json({ ok: false, error: 'Group name is required.' });
    const slug = `${slugify(name)}-${Date.now().toString(36)}`;
    const group = await Group.create({
        name,
        slug,
        description: sanitizePlain(req.body.description || '', 2000),
        privacy: req.body.privacy === 'private' ? 'private' : 'public',
        avatarUrl: req.body.avatarUrl || '/images/logo/13.svg',
        avatarMediaId: req.body.avatarMediaId || null,
        coverUrl: req.body.coverUrl || '/images/bg/01.jpg',
        category: sanitizePlain(req.body.category || 'General', 60),
        location: sanitizePlain(req.body.location || '', 120),
        creatorId: req.user._id,
        membersCount: 1,
    });
    await GroupMember.create({ groupId: group._id, userId: req.user._id, role: 'owner', status: 'active' });

    const invitedIds = Array.isArray(req.body.invitedUserIds) ? req.body.invitedUserIds : [];
    for (const tid of invitedIds.slice(0, 15)) {
        if (!tid || String(tid) === String(req.user._id)) continue;
        await createNotification({
            recipientId: tid,
            actorId: req.user._id,
            type: 'group_invite',
            targetType: 'group',
            targetId: group._id,
            message: `${req.user.fullName} invited you to join ${group.name}.`,
            actionUrl: `/groups/${group.slug}`,
        }).catch(() => {});
    }
    return res.status(201).json({ ok: true, group, redirect: `/groups/${group.slug}` });
});

router.patch('/groups/:id', requireAuth, async (req, res) => {
    const group = await Group.findById(req.params.id);
    if (!group) return res.status(404).json({ ok: false, error: 'Group not found.' });
    const mem = await GroupMember.findOne({ groupId: group._id, userId: req.user._id, status: 'active' }).lean();
    if (!mem || !['owner', 'moderator'].includes(mem.role)) {
        return res.status(403).json({ ok: false, error: 'Only group moderators or owners can edit group details.' });
    }
    if (typeof req.body.name === 'string' && req.body.name.trim()) group.name = sanitizePlain(req.body.name, 140);
    if (typeof req.body.description === 'string') group.description = sanitizePlain(req.body.description, 2000);
    if (['public', 'private'].includes(req.body.privacy)) group.privacy = req.body.privacy;
    if (typeof req.body.category === 'string') group.category = sanitizePlain(req.body.category, 60);
    if (typeof req.body.location === 'string') group.location = sanitizePlain(req.body.location, 120);
    if (req.body.avatarUrl) group.avatarUrl = req.body.avatarUrl;
    if (req.body.coverUrl) group.coverUrl = req.body.coverUrl;
    await group.save();
    return res.json({ ok: true, group });
});

router.post('/groups/:id/join', requireAuth, async (req, res) => {
    const group = await Group.findById(req.params.id);
    if (!group) return res.status(404).json({ ok: false, error: 'Group not found.' });

    const existing = await GroupMember.findOne({ groupId: group._id, userId: req.user._id });
    if (existing) {
        if (existing.status === 'banned') return res.status(403).json({ ok: false, error: 'You are banned from this group.' });
        return res.json({ ok: true, status: existing.status, membersCount: group.membersCount });
    }
    const status = group.privacy === 'private' ? 'pending' : 'active';
    await GroupMember.create({ groupId: group._id, userId: req.user._id, role: 'member', status });
    if (status === 'active') {
        await Group.updateOne({ _id: group._id }, { $inc: { membersCount: 1 } });
        group.membersCount += 1;
    } else {
        await createNotification({
            recipientId: group.creatorId,
            actorId: req.user._id,
            type: 'group_invite',
            targetType: 'group',
            targetId: group._id,
            message: `${req.user.fullName} requested to join ${group.name}.`,
            actionUrl: `/groups/${group.slug}`,
        }).catch(() => {});
    }
    return res.json({ ok: true, status, membersCount: group.membersCount });
});

router.post('/groups/:id/leave', requireAuth, async (req, res) => {
    const removed = await GroupMember.findOneAndDelete({ groupId: req.params.id, userId: req.user._id, role: { $ne: 'owner' } });
    if (removed && removed.status === 'active') {
        await Group.updateOne({ _id: req.params.id, membersCount: { $gt: 0 } }, { $inc: { membersCount: -1 } });
    }
    return res.json({ ok: true });
});

router.post('/groups/:groupId/members/:userId/approve', requireAuth, requireGroupRole('moderator'), async (req, res) => {
    const member = await GroupMember.findOneAndUpdate(
        { groupId: req.params.groupId, userId: req.params.userId, status: 'pending' },
        { $set: { status: 'active' } },
        { new: true }
    );
    if (member) {
        const grp = await Group.findByIdAndUpdate(req.params.groupId, { $inc: { membersCount: 1 } }, { new: true }).lean();
        if (grp) {
            await createNotification({
                recipientId: req.params.userId,
                actorId: req.user._id,
                type: 'group_invite',
                targetType: 'group',
                targetId: grp._id,
                message: `Your request to join ${grp.name} was approved.`,
                actionUrl: `/groups/${grp.slug}`,
            }).catch(() => {});
        }
    }
    return res.json({ ok: true, member });
});

router.post('/groups/:groupId/members/:userId/decline', requireAuth, requireGroupRole('moderator'), async (req, res) => {
    const removed = await GroupMember.findOneAndDelete({
        groupId: req.params.groupId,
        userId: req.params.userId,
        role: { $ne: 'owner' },
    });
    if (removed && removed.status === 'active') {
        await Group.updateOne({ _id: req.params.groupId, membersCount: { $gt: 0 } }, { $inc: { membersCount: -1 } });
    }
    return res.json({ ok: true });
});

router.post('/groups/:id/invite', requireAuth, async (req, res) => {
    const group = await Group.findById(req.params.id).lean();
    if (!group) return res.status(404).json({ ok: false, error: 'Group not found.' });
    const member = await GroupMember.exists({ groupId: group._id, userId: req.user._id, status: 'active' });
    if (!member) return res.status(403).json({ ok: false, error: 'Join the group before inviting others.' });

    const recipientIds = Array.isArray(req.body.userIds) ? req.body.userIds : (req.body.userId ? [req.body.userId] : []);
    let sent = 0;
    for (const rid of recipientIds.slice(0, 20)) {
        if (!rid || String(rid) === String(req.user._id)) continue;
        await createNotification({
            recipientId: rid,
            actorId: req.user._id,
            type: 'group_invite',
            targetType: 'group',
            targetId: group._id,
            message: `${req.user.fullName} invited you to join ${group.name}.`,
            actionUrl: `/groups/${group.slug}`,
        }).catch(() => {});
        sent += 1;
    }
    return res.json({ ok: true, sent });
});

router.get('/pages', async (req, res) => {
    const pages = await queryPages({
        viewerId: req.user?._id || null,
        tab: String(req.query.tab || 'discover'),
        category: String(req.query.category || ''),
        limit: Math.min(48, Math.max(1, Number(req.query.limit) || 24)),
    });
    return res.json({ ok: true, pages });
});

router.post('/pages', requireAuth, requirePermission(PERMISSIONS.PAGE_CREATE), async (req, res) => {
    const pageName = sanitizePlain(req.body.pageName, 140);
    const displayName = sanitizePlain(req.body.displayName || pageName, 140);
    const email = sanitizePlain(req.body.email, 140).toLowerCase();
    if (!pageName || !displayName || !email) {
        return res.status(400).json({ ok: false, error: 'Page name, display name, and email are required.' });
    }

    const slug = `${slugify(pageName)}-${Date.now().toString(36)}`;
    const page = await Page.create({
        ownerId: req.user._id,
        roles: [{ userId: req.user._id, role: 'owner' }],
        pageName,
        slug,
        displayName,
        email,
        category: sanitizePlain(req.body.category || 'Technology', 60),
        websiteUrl: normalizeOptionalUrl(req.body.websiteUrl),
        phone: sanitizePlain(req.body.phone || '', 40),
        about: sanitizePlain(req.body.about || '', 300),
        avatarUrl: req.body.avatarUrl || '/images/logo/04.svg',
        coverUrl: req.body.coverUrl || '/images/bg/01.jpg',
        followersCount: 1,
        socialLinks: {
            facebook: normalizeOptionalUrl(req.body.facebook),
            twitter: normalizeOptionalUrl(req.body.twitter),
            instagram: normalizeOptionalUrl(req.body.instagram),
            pinterest: normalizeOptionalUrl(req.body.pinterest),
        },
    });
    await Follow.create({ followerId: req.user._id, targetType: 'page', targetId: page._id }).catch(() => {});
    return res.status(201).json({ ok: true, page, redirect: `/pages/${page.slug}` });
});

router.patch('/pages/:id', requireAuth, async (req, res) => {
    const page = await Page.findById(req.params.id);
    if (!page) return res.status(404).json({ ok: false, error: 'Page not found.' });
    const isManager = String(page.ownerId) === String(req.user._id)
        || (page.roles || []).some((r) => String(r.userId) === String(req.user._id) && ['owner', 'editor'].includes(r.role));
    if (!isManager) return res.status(403).json({ ok: false, error: 'Only page managers can edit this page.' });

    if (typeof req.body.pageName === 'string' && req.body.pageName.trim()) page.pageName = sanitizePlain(req.body.pageName, 140);
    if (typeof req.body.displayName === 'string' && req.body.displayName.trim()) page.displayName = sanitizePlain(req.body.displayName, 140);
    if (typeof req.body.email === 'string' && req.body.email.trim()) page.email = sanitizePlain(req.body.email, 140).toLowerCase();
    if (typeof req.body.category === 'string' && req.body.category.trim()) page.category = sanitizePlain(req.body.category, 60);
    if (typeof req.body.websiteUrl === 'string') page.websiteUrl = normalizeOptionalUrl(req.body.websiteUrl);
    if (typeof req.body.phone === 'string') page.phone = sanitizePlain(req.body.phone, 40);
    if (typeof req.body.about === 'string') page.about = sanitizePlain(req.body.about, 300);
    if (req.body.avatarUrl) page.avatarUrl = req.body.avatarUrl;
    if (req.body.coverUrl) page.coverUrl = req.body.coverUrl;
    if (typeof req.body.facebook === 'string') page.socialLinks.facebook = normalizeOptionalUrl(req.body.facebook);
    if (typeof req.body.twitter === 'string') page.socialLinks.twitter = normalizeOptionalUrl(req.body.twitter);
    if (typeof req.body.instagram === 'string') page.socialLinks.instagram = normalizeOptionalUrl(req.body.instagram);
    if (typeof req.body.pinterest === 'string') page.socialLinks.pinterest = normalizeOptionalUrl(req.body.pinterest);
    await page.save();
    return res.json({ ok: true, page });
});

router.post('/pages/:id/follow', requireAuth, async (req, res) => {
    const existing = await Follow.findOne({ followerId: req.user._id, targetType: 'page', targetId: req.params.id });
    if (existing) {
        await Follow.deleteOne({ _id: existing._id });
        const page = await Page.findByIdAndUpdate(
            { _id: req.params.id },
            { $inc: { followersCount: -1 } },
            { new: true }
        ).lean();
        if (page && page.followersCount < 0) {
            await Page.updateOne({ _id: page._id }, { $set: { followersCount: 0 } });
        }
        return res.json({ ok: true, following: false, followersCount: Math.max(0, page?.followersCount || 0) });
    }
    await Follow.create({ followerId: req.user._id, targetType: 'page', targetId: req.params.id });
    const page = await Page.findByIdAndUpdate(req.params.id, { $inc: { followersCount: 1 } }, { new: true }).lean();
    return res.json({ ok: true, following: true, followersCount: page?.followersCount || 1 });
});

router.get('/events', async (req, res) => {
    const result = await queryEvents({
        viewerId: req.user?._id || null,
        tab: String(req.query.tab || 'top'),
        category: String(req.query.category || ''),
        from: String(req.query.from || ''),
        to: String(req.query.to || ''),
        limit: Math.min(48, Math.max(1, Number(req.query.limit) || 24)),
        viewerGeo: req.viewerGeo || null,
        timeZone: req.viewerTimeZone || null,
        lang: req.viewerLang || 'en',
    });
    return res.json({ ok: true, ...result });
});

function parseEventStartAt(startDateStr, startTimeStr) {
    const fallback = new Date(Date.now() + 86400000);
    const dStr = String(startDateStr || '').trim();
    if (!dStr) return fallback;

    let base = new Date(dStr);
    const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dStr);
    if (ymd) {
        base = new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]), 9, 0, 0, 0);
    } else if (Number.isNaN(base.getTime())) {
        return fallback;
    }

    const tStr = String(startTimeStr || '').trim();
    const tMatch = /^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i.exec(tStr);
    if (tMatch) {
        let hrs = Number(tMatch[1]);
        const mins = Number(tMatch[2]);
        const ampm = tMatch[3] ? tMatch[3].toUpperCase() : null;
        if (ampm === 'PM' && hrs < 12) hrs += 12;
        if (ampm === 'AM' && hrs === 12) hrs = 0;
        if (hrs >= 0 && hrs <= 23 && mins >= 0 && mins <= 59) {
            base.setHours(hrs, mins, 0, 0);
        }
    }
    return Number.isNaN(base.getTime()) ? fallback : base;
}

router.post('/events', requireAuth, requirePermission(PERMISSIONS.EVENT_CREATE), async (req, res) => {
    const title = sanitizePlain(req.body.title, 180);
    if (!title) return res.status(400).json({ ok: false, error: 'Event title is required.' });
    const slug = `${slugify(title)}-${Date.now().toString(36)}`;
    const startAt = parseEventStartAt(req.body.startDate, req.body.startTime);
    const isOnline = Boolean(req.body.isOnline) || /online/i.test(req.body.location || '');
    const attachments = Array.isArray(req.body.attachments) ? req.body.attachments : [];
    const coverFromAttachment = attachments.find((a) => a && a.url)?.url || '';
    const locationText = sanitizePlain(req.body.location || 'Online', 200);
    let eventGeo = null;
    if (req.body.geo && isValidCoordPair(req.body.geo.lat, req.body.geo.lng)) {
        eventGeo = {
            lat: Number(req.body.geo.lat),
            lng: Number(req.body.geo.lng),
            label: sanitizePlain(req.body.geo.label || locationText, 140),
            city: sanitizePlain(req.body.geo.city || '', 60),
            state: sanitizePlain(req.body.geo.state || '', 60),
            country: sanitizePlain(req.body.geo.country || '', 60),
            postcode: sanitizePlain(req.body.geo.postcode || '', 24),
            source: sanitizePlain(req.body.geo.source || 'manual', 20),
        };
    } else if (!isOnline) {
        eventGeo = inferGeoFromText(locationText);
    }

    const event = await Event.create({
        creatorId: req.user._id,
        groupId: req.body.groupId || null,
        title,
        slug,
        description: sanitizePlain(req.body.description || '', 3000),
        startDate: sanitizePlain(req.body.startDate || '', 60),
        startTime: sanitizePlain(req.body.startTime || '', 40),
        startAt: Number.isNaN(startAt.getTime()) ? new Date() : startAt,
        durationText: sanitizePlain(req.body.durationText || '1hr', 40),
        location: locationText,
        ...(eventGeo ? { geo: eventGeo } : {}),
        isOnline,
        venueBadge: sanitizePlain(req.body.venueBadge || (isOnline ? 'Online' : ''), 40),
        category: sanitizePlain(req.body.category || 'General', 60),
        eventTypeLabel: sanitizePlain(req.body.eventTypeLabel || (isOnline ? 'Online' : 'Public'), 40),
        entryFeeLabel: sanitizePlain(req.body.entryFeeLabel || 'Free', 40),
        ticketPrice: sanitizePlain(req.body.ticketPrice || 'Free', 40),
        organizerName: sanitizePlain(req.body.organizerName || req.user.fullName, 120),
        coverUrl: coverFromAttachment || req.body.coverUrl || '/images/events/06.jpg',
        attachments,
        invitedEmails: String(req.body.guestEmail || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
        goingCount: 1,
    });
    await EventRsvp.create({ eventId: event._id, userId: req.user._id, status: 'going' });
    return res.status(201).json({ ok: true, event, redirect: `/events/${event._id}` });
});

router.post('/events/:id/rsvp', requireAuth, async (req, res) => {
    const requestedStatus = ['going', 'interested', 'not_going'].includes(req.body.status) ? req.body.status : 'interested';
    const event = await Event.findById(req.params.id);
    if (!event) return res.status(404).json({ ok: false, error: 'Event not found.' });

    const prev = await EventRsvp.findOne({ eventId: event._id, userId: req.user._id });
    let nextStatus = requestedStatus;
    if (prev && req.body.toggle && prev.status === requestedStatus) {
        nextStatus = 'not_going';
    }

    if (prev) {
        if (prev.status === 'going') event.goingCount = Math.max(0, event.goingCount - 1);
        if (prev.status === 'interested') event.interestedCount = Math.max(0, event.interestedCount - 1);
        prev.status = nextStatus;
        await prev.save();
    } else if (nextStatus !== 'not_going') {
        await EventRsvp.create({ eventId: event._id, userId: req.user._id, status: nextStatus });
    }

    if (nextStatus === 'going') event.goingCount += 1;
    if (nextStatus === 'interested') event.interestedCount += 1;
    await event.save();

    return res.json({
        ok: true,
        status: nextStatus,
        goingCount: event.goingCount,
        interestedCount: event.interestedCount,
    });
});

/* ============================================================
   MESSAGING & WEBRTC SIGNALING
============================================================ */
router.post('/conversations/direct', requireAuth, async (req, res) => {
    try {
        const conv = await getOrCreateDirectConversation(req.user._id, req.body.recipientId);
        return res.json({ ok: true, conversation: conv });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

router.post('/conversations/group', requireAuth, async (req, res) => {
    const participantIds = Array.from(new Set([String(req.user._id), ...(req.body.participantIds || []).map(String)]));
    if (participantIds.length < 2) return res.status(400).json({ ok: false, error: 'Select at least one recipient.' });
    const conv = await Conversation.create({
        type: participantIds.length > 2 ? 'group' : 'direct',
        title: sanitizePlain(req.body.title || '', 100),
        participants: participantIds.map((uid) => ({
            userId: uid,
            role: uid === String(req.user._id) ? 'admin' : 'member',
        })),
    });
    return res.status(201).json({ ok: true, conversation: conv });
});

// In-memory typing presence map (conversationId -> Map<userId, { userId, userName, avatarUrl, expiresAt }>)
const conversationTypingMap = new Map();

function getActiveConversationTypers(conversationId, excludeUserId) {
    const cid = String(conversationId);
    const map = conversationTypingMap.get(cid);
    if (!map) return [];
    const now = Date.now();
    const out = [];
    for (const [uid, entry] of map.entries()) {
        if (entry.expiresAt <= now) {
            map.delete(uid);
        } else if (String(uid) !== String(excludeUserId)) {
            out.push({
                userId: entry.userId,
                userName: entry.userName,
                avatarUrl: entry.avatarUrl,
            });
        }
    }
    if (map.size === 0) conversationTypingMap.delete(cid);
    return out;
}

async function localizeMessagesForViewer(messages, viewerLang = 'en') {
    const target = normalizeLanguage(viewerLang);
    return Promise.all((messages || []).map(async (m) => {
        if (!m || !m.body) return m;
        const tr = await resolveTextForViewer(m, 'body', target);
        return tr.isTranslated
            ? { ...m, _translation: tr }
            : m;
    }));
}

router.get('/conversations/:id/messages', requireAuth, async (req, res) => {
    const conv = await Conversation.findOne({ _id: req.params.id, 'participants.userId': req.user._id })
        .populate('participants.userId', 'firstName lastName username avatarUrl headline lastActiveAt isVerifiedBadge planTier')
        .lean();
    if (!conv) return res.status(403).json({ ok: false, error: 'Access denied.' });

    const rawMessages = await Message.find({
        conversationId: req.params.id,
        deletedForUserIds: { $ne: req.user._id },
    })
        .sort({ createdAt: 1 })
        .limit(80)
        .populate('senderId', 'firstName lastName username avatarUrl isVerifiedBadge planTier')
        .populate({
            path: 'sharedPostId',
            select: 'title content type media poll externalVideoUrl locationCheckIn authorId createdAt',
            populate: { path: 'authorId', select: 'firstName lastName username avatarUrl isVerifiedBadge planTier' },
        })
        .lean();
    const messages = await localizeMessagesForViewer(rawMessages, req.viewerLang || 'en');

    const viewerIdStr = String(req.user._id);
    const unreadIncoming = messages.filter(
        (m) => String(m.senderId?._id || m.senderId) !== viewerIdStr
            && !(m.readBy || []).some((id) => String(id) === viewerIdStr)
    );
    const unreadFirstMessageId = unreadIncoming.length ? String(unreadIncoming[0]._id) : null;
    const unreadDividerCount = unreadIncoming.length;

    if (req.query.markRead !== '0') {
        await markConversationRead(req.params.id, req.user._id);
        for (const m of messages) {
            if (!Array.isArray(m.readBy)) m.readBy = [];
            if (!m.readBy.some((id) => String(id) === viewerIdStr)) {
                m.readBy.push(req.user._id);
            }
        }
    }

    const pIds = conv.participants.map((p) => p.userId?._id).filter(Boolean);
    const unseenStories = await getUnviewedStoryAuthorsSet(req.user._id, pIds);
    const nowMs = Date.now();
    const participants = conv.participants
        .filter((p) => p.userId)
        .map((p) => {
            const u = p.userId;
            return {
                _id: u._id,
                fullName: [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || u.username,
                username: u.username,
                avatarUrl: u.avatarUrl || '/images/avatar/01.jpg',
                headline: u.headline || '',
                role: p.role || 'member',
                isVerified: Boolean(u.isVerifiedBadge || u.planTier === 'pro'),
                isSelf: String(u._id) === String(req.user._id),
                isOnline: Boolean(u.lastActiveAt && (nowMs - new Date(u.lastActiveAt).getTime()) < ONLINE_WINDOW_MS),
                hasUnviewedStory: unseenStories.has(String(u._id)),
                lastActiveAt: u.lastActiveAt || null,
            };
        });
    const selfPart = conv.participants.find((p) => String(p.userId?._id || p.userId) === String(req.user._id));

    const convKey = String(conv._id);
    const activeCallRaw = activeConversationCalls.get(convKey);
    const activeCall = activeCallRaw && (Date.now() - activeCallRaw.updatedAt < 2 * 60 * 60 * 1000)
        ? serializeConversationCall(activeCallRaw)
        : null;

    return res.json({
        ok: true,
        messages,
        participants,
        unreadFirstMessageId,
        unreadDividerCount,
        activeTypers: getActiveConversationTypers(convKey, req.user._id),
        activeCall,
        conversation: {
            _id: conv._id,
            type: conv.type,
            title: conv.title,
            isMuted: Boolean(selfPart?.isMuted),
            isArchived: Boolean(selfPart?.isArchived),
            isUnreadForced: Boolean(selfPart?.isUnreadForced),
        },
    });
});

router.get('/conversations/:id/live', requireAuth, async (req, res) => {
    const conv = await Conversation.findOne({ _id: req.params.id, 'participants.userId': req.user._id })
        .select('_id type title')
        .lean();
    if (!conv) return res.status(403).json({ ok: false, error: 'Access denied.' });

    const afterDate = req.query.after ? new Date(req.query.after) : null;
    const msgFilter = {
        conversationId: req.params.id,
        deletedForUserIds: { $ne: req.user._id },
    };
    if (afterDate && !Number.isNaN(afterDate.getTime())) {
        msgFilter.createdAt = { $gt: afterDate };
    }

    const [rawNewMessages, mySentMessages] = await Promise.all([
        afterDate && !Number.isNaN(afterDate.getTime())
            ? Message.find(msgFilter)
                .sort({ createdAt: 1 })
                .limit(30)
                .populate('senderId', 'firstName lastName username avatarUrl isVerifiedBadge planTier')
                .populate({
                    path: 'sharedPostId',
                    select: 'title content type media poll externalVideoUrl locationCheckIn authorId createdAt',
                    populate: { path: 'authorId', select: 'firstName lastName username avatarUrl isVerifiedBadge planTier' },
                })
                .lean()
            : Promise.resolve([]),
        Message.find({
            conversationId: req.params.id,
            senderId: req.user._id,
            deletedForUserIds: { $ne: req.user._id },
        })
            .sort({ createdAt: -1 })
            .limit(40)
            .select('_id readBy')
            .lean(),
    ]);
    const newMessages = await localizeMessagesForViewer(rawNewMessages, req.viewerLang || 'en');

    const hasIncomingNew = newMessages.some((m) => String(m.senderId?._id || m.senderId) !== String(req.user._id));
    if (hasIncomingNew && req.query.markRead !== '0') {
        await markConversationRead(req.params.id, req.user._id);
    }

    const readReceipts = {};
    for (const m of mySentMessages) {
        readReceipts[String(m._id)] = (m.readBy || []).map(String);
    }

    const convKey = String(conv._id);
    const activeCallRaw = activeConversationCalls.get(convKey);
    const activeCall = activeCallRaw && (Date.now() - activeCallRaw.updatedAt < 2 * 60 * 60 * 1000)
        ? serializeConversationCall(activeCallRaw)
        : null;

    return res.json({
        ok: true,
        newMessages,
        readReceipts,
        activeTypers: getActiveConversationTypers(convKey, req.user._id),
        activeCall,
    });
});

router.post('/conversations/:id/messages', requireAuth, async (req, res) => {
    try {
        const allowOthers = Boolean(req.platformConfig?.chatSettings?.allowOtherFileTypes);
        const incomingAtts = Array.isArray(req.body.attachments) ? req.body.attachments.slice(0, 5) : [];
        const cleanAtts = [];
        for (const a of incomingAtts) {
            if (!a || !a.url) continue;
            const mime = String(a.mimeType || '').toLowerCase();
            if (!allowOthers && !mime.startsWith('image/')) {
                return res.status(400).json({ ok: false, error: 'Only image attachments are currently allowed in chat.' });
            }
            cleanAtts.push({
                assetId: a.assetId || null,
                url: sanitizePlain(a.url, 500),
                name: sanitizePlain(a.name || 'Attachment', 140),
                mimeType: sanitizePlain(mime || 'application/octet-stream', 100),
                sizeBytes: Math.max(0, Number(a.sizeBytes) || 0),
            });
        }
        const msg = await sendMessage({
            conversationId: req.params.id,
            senderId: req.user._id,
            body: req.body.body || '',
            attachments: cleanAtts,
            gifUrl: req.body.gifUrl || '',
            sharedPostId: req.body.sharedPostId || null,
        });
        const [localized] = await localizeMessagesForViewer([msg], req.viewerLang || 'en');
        return res.status(201).json({ ok: true, message: localized });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

router.post('/conversations/:id/read', requireAuth, async (req, res) => {
    await markConversationRead(req.params.id, req.user._id);
    return res.json({ ok: true });
});

router.post('/conversations/:id/action', requireAuth, async (req, res) => {
    const { action } = req.body; // mute | unmute | archive | unarchive | delete | mark_unread | mark_read
    const validActions = ['mute', 'unmute', 'archive', 'unarchive', 'delete', 'mark_unread', 'mark_read'];
    if (!validActions.includes(action)) {
        return res.status(400).json({ ok: false, error: 'Invalid conversation action.' });
    }
    const update = {};
    if (action === 'mute') update['participants.$.isMuted'] = true;
    if (action === 'unmute') update['participants.$.isMuted'] = false;
    if (action === 'archive') update['participants.$.isArchived'] = true;
    if (action === 'unarchive') update['participants.$.isArchived'] = false;
    if (action === 'delete') update['participants.$.isDeletedForUser'] = true;
    if (action === 'mark_unread') update['participants.$.isUnreadForced'] = true;
    if (action === 'mark_read') {
        update['participants.$.isUnreadForced'] = false;
        update['participants.$.lastReadAt'] = new Date();
    }

    await Conversation.updateOne(
        { _id: req.params.id, 'participants.userId': req.user._id },
        { $set: update }
    );
    return res.json({ ok: true, action });
});

router.get('/messaging/contacts', requireAuth, async (req, res) => {
    const q = String(req.query.q || '').trim();
    const filter = { _id: { $ne: req.user._id }, status: 'active' };
    if (q) {
        const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        filter.$or = [{ firstName: re }, { lastName: re }, { username: re }];
    }
    const users = await User.find(filter)
        .sort({ lastActiveAt: -1, createdAt: -1 })
        .limit(15)
        .select('firstName lastName username avatarUrl headline lastActiveAt isVerifiedBadge planTier')
        .lean();
    return res.json({
        ok: true,
        users: users.map((u) => ({
            _id: u._id,
            fullName: [u.firstName, u.lastName].filter(Boolean).join(' '),
            username: u.username,
            avatarUrl: u.avatarUrl || '/images/avatar/01.jpg',
            headline: u.headline || '',
            isVerified: Boolean(u.isVerifiedBadge || u.planTier === 'pro'),
        })),
    });
});

router.post('/messaging/typing', requireAuth, async (req, res) => {
    const { conversationId, isTyping = true } = req.body || {};
    if (!conversationId) return res.status(400).json({ ok: false, error: 'conversationId required' });
    const conv = await Conversation.findOne({ _id: conversationId, 'participants.userId': req.user._id }).select('_id').lean();
    if (!conv) return res.status(403).json({ ok: false, error: 'Access denied.' });

    const cid = String(conversationId);
    const uid = String(req.user._id);
    if (Boolean(isTyping)) {
        if (!conversationTypingMap.has(cid)) conversationTypingMap.set(cid, new Map());
        conversationTypingMap.get(cid).set(uid, {
            userId: uid,
            userName: req.user.fullName,
            avatarUrl: req.user.avatarUrl || '/images/avatar/placeholder.jpg',
            expiresAt: Date.now() + 4000,
        });
    } else if (conversationTypingMap.has(cid)) {
        conversationTypingMap.get(cid).delete(uid);
    }

    await triggerEvent(CHANNELS.conversationPrivate(cid), 'message:typing', {
        conversationId: cid,
        userId: uid,
        userName: req.user.fullName,
        avatarUrl: req.user.avatarUrl || '/images/avatar/placeholder.jpg',
        isTyping: Boolean(isTyping),
    });
    return res.json({ ok: true });
});

// In-memory call signal queue + active conversation call registry
const callSignalQueue = new Map();
const activeConversationCalls = new Map();

function serializeConversationCall(call) {
    if (!call) return null;
    return {
        callId: call.callId,
        conversationId: call.conversationId,
        title: call.title || 'Group Call',
        kind: call.kind || 'audio',
        hostId: call.hostId,
        joinedIds: Array.from(call.joinedIds || []),
        ringingIds: Array.from(call.ringingIds || []),
        declinedIds: Array.from(call.declinedIds || []),
        startedAt: call.startedAt,
    };
}

function enqueueCallSignal(targetUserId, envelope) {
    const targetKey = String(targetUserId);
    if (!callSignalQueue.has(targetKey)) callSignalQueue.set(targetKey, []);
    const q = callSignalQueue.get(targetKey);
    q.push(envelope);
    if (q.length > 80) q.splice(0, q.length - 80);
}

router.get('/conversations/:id/call-status', requireAuth, async (req, res) => {
    const conv = await Conversation.findOne({ _id: req.params.id, 'participants.userId': req.user._id }).select('_id').lean();
    if (!conv) return res.status(404).json({ ok: false, error: 'Conversation not found.' });
    const c = activeConversationCalls.get(String(conv._id));
    if (c && Date.now() - c.updatedAt > 2 * 60 * 60 * 1000) {
        activeConversationCalls.delete(String(conv._id));
        return res.json({ ok: true, activeCall: null });
    }
    return res.json({ ok: true, activeCall: serializeConversationCall(c) });
});

router.post('/calls/signal', requireAuth, async (req, res) => {
    const { targetUserId, targetUserIds, conversationId, eventType, payload } = req.body;
    const allowedEvents = [
        'webrtc:invite',
        'webrtc:ring',
        'webrtc:join',
        'webrtc:offer',
        'webrtc:answer',
        'webrtc:ice',
        'webrtc:media-state',
        'webrtc:end',
        'webrtc:reject',
        'webrtc:leave',
    ];
    if (!allowedEvents.includes(eventType)) {
        return res.status(400).json({ ok: false, error: 'Invalid signal event.' });
    }

    const meId = String(req.user._id);
    let conv = null;
    let participantIds = [];
    if (conversationId) {
        conv = await Conversation.findOne({ _id: conversationId, 'participants.userId': req.user._id })
            .select('_id type title participants.userId')
            .lean();
        if (!conv) {
            return res.status(403).json({ ok: false, error: 'Conversation access denied.' });
        }
        participantIds = (conv.participants || []).map((p) => String(p.userId)).filter(Boolean);
    }

    let recipients = [];
    if (targetUserId && targetUserId !== 'all') {
        const tid = String(targetUserId);
        if (!conv || participantIds.includes(tid)) {
            recipients = [tid];
        }
    } else if (Array.isArray(targetUserIds) && targetUserIds.length && conv) {
        const allowedSet = new Set(participantIds);
        recipients = targetUserIds.map(String).filter((id) => id !== meId && allowedSet.has(id));
    } else if (conv) {
        recipients = participantIds.filter((id) => id !== meId);
    }

    const pld = payload && typeof payload === 'object' ? payload : {};
    let callState = null;
    let effectiveEventType = eventType;

    if (conv) {
        const convKey = String(conv._id);
        let call = activeConversationCalls.get(convKey);
        if (eventType === 'webrtc:invite') {
            call = {
                callId: pld.callId || `call_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                conversationId: convKey,
                title: pld.title || conv.title || 'Call',
                kind: pld.kind === 'video' ? 'video' : 'audio',
                hostId: meId,
                joinedIds: new Set([meId]),
                ringingIds: new Set(recipients),
                declinedIds: new Set(),
                startedAt: Date.now(),
                updatedAt: Date.now(),
            };
            activeConversationCalls.set(convKey, call);
        } else if (call) {
            call.updatedAt = Date.now();
            if (eventType === 'webrtc:ring') {
                recipients.forEach((id) => {
                    call.ringingIds.add(id);
                    call.declinedIds.delete(id);
                });
            } else if (eventType === 'webrtc:join') {
                call.joinedIds.add(meId);
                call.ringingIds.delete(meId);
                call.declinedIds.delete(meId);
            } else if (eventType === 'webrtc:reject') {
                call.ringingIds.delete(meId);
                call.joinedIds.delete(meId);
                call.declinedIds.add(meId);
            } else if (eventType === 'webrtc:end' || (eventType === 'webrtc:leave' && call.hostId === meId)) {
                activeConversationCalls.delete(convKey);
                call = null;
                effectiveEventType = 'webrtc:end';
            } else if (eventType === 'webrtc:leave') {
                call.joinedIds.delete(meId);
                call.ringingIds.delete(meId);
                if (call.joinedIds.size === 0) {
                    activeConversationCalls.delete(convKey);
                    call = null;
                }
            }
        }
        callState = serializeConversationCall(call);
    }

    if (!recipients.length && !conv) {
        return res.status(400).json({ ok: false, error: 'Recipient or conversation required.' });
    }

    const envelope = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        eventType: effectiveEventType,
        conversationId: conv ? String(conv._id) : null,
        fromUserId: meId,
        fromName: req.user.fullName,
        fromAvatar: req.user.avatarUrl || '/images/avatar/placeholder.jpg',
        payload: { ...pld, callState },
        createdAt: Date.now(),
    };

    for (const targetKey of recipients) {
        enqueueCallSignal(targetKey, envelope);
        await triggerEvent(CHANNELS.userPrivate(targetKey), effectiveEventType, envelope);
    }

    return res.json({ ok: true, id: envelope.id, callState });
});

router.get('/calls/poll', requireAuth, (req, res) => {
    const key = String(req.user._id);
    const queued = callSignalQueue.get(key) || [];
    const cutoff = Date.now() - 60_000;
    const fresh = queued.filter((item) => item.createdAt >= cutoff);
    callSignalQueue.set(key, []);
    return res.json({ ok: true, signals: fresh });
});

/* ============================================================
   NOTIFICATIONS, CELEBRATIONS, SEARCH, REPORTS, BLOG/HELP
============================================================ */
router.get('/notifications/unread-summary', requireAuth, async (req, res) => {
    const summary = await getUnreadSummary(req.user._id, 8);
    return res.json({ ok: true, ...summary });
});

router.post('/notifications/mark-all-read', requireAuth, async (req, res) => {
    await markAllRead(req.user._id);
    return res.json({ ok: true });
});

router.post('/notifications/:id/read', requireAuth, async (req, res) => {
    await Notification.updateOne({ _id: req.params.id, recipientId: req.user._id }, { $set: { isRead: true, readAt: new Date() } });
    return res.json({ ok: true });
});

router.delete('/notifications/:id', requireAuth, async (req, res) => {
    await Notification.deleteOne({ _id: req.params.id, recipientId: req.user._id });
    return res.json({ ok: true });
});

router.post('/celebrations/wish', requireAuth, async (req, res) => {
    const message = sanitizePlain(req.body.message, 500);
    if (!message || !req.body.recipientId) return res.status(400).json({ ok: false, error: 'Wish message required.' });

    const wish = await CelebrationWish.create({
        senderId: req.user._id,
        recipientId: req.body.recipientId,
        occasionType: req.body.occasionType || 'birthday',
        message,
    });
    await createNotification({
        recipientId: req.body.recipientId,
        actorId: req.user._id,
        type: 'celebration',
        targetType: 'celebration',
        targetId: wish._id,
        message: `${req.user.fullName} sent you a celebration wish: "${message.slice(0, 80)}"`,
        actionUrl: '/celebration',
    });
    return res.status(201).json({ ok: true, wish });
});

router.post('/celebrations/dismiss', requireAuth, async (req, res) => {
    const key = sanitizePlain(req.body.key || '', 120);
    if (!key) return res.status(400).json({ ok: false, error: 'Celebration key is required.' });
    await User.updateOne(
        { _id: req.user._id },
        { $addToSet: { 'notificationPrefs.dismissedCelebrationKeys': key } }
    );
    return res.json({ ok: true, key });
});

router.post('/celebrations/preferences', requireAuth, async (req, res) => {
    const kind = sanitizePlain(req.body.kind || 'celebration', 40);
    const enabled = Boolean(req.body.enabled);
    const update = {};
    if (kind === 'birthday') {
        update.$set = { 'notificationPrefs.birthdays': enabled };
    } else if (kind === 'event') {
        update.$set = { 'notificationPrefs.events': enabled };
    } else if (enabled) {
        update.$pull = { 'notificationPrefs.mutedTypes': 'celebration' };
    } else {
        update.$addToSet = { 'notificationPrefs.mutedTypes': 'celebration' };
    }
    await User.updateOne({ _id: req.user._id }, update);
    return res.json({ ok: true, kind, enabled });
});

router.get('/search', async (req, res) => {
    const q = String(req.query.q || '').trim();
    const results = await globalSearch({
        query: q,
        viewerId: req.user?._id || null,
        limit: Number(req.query.limit) || 6,
    });
    if (req.user && q.length >= 2 && req.user.privacyPrefs?.saveSearchHistory !== false) {
        await User.updateOne(
            { _id: req.user._id },
            { $push: { searchHistory: { $each: [{ query: q.slice(0, 80), searchedAt: new Date() }], $slice: -25 } } }
        ).catch(() => {});
    }
    return res.json({ ok: true, results });
});

router.post('/reports', requireAuth, requirePermission(PERMISSIONS.REPORT_CREATE), async (req, res) => {
    const { targetType, targetId, targetOwnerId, reason, details } = req.body;
    if (!targetType || !targetId) {
        return res.status(400).json({ ok: false, error: 'Report target is required.' });
    }

    const cleanReason = sanitizePlain(reason || 'Inappropriate content', 200);
    const cleanDetails = sanitizePlain(details || '', 1000);

    // Prevent duplicate active reports from the same reporter on the same target
    const existing = await Report.findOne({
        reporterId: req.user._id,
        targetType,
        targetId,
        status: { $in: ['open', 'under_review'] },
    }).lean();
    if (existing) {
        return res.status(409).json({
            ok: false,
            error: 'You have already reported this content and moderators are reviewing it.',
        });
    }

    // Resolve target owner & preview snippet automatically from target collection
    let resolvedOwnerId = targetOwnerId || null;
    let targetSummary = '';
    if (targetType === 'post') {
        const doc = await Post.findById(targetId).select('authorId title content').lean();
        if (!doc) return res.status(404).json({ ok: false, error: 'Post not found.' });
        resolvedOwnerId = resolvedOwnerId || doc.authorId;
        targetSummary = sanitizePlain(doc.content || doc.title || 'Post media', 200);
    } else if (targetType === 'comment') {
        const doc = await Comment.findById(targetId).select('authorId content').lean();
        if (!doc) return res.status(404).json({ ok: false, error: 'Comment not found.' });
        resolvedOwnerId = resolvedOwnerId || doc.authorId;
        targetSummary = sanitizePlain(doc.content || '', 200);
    } else if (targetType === 'album') {
        const doc = await Album.findById(targetId).select('ownerId title').lean();
        if (doc) {
            resolvedOwnerId = resolvedOwnerId || doc.ownerId;
            targetSummary = sanitizePlain(doc.title || 'Album', 200);
        }
    } else if (targetType === 'group') {
        const doc = await Group.findById(targetId).select('creatorId name').lean();
        if (doc) {
            resolvedOwnerId = resolvedOwnerId || doc.creatorId;
            targetSummary = sanitizePlain(doc.name || 'Group', 200);
        }
    } else if (targetType === 'page') {
        const doc = await Page.findById(targetId).select('ownerId displayName').lean();
        if (doc) {
            resolvedOwnerId = resolvedOwnerId || doc.ownerId;
            targetSummary = sanitizePlain(doc.displayName || 'Page', 200);
        }
    } else if (targetType === 'event') {
        const doc = await Event.findById(targetId).select('creatorId title').lean();
        if (doc) {
            resolvedOwnerId = resolvedOwnerId || doc.creatorId;
            targetSummary = sanitizePlain(doc.title || 'Event', 200);
        }
    } else if (targetType === 'user') {
        const doc = await User.findById(targetId).select('firstName lastName username').lean();
        if (doc) {
            resolvedOwnerId = doc._id;
            targetSummary = sanitizePlain(`${doc.firstName || ''} ${doc.lastName || ''} (@${doc.username})`, 200);
        }
    }

    // Automated severity boost for spam/harassment keywords OR repeat reports on the same item
    const [priorReportsCount, modRoles] = await Promise.all([
        Report.countDocuments({ targetType, targetId, status: { $in: ['open', 'under_review'] } }),
        Role.find({ permissions: PERMISSIONS.REPORT_READ }).select('name').lean(),
    ]);
    const banned = req.platformConfig?.bannedKeywords || [];
    const combined = `${cleanReason} ${cleanDetails} ${targetSummary}`.toLowerCase();
    const keywordFlagged = banned.some((kw) => kw && combined.includes(kw.toLowerCase()));
    const autoFlagged = keywordFlagged || priorReportsCount >= 2;
    const severityScore = 1 + (keywordFlagged ? 4 : 0) + (priorReportsCount >= 2 ? 2 : 0);

    const report = await Report.create({
        reporterId: req.user._id,
        targetType,
        targetId,
        targetOwnerId: resolvedOwnerId || null,
        targetSummary,
        reason: cleanReason,
        details: cleanDetails,
        severityScore,
        autoFlagged,
    });

    // Notify all active Admins & Moderators via persistent Notifications (Navbar Bell + /notifications) AND private Pusher
    const adminRoleNames = new Set(['super_admin', 'admin', 'moderator', ...modRoles.map((r) => r.name)]);
    const adminUsers = await User.find({
        status: 'active',
        _id: { $ne: req.user._id },
        $or: [
            { role: { $in: Array.from(adminRoleNames) } },
            { customPermissions: PERMISSIONS.REPORT_READ },
        ],
    }).select('_id').lean();

    const reporterLabel = [req.user.firstName, req.user.lastName].filter(Boolean).join(' ') || `@${req.user.username}`;
    const alertMsg = `${reporterLabel} reported a ${targetType} for "${cleanReason}"${autoFlagged ? ' [Urgent]' : ''}.`;

    await Promise.all(
        adminUsers.map((adm) =>
            createNotification({
                recipientId: adm._id,
                actorId: req.user._id,
                type: 'admin_alert',
                targetType,
                targetId,
                message: alertMsg,
                actionUrl: '/admin#admin-tab-moderation',
                groupKey: `admin-report:${targetType}:${targetId}`,
            })
        )
    );

    const openReportsCount = await Report.countDocuments({ status: { $in: ['open', 'under_review'] } });
    await triggerEvent(CHANNELS.adminOps(), 'report:new', {
        reportId: String(report._id),
        targetType,
        targetId: String(targetId),
        targetSummary,
        reason: cleanReason,
        details: cleanDetails,
        severityScore,
        autoFlagged,
        reporterUsername: req.user.username,
        openReportsCount,
        actionUrl: '/admin#admin-tab-moderation',
        createdAt: report.createdAt,
    });

    return res.status(201).json({ ok: true, reportId: report._id, openReportsCount });
});

router.post('/blog/:id/comments', requireAuth, async (req, res) => {
    const content = sanitizePlain(req.body.content, 2000);
    if (!content) return res.status(400).json({ ok: false, error: 'Comment required.' });
    const blog = await BlogPost.findById(req.params.id);
    if (!blog) return res.status(404).json({ ok: false, error: 'Blog not found.' });
    const comment = await Comment.create({
        targetType: 'blog',
        targetId: blog._id,
        authorId: req.user._id,
        content,
    });
    return res.status(201).json({ ok: true, comment });
});

router.post('/help/:id/helpful', async (req, res) => {
    const field = req.body.helpful ? 'helpfulYes' : 'helpfulNo';
    await HelpArticle.updateOne({ _id: req.params.id }, { $inc: { [field]: 1 } });
    return res.json({ ok: true });
});

/* ============================================================
   LOCATION, GEOCODING & SILENT GEO SYNC (DoctorHub Architecture)
============================================================ */
router.get('/location/geocode', async (req, res) => {
    try {
        const mode = String(req.query.mode || 'search').toLowerCase();
        if (mode === 'reverse') {
            const lat = Number(req.query.lat);
            const lng = Number(req.query.lng);
            if (!isValidCoordPair(lat, lng)) {
                return res.status(422).json({ ok: false, status: false, message: 'Invalid coordinates.' });
            }
            const result = await resolveCoordsToItem(lat, lng);
            return res.json({ ok: true, status: true, result });
        }

        const q = String(req.query.q || '').trim();
        if (q.length < 2) {
            return res.json({ ok: true, status: true, results: [] });
        }
        const results = await forwardGeocodeQuery(q);
        return res.json({ ok: true, status: true, results });
    } catch (err) {
        return res.status(500).json({ ok: false, status: false, message: err.message });
    }
});

router.get('/location/detect', async (req, res) => {
    try {
        const latHeader = Number(req.headers['cf-iplatitude'] || req.headers['x-vercel-ip-latitude']);
        const lngHeader = Number(req.headers['cf-iplongitude'] || req.headers['x-vercel-ip-longitude']);
        const headerCountry = String(req.headers['cf-ipcountry'] || req.headers['x-vercel-ip-country'] || '').trim();
        const headerRegion = String(req.headers['cf-region'] || req.headers['x-vercel-ip-country-region'] || '').trim();
        const headerCity = String(req.headers['cf-ipcity'] || req.headers['x-vercel-ip-city'] || '').trim();

        if (isValidCoordPair(latHeader, lngHeader)) {
            return res.json({
                ok: true,
                status: true,
                source: 'edge',
                location: {
                    lat: latHeader,
                    lng: lngHeader,
                    city: headerCity,
                    state: headerRegion,
                    country: headerCountry,
                    label: [headerCity, headerRegion, headerCountry].filter(Boolean).join(', ') || `${latHeader.toFixed(4)}, ${lngHeader.toFixed(4)}`,
                },
            });
        }
        return res.json({ ok: true, status: true, source: 'none', location: null });
    } catch {
        return res.json({ ok: true, status: true, source: 'none', location: null });
    }
});

router.post('/location/sync', async (req, res) => {
    try {
        const lat = Number(req.body.lat);
        const lng = Number(req.body.lng);
        if (!isValidCoordPair(lat, lng)) {
            return res.status(422).json({ ok: false, error: 'Valid coordinates required.' });
        }
        const source = ['gps', 'browser', 'manual'].includes(req.body.source) ? req.body.source : 'gps';
        const geoPayload = {
            lat: Math.round(lat * 1e6) / 1e6,
            lng: Math.round(lng * 1e6) / 1e6,
            label: sanitizePlain(req.body.label || '', 140),
            city: sanitizePlain(req.body.city || '', 60),
            state: sanitizePlain(req.body.state || '', 60),
            country: sanitizePlain(req.body.country || '', 60),
            source,
            accuracyMeters: Number.isFinite(Number(req.body.accuracyMeters)) ? Math.round(Number(req.body.accuracyMeters)) : null,
            ts: Date.now(),
        };

        const reqTz = typeof req.body.timeZone === 'string' && isValidTimeZone(req.body.timeZone.trim())
            ? req.body.timeZone.trim()
            : inferTimeZoneFromGeo(geoPayload);

        res.cookie(USER_GEO_COOKIE_NAME, JSON.stringify(geoPayload), {
            maxAge: 7 * 24 * 60 * 60 * 1000,
            sameSite: 'lax',
            path: '/',
        });
        if (reqTz) {
            res.cookie(USER_TZ_COOKIE_NAME, reqTz, {
                maxAge: 90 * 24 * 60 * 60 * 1000,
                sameSite: 'lax',
                path: '/',
            });
        }

        if (req.user) {
            await User.updateOne({ _id: req.user._id }, {
                $set: {
                    geo: { ...geoPayload, updatedAt: new Date() },
                    ...(reqTz ? { timezone: reqTz } : {}),
                },
            });
        }

        return res.json({ ok: true, geo: geoPayload, timeZone: reqTz || req.viewerTimeZone || null });
    } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
    }
});

router.post('/preferences/timezone', async (req, res) => {
    try {
        const tz = String(req.body.timeZone || '').trim();
        if (!isValidTimeZone(tz)) {
            return res.status(422).json({ ok: false, error: 'Invalid IANA timezone.' });
        }
        res.cookie(USER_TZ_COOKIE_NAME, tz, {
            maxAge: 90 * 24 * 60 * 60 * 1000,
            sameSite: 'lax',
            path: '/',
        });
        if (req.user) {
            await User.updateOne({ _id: req.user._id }, { $set: { timezone: tz } });
        }
        return res.json({ ok: true, timeZone: tz });
    } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
    }
});

router.post('/preferences/currency', async (req, res) => {
    try {
        const currency = String(req.body.currency || '').trim().toUpperCase();
        if (!['NGN', 'USD'].includes(currency)) {
            return res.status(422).json({ ok: false, error: 'Supported currencies are NGN and USD.' });
        }
        res.cookie('social_currency', currency, {
            maxAge: 365 * 24 * 60 * 60 * 1000,
            sameSite: 'lax',
            path: '/',
        });
        if (req.user) {
            await User.updateOne({ _id: req.user._id }, { $set: { preferredCurrency: currency } });
        }
        return res.json({ ok: true, currency });
    } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
    }
});

/* ============================================================
   SPONSORED ADS & PAYSTACK CHECKOUT
============================================================ */
router.get('/ads', requireAuth, async (req, res) => {
    const campaigns = await AdCampaign.find({ advertiserId: req.user._id }).sort({ createdAt: -1 }).lean();
    return res.json({ ok: true, campaigns });
});

router.post('/ads', requireAuth, async (req, res) => {
    try {
        const sourcePostId = req.body.sourcePostId && /^[a-f0-9]{24}$/i.test(String(req.body.sourcePostId))
            ? String(req.body.sourcePostId)
            : null;
        let sourcePost = null;
        if (sourcePostId) {
            sourcePost = await Post.findOne({ _id: sourcePostId, authorId: req.user._id }).lean();
            if (!sourcePost) {
                return res.status(404).json({ ok: false, error: 'Selected post to boost was not found or does not belong to you.' });
            }
        }

        const sponsorName = sanitizePlain(req.body.sponsorName || req.user.fullName || 'Sponsored', 100);
        const content = sanitizePlain(req.body.content || sourcePost?.content || sourcePost?.title || '', 1000);
        const footerNote = sanitizePlain(req.body.footerNote || '', 120);
        const ctaLabel = sanitizePlain(req.body.ctaLabel || (sourcePost ? 'View post' : 'Learn more'), 40) || 'Learn more';
        const ctaUrl = sanitizePlain(
            req.body.ctaUrl || (sourcePost ? `${req.protocol}://${req.get('host')}/posts/${sourcePost._id}` : ''),
            400
        );
        const rawImage = req.body.imageUrl !== undefined
            ? sanitizePlain(req.body.imageUrl || '', 400)
            : (sourcePost?.media?.[0]?.url || '');
        const mediaAssetId = req.body.mediaAssetId || sourcePost?.media?.[0]?.assetId || null;
        const durationDays = Math.min(90, Math.max(1, parseInt(req.body.durationDays || '7', 10) || 7));

        const targetScope = req.body.targetScope === 'targeted' ? 'targeted' : 'all';
        const geoLat = Number(req.body.geoLat);
        const geoLng = Number(req.body.geoLng);
        const targetCity = sanitizePlain(req.body.geoCity || '', 60);
        const targetState = sanitizePlain(req.body.geoState || '', 60);
        const targetCountry = sanitizePlain(req.body.geoCountry || '', 60);
        const targetLabel = sanitizePlain(req.body.targetLocation || '', 140);
        const targetGeo = targetScope === 'targeted'
            ? {
                lat: isValidCoordPair(geoLat, geoLng) ? geoLat : null,
                lng: isValidCoordPair(geoLat, geoLng) ? geoLng : null,
                label: targetLabel || [targetCity, targetState, targetCountry].filter(Boolean).join(', '),
                city: targetCity,
                state: targetState,
                country: targetCountry,
            }
            : undefined;
        const targetLocations = targetScope === 'targeted'
            ? Array.from(new Set([
                targetCity,
                targetState,
                targetCountry,
                ...String(req.body.targetLocation || '').split(',').map((s) => sanitizePlain(s, 60)),
            ].filter(Boolean)))
            : [];

        const allowedPlacements = ['feed', 'right_rail', 'video_feed', 'discovery'];
        let placements = Array.isArray(req.body.placements)
            ? req.body.placements.filter((p) => allowedPlacements.includes(p))
            : String(req.body.placements || '').split(',').map((s) => s.trim()).filter((p) => allowedPlacements.includes(p));
        if (!placements.length) placements = [...allowedPlacements];

        if (!sponsorName || !content || !ctaUrl) {
            return res.status(400).json({ ok: false, error: 'Sponsor name, ad copy, and destination URL are required.' });
        }

        const paystackCfg = getPaystackSettings(req.platformConfig);
        const rawReqCurrency = String(req.body.currency || req.viewerCurrency || paystackCfg.currency || 'NGN').toUpperCase();
        const chosenCurrency = ['NGN', 'USD'].includes(rawReqCurrency) ? rawReqCurrency : (paystackCfg.currency || 'NGN');
        const pricing = getPricingForCurrency(paystackCfg, chosenCurrency);
        const customBudget = Number(req.body.budgetAmount);
        const roundMoney = (val) => pricing.currency === 'USD'
            ? Math.round(val * 100) / 100
            : Math.round(val);
        const minBudget = roundMoney(durationDays * pricing.adDailyRate);
        const budgetAmount = Number.isFinite(customBudget) && customBudget >= pricing.adDailyRate
            ? roundMoney(customBudget)
            : minBudget;

        const campaign = await AdCampaign.create({
            advertiserId: req.user._id,
            sourcePostId: sourcePost ? sourcePost._id : null,
            sponsorName,
            sponsorLogoUrl: req.user.avatarUrl || '/images/avatar/placeholder.jpg',
            title: sponsorName,
            content,
            footerNote,
            imageUrl: rawImage,
            mediaAssetId: mediaAssetId || null,
            ctaLabel,
            ctaUrl,
            targetScope,
            targetLocations,
            ...(targetGeo ? { targetGeo } : {}),
            placements,
            durationDays,
            budgetAmount,
            spentAmount: 0,
            currency: pricing.currency,
            billingRates: {
                costPerImpression: pricing.adCostPerImpression,
                costPerView: pricing.adCostPerView,
                costPerClick: pricing.adCostPerClick,
                costPerEngagement: pricing.adCostPerEngagement,
            },
            paymentGateway: 'paystack',
            paymentStatus: 'unpaid',
            status: 'pending_payment',
        });

        return res.status(201).json({ ok: true, campaign });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

router.patch('/ads/:id', requireAuth, async (req, res) => {
    try {
        const campaign = await AdCampaign.findById(req.params.id);
        if (!campaign) return res.status(404).json({ ok: false, error: 'Campaign not found.' });
        if (String(campaign.advertiserId) !== String(req.user._id)) {
            return res.status(403).json({ ok: false, error: 'Forbidden.' });
        }
        if (req.body.status === 'paused' && campaign.status === 'approved') {
            campaign.status = 'paused';
        } else if (req.body.status === 'approved' && campaign.status === 'paused') {
            campaign.status = 'approved';
        }
        await campaign.save();
        if (campaign.linkedPostId) {
            await syncCampaignSponsoredPost(campaign);
        }
        return res.json({ ok: true, campaign });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

router.delete('/ads/:id', requireAuth, async (req, res) => {
    try {
        const campaign = await AdCampaign.findById(req.params.id);
        if (!campaign) return res.status(404).json({ ok: false, error: 'Campaign not found.' });
        if (String(campaign.advertiserId) !== String(req.user._id)) {
            return res.status(403).json({ ok: false, error: 'Forbidden.' });
        }
        if (campaign.linkedPostId) {
            await Post.deleteOne({ _id: campaign.linkedPostId });
        }
        if (campaign.mediaAssetId) {
            await releaseMediaAsset(campaign.mediaAssetId).catch(() => {});
        }
        await AdCampaign.deleteOne({ _id: campaign._id });
        return res.json({ ok: true });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

router.post('/ads/:id/pay', requireAuth, async (req, res) => {
    try {
        const campaign = await AdCampaign.findById(req.params.id);
        if (!campaign) return res.status(404).json({ ok: false, error: 'Campaign not found.' });
        if (String(campaign.advertiserId) !== String(req.user._id)) {
            return res.status(403).json({ ok: false, error: 'Forbidden.' });
        }
        if (campaign.paymentStatus === 'paid') {
            return res.status(400).json({ ok: false, error: 'This campaign is already paid.' });
        }

        const paystackCfg = getPaystackSettings(req.platformConfig);
        if (!paystackCfg.enabled || !paystackCfg.secretKey) {
            return res.status(400).json({
                ok: false,
                error: 'Paystack payment is not configured yet. Ask Super Admin to enable Paystack keys in Admin Control Plane.',
            });
        }

        const reference = `SOCAD-${String(campaign._id).slice(-6)}-${Date.now().toString(36)}`.toUpperCase();
        const origin = `${req.protocol}://${req.get('host')}`;
        const sig = signPaystackCallback({
            purpose: 'ad_campaign',
            campaignId: campaign._id,
            amount: campaign.budgetAmount,
        });
        const callbackUrl = `${origin}/payments/paystack/callback?campaign_id=${encodeURIComponent(String(campaign._id))}&amount=${encodeURIComponent(String(campaign.budgetAmount))}&sig=${encodeURIComponent(sig)}`;

        const init = await initializePaystackTransaction({
            secretKey: paystackCfg.secretKey,
            email: req.user.email,
            amountMajor: campaign.budgetAmount,
            currency: campaign.currency || paystackCfg.currency,
            reference,
            callbackUrl,
            metadata: {
                campaign_id: String(campaign._id),
                advertiser_id: String(req.user._id),
                sponsor_name: campaign.sponsorName,
            },
        });

        if (!init.ok) {
            return res.status(400).json({ ok: false, error: init.message });
        }

        campaign.paymentStatus = 'pending';
        campaign.paymentReference = init.reference || reference;
        await campaign.save();

        return res.json({
            ok: true,
            authorizationUrl: init.authorizationUrl,
            reference: init.reference || reference,
        });
    } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
    }
});

router.post('/ads/track', async (req, res) => {
    try {
        const validMetrics = ['impressions', 'views', 'clicks', 'engagements'];
        const metric = validMetrics.includes(req.body.metric) ? req.body.metric : 'impressions';
        const result = await trackAdMetric({
            postId: req.body.postId || null,
            campaignId: req.body.campaignId || null,
            metric,
            viewerId: req.user?._id || null,
        });
        return res.json({ ok: true, ...result });
    } catch {
        return res.json({ ok: false });
    }
});

router.post('/ads/reply-privately', requireAuth, async (req, res) => {
    try {
        const { postId, recipientId, message, commentId = '' } = req.body;
        const cleanBody = sanitizePlain(message || '', 2000);
        if (!cleanBody || !postId || !recipientId) {
            return res.status(400).json({ ok: false, error: 'Recipient, post reference, and message are required.' });
        }
        const post = await Post.findById(postId).select('_id authorId title content type').lean();
        if (!post) return res.status(404).json({ ok: false, error: 'Post not found.' });
        const canReplyPrivately = String(post.authorId) === String(req.user._id) || req.user.role === 'admin' || req.user.role === 'super_admin';
        if (!canReplyPrivately) {
            return res.status(403).json({ ok: false, error: 'Only the post or ad creator can send private comment replies.' });
        }
        const conv = await getOrCreateDirectConversation(req.user._id, recipientId);
        let quotePrefix = '';
        if (commentId) {
            const cDoc = await Comment.findById(commentId).select('content').lean();
            if (cDoc?.content) quotePrefix = `Regarding your comment ("${cDoc.content.slice(0, 80)}"): `;
        }
        const msg = await sendMessage({
            conversationId: conv._id,
            senderId: req.user._id,
            body: `${quotePrefix}${cleanBody}`,
            sharedPostId: post._id,
        });
        return res.status(201).json({ ok: true, conversationId: conv._id, message: msg });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

// Realtime game player count endpoint (public, lightweight)
router.get('/games/:id/players', async (req, res) => {
    try {
        const { Game } = require('../models');
        const id = String(req.params.id || '').trim();
        const isOid = /^[a-fA-F0-9]{24}$/.test(id);
        const doc = isOid
            ? await Game.findById(id).select('players guestPlays').lean()
            : await Game.findOne({ slug: id }).select('players guestPlays').lean();
        if (!doc) return res.status(404).json({ ok: false, players: 0 });
        const players = (Array.isArray(doc.players) ? doc.players.length : 0) + Math.max(0, Number(doc.guestPlays || 0));
        return res.json({ ok: true, players });
    } catch {
        return res.json({ ok: false, players: 0 });
    }
});

// Vercel Cron / External Scheduler Cleanup Trigger (orphan media, expired 24h stories, daily AI blog & movies)
router.get('/cron/cleanup', async (req, res) => {
    const cronSecret = process.env.CRON_SECRET || '';
    if (cronSecret && req.headers.authorization !== `Bearer ${cronSecret}`) {
        return res.status(401).json({ ok: false, error: 'Unauthorized cron trigger.' });
    }
    const { runMaintenanceTick } = require('../jobs/cleanupJobs');
    const { runAutoBlogSlot } = require('../services/autoBlogService');
    const { runDailyAutoMovies } = require('../services/autoMovieService');
    await runMaintenanceTick();
    const [autoBlog, autoMovies] = await Promise.all([
        runAutoBlogSlot({ force: false }).catch((err) => ({ error: true, message: err.message })),
        runDailyAutoMovies().catch((err) => ({ error: true, message: err.message })),
    ]);
    return res.json({ ok: true, autoBlog, autoMovies, ranAt: new Date().toISOString() });
});

module.exports = router;
