const {
    Post,
    Connection,
    Follow,
    GroupMember,
    HiddenPost,
    SavedPost,
    Reaction,
    Comment,
    User,
    AdCampaign,
} = require('../models');
const { computeLocationRelevance } = require('./locationService');
const { resolveTextForViewer } = require('./translationService');
const { normalizeLanguage } = require('../config/i18n');

const CONTENT_WEIGHTS = {
    text: 1.0,
    photo: 1.25,
    video: 1.4,
    poll: 1.3,
    question: 1.15,
    repost: 1.1,
    sponsored: 1.05,
};

async function getViewerGraph(userId) {
    if (!userId) {
        return {
            friendIds: new Set(),
            followingUserIds: new Set(),
            followingPageIds: new Set(),
            groupIds: new Set(),
            blockedUserIds: new Set(),
            hiddenPostIds: new Set(),
            savedPostIds: new Set(),
        };
    }

    const [connections, follows, memberships, hiddenPosts, savedPosts] = await Promise.all([
        Connection.find({
            $or: [{ requesterId: userId }, { recipientId: userId }],
            status: { $in: ['accepted', 'blocked'] },
        }).lean(),
        Follow.find({ followerId: userId }).lean(),
        GroupMember.find({ userId, status: 'active' }).select('groupId').lean(),
        HiddenPost.find({ userId }).select('postId').lean(),
        SavedPost.find({ userId }).select('postId').lean(),
    ]);

    const friendIds = new Set();
    const blockedUserIds = new Set();
    for (const c of connections) {
        const other = String(c.requesterId) === String(userId) ? String(c.recipientId) : String(c.requesterId);
        if (c.status === 'blocked') blockedUserIds.add(other);
        else if (c.status === 'accepted') friendIds.add(other);
    }

    const followingUserIds = new Set();
    const followingPageIds = new Set();
    for (const f of follows) {
        if (f.targetType === 'page') followingPageIds.add(String(f.targetId));
        else followingUserIds.add(String(f.targetId));
    }

    return {
        friendIds,
        followingUserIds,
        followingPageIds,
        groupIds: new Set(memberships.map((m) => String(m.groupId))),
        blockedUserIds,
        hiddenPostIds: new Set(hiddenPosts.map((h) => String(h.postId))),
        savedPostIds: new Set(savedPosts.map((s) => String(s.postId))),
    };
}

function canViewPost(post, viewerId, graph) {
    if (!post || post.isHiddenByMod) return false;
    if (post.type === 'sponsored') {
        if (post.sponsoredMeta && post.sponsoredMeta.active === false) return false;
        if (post.sponsoredMeta?.endsAt && new Date(post.sponsoredMeta.endsAt).getTime() <= Date.now()) return false;
        if (Array.isArray(post.sponsoredMeta?.placements) && post.sponsoredMeta.placements.length > 0 && !post.sponsoredMeta.placements.includes('feed')) {
            return false;
        }
    }
    const authorId = String(post.authorId?._id || post.authorId);
    if (graph.blockedUserIds.has(authorId)) return false;
    if (graph.hiddenPostIds.has(String(post._id))) return false;
    if (viewerId && authorId === String(viewerId)) return true;

    switch (post.audience) {
        case 'only_me':
            return false;
        case 'friends':
            return graph.friendIds.has(authorId);
        case 'custom':
            return (post.customAudienceUserIds || []).some((id) => String(id) === String(viewerId));
        case 'public':
        default:
            return true;
    }
}

function scorePost(post, viewerId, graph, weights, viewerGeo = null) {
    const authorId = String(post.authorId?._id || post.authorId);
    let affinity = 1.0;
    if (viewerId && authorId === String(viewerId)) affinity = 1.4;
    else if (graph.friendIds.has(authorId)) affinity = 1.35 * (weights?.affinityWeight || 1.5);
    else if (graph.followingUserIds.has(authorId)) affinity = 1.2 * (weights?.affinityWeight || 1.5);
    else if (post.groupId && graph.groupIds.has(String(post.groupId))) affinity = 1.25;

    let { boost: locationBoost } = computeLocationRelevance(post, viewerGeo);
    if (post.type === 'sponsored' && viewerGeo && Array.isArray(post.sponsoredMeta?.targetLocations) && post.sponsoredMeta.targetLocations.length) {
        const hay = post.sponsoredMeta.targetLocations.join(' ').toLowerCase();
        const city = String(viewerGeo.city || '').toLowerCase();
        const state = String(viewerGeo.state || '').toLowerCase();
        if ((city && hay.includes(city)) || (state && hay.includes(state))) {
            locationBoost = Math.max(locationBoost, 2.2);
        }
    }
    const contentWeight = CONTENT_WEIGHTS[post.type] || 1.0;
    const engagement = (post.likesCount || 0) * 1.2 + (post.commentsCount || 0) * 2.1 + (post.sharesCount || 0) * 2.5;
    const engagementFactor = 1 + Math.log1p(engagement) * (weights?.engagementWeight || 1.2);
    const ageHours = Math.max(0, (Date.now() - new Date(post.createdAt).getTime()) / (1000 * 60 * 60));
    const gravity = weights?.gravityDecay || 1.4;

    const baseScore = (affinity * locationBoost * contentWeight * engagementFactor) / Math.pow(ageHours + 2, gravity);
    return post.isPinned ? baseScore + 50 : baseScore;
}

async function hydratePosts(posts, viewerId, graph, { commentLimit = 2, replyLimit = 2, viewerLang = 'en' } = {}) {
    if (!posts.length) return [];
    const postIds = posts.map((p) => p._id);
    const targetLang = normalizeLanguage(viewerLang);

    const [viewerReactions, topComments] = await Promise.all([
        viewerId
            ? Reaction.find({ targetType: 'post', targetId: { $in: postIds }, userId: viewerId }).lean()
            : Promise.resolve([]),
        Comment.find({ targetType: 'post', targetId: { $in: postIds }, parentCommentId: null, isHiddenByMod: false })
            .sort({ createdAt: -1 })
            .limit(postIds.length * commentLimit)
            .populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier')
            .lean(),
    ]);

    const reactionMap = new Map(viewerReactions.map((r) => [String(r.targetId), r.type]));
    const commentIds = topComments.map((c) => c._id);

    const [nestedReplies, commentReactions] = await Promise.all([
        commentIds.length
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

    const commentReactionSet = new Set(commentReactions.map((r) => String(r.targetId)));
    const repliesByParent = new Map();
    for (const r of nestedReplies) {
        const pid = String(r.parentCommentId);
        if (!repliesByParent.has(pid)) repliesByParent.set(pid, []);
        repliesByParent.get(pid).push(r);
    }

    const commentsByPost = new Map();
    for (const c of topComments) {
        const tid = String(c.targetId);
        if (!commentsByPost.has(tid)) commentsByPost.set(tid, []);
        if (commentsByPost.get(tid).length < commentLimit) {
            c.viewerLiked = commentReactionSet.has(String(c._id));
            c.replies = (repliesByParent.get(String(c._id)) || []).slice(0, replyLimit);
            commentsByPost.get(tid).push(c);
        }
    }

    return Promise.all(posts.map(async (post) => {
        const pid = String(post._id);
        let viewerVoteOptionId = null;
        if (post.type === 'poll' && post.poll && Array.isArray(post.poll.voters) && viewerId) {
            const v = post.poll.voters.find((item) => String(item.userId) === String(viewerId));
            if (v) viewerVoteOptionId = String(v.optionId);
        }
        const authorIdStr = String(post.authorId?._id || post.authorId || '');
        const postComments = commentsByPost.get(pid) || [];

        const [contentTrans, ...commentTrans] = await Promise.all([
            post.content ? resolveTextForViewer(post, 'content', targetLang, { persistModel: Post }) : Promise.resolve(null),
            ...postComments.map((c) => (c.content ? resolveTextForViewer(c, 'content', targetLang, { persistModel: Comment }) : Promise.resolve(null))),
        ]);

        const localizedComments = await Promise.all(postComments.map(async (c, idx) => {
            const tr = commentTrans[idx];
            const localizedReplies = Array.isArray(c.replies) && c.replies.length
                ? await Promise.all(c.replies.map(async (rep) => {
                    const rTr = rep.content ? await resolveTextForViewer(rep, 'content', targetLang, { persistModel: Comment }) : null;
                    return rTr && rTr.isTranslated ? { ...rep, _translation: rTr } : rep;
                }))
                : c.replies;
            return {
                ...c,
                replies: localizedReplies,
                ...(tr && tr.isTranslated ? { _translation: tr } : {}),
            };
        }));

        return {
            ...post,
            viewerReaction: reactionMap.get(pid) || null,
            viewerSaved: graph.savedPostIds.has(pid),
            viewerFollowsAuthor: Boolean(viewerId && authorIdStr && graph.followingUserIds.has(authorIdStr)),
            viewerVoteOptionId,
            comments: localizedComments,
            ...(contentTrans && contentTrans.isTranslated ? { _translation: contentTrans } : {}),
        };
    }));
}

function scoreSponsoredCandidate(post, campaign, viewerGeo = null) {
    let locBoost = 1.0;
    const targetLocs = campaign?.targetLocations?.length
        ? campaign.targetLocations
        : (post.sponsoredMeta?.targetLocations || []);
    if (viewerGeo && targetLocs.length) {
        const hay = targetLocs.join(' ').toLowerCase();
        const city = String(viewerGeo.city || '').toLowerCase();
        const state = String(viewerGeo.state || '').toLowerCase();
        const country = String(viewerGeo.country || '').toLowerCase();
        if ((city && hay.includes(city)) || (state && hay.includes(state))) {
            locBoost = 2.6;
        } else if (country && hay.includes(country)) {
            locBoost = 1.6;
        }
    }
    const rel = computeLocationRelevance(post, viewerGeo);
    locBoost = Math.max(locBoost, rel.boost || 1.0);

    const budget = Number(campaign?.budgetAmount) || 100;
    const spent = Number(campaign?.spentAmount) || 0;
    const remainingRatio = Math.max(0.05, (budget - spent) / budget);
    const impressions = Number(campaign?.impressions ?? post.sponsoredMeta?.impressions) || 0;
    const clicks = Number(campaign?.clicks ?? post.sponsoredMeta?.clicks) || 0;
    const ctr = impressions > 10 ? (clicks / impressions) : 0.03;
    const qualityFactor = 1 + Math.min(0.4, ctr * 8);
    const freshnessHours = Math.max(0, (Date.now() - new Date(post.updatedAt || post.createdAt).getTime()) / 3600000);
    const pacingScore = remainingRatio * (1 / (1 + impressions * 0.002));
    return locBoost * qualityFactor * pacingScore / Math.pow(freshnessHours + 2, 0.35);
}

async function getRankedFeed({ viewerId, cursor = null, excludeIds = [], limit = 10, filter = {}, platformConfig = null, viewerGeo = null, viewerLang = 'en' }) {
    const graph = await getViewerGraph(viewerId);
    const weights = platformConfig?.feedWeights || {};

    const cleanExclude = (Array.isArray(excludeIds) ? excludeIds : [])
        .map((id) => String(id).trim())
        .filter((id) => /^[a-f0-9]{24}$/i.test(id));

    const explicitSponsoredOnly = filter && filter.type === 'sponsored';
    const baseQuery = { isHiddenByMod: false, ...filter };
    if (cleanExclude.length) {
        baseQuery._id = { $nin: cleanExclude };
    } else if (cursor) {
        const dt = new Date(cursor);
        if (!Number.isNaN(dt.getTime())) baseQuery.createdAt = { $lt: dt };
    }

    const organicQuery = explicitSponsoredOnly
        ? baseQuery
        : { ...baseQuery, type: filter.type ? filter.type : { $ne: 'sponsored' } };

    const canInjectAds = !explicitSponsoredOnly && !filter.type && !filter.authorId && !filter.groupId && !filter.pageId;

    const sponsoredQuery = canInjectAds
        ? {
            isHiddenByMod: false,
            type: 'sponsored',
            'sponsoredMeta.active': { $ne: false },
            ...(cleanExclude.length ? { _id: { $nin: cleanExclude } } : {}),
        }
        : null;

    const [organicCandidates, sponsoredCandidates] = await Promise.all([
        Post.find(organicQuery)
            .sort({ createdAt: -1 })
            .limit(Math.max(limit * 4, 24))
            .populate('authorId', 'firstName lastName username avatarUrl headline designation location geo isVerifiedBadge planTier isFounder')
            .populate('pageId', 'pageName displayName slug avatarUrl isVerified')
            .populate('groupId', 'name slug avatarUrl privacy')
            .populate('eventId', 'title slug coverUrl startDate startTime startAt location geo isOnline category')
            .populate({
                path: 'repostOfId',
                populate: [
                    { path: 'authorId', select: 'firstName lastName username avatarUrl headline location geo isVerifiedBadge planTier isFounder' },
                    { path: 'eventId', select: 'title slug coverUrl startDate startTime startAt location geo isOnline category' },
                ],
            })
            .lean(),
        sponsoredQuery
            ? Post.find(sponsoredQuery)
                .sort({ updatedAt: -1, createdAt: -1 })
                .limit(24)
                .populate('authorId', 'firstName lastName username avatarUrl headline designation location geo isVerifiedBadge planTier isFounder')
                .populate('pageId', 'pageName displayName slug avatarUrl isVerified')
                .lean()
            : Promise.resolve([]),
    ]);

    const visibleOrganic = organicCandidates.filter((p) => p.authorId && canViewPost(p, viewerId, graph));

    // Sort organic posts by smart EdgeRank score + Facebook-style local proximity boost
    const rankedOrganic = visibleOrganic
        .map((post) => {
            const rel = computeLocationRelevance(post, viewerGeo);
            if (rel.distanceKm !== null) post.distanceKm = rel.distanceKm;
            return { post, score: scorePost(post, viewerId, graph, weights, viewerGeo) };
        })
        .sort((a, b) => b.score - a.score)
        .map((item) => item.post);

    // Diversity cap: avoid >2 consecutive posts by same author
    const diversified = [];
    const deferred = [];
    for (const post of rankedOrganic) {
        const len = diversified.length;
        const aId = String(post.authorId._id);
        if (
            len >= 2
            && String(diversified[len - 1].authorId._id) === aId
            && String(diversified[len - 2].authorId._id) === aId
        ) {
            deferred.push(post);
        } else {
            diversified.push(post);
        }
    }
    const orderedOrganic = diversified.concat(deferred);

    // Facebook-style Ad Auction + Pacing: never place sponsored ads back-to-back.
    // Interleave at most 1 funded, active ad per `adSpacing` organic posts.
    let ordered = orderedOrganic;
    if (canInjectAds && sponsoredCandidates.length > 0 && orderedOrganic.length > 0) {
        const visibleAds = sponsoredCandidates.filter((p) => p.authorId && canViewPost(p, viewerId, graph));
        const campaignIds = visibleAds.map((p) => p.sponsoredMeta?.campaignId).filter(Boolean);
        const campaigns = campaignIds.length
            ? await AdCampaign.find({ _id: { $in: campaignIds } }).lean()
            : [];
        const campMap = new Map(campaigns.map((c) => [String(c._id), c]));

        const eligibleAds = visibleAds
            .filter((p) => {
                const cid = p.sponsoredMeta?.campaignId ? String(p.sponsoredMeta.campaignId) : '';
                if (!cid) return true; // Admin direct CMS sponsored card
                const c = campMap.get(cid);
                if (!c) return false;
                if (c.status !== 'approved' || c.paymentStatus !== 'paid') return false;
                if ((Number(c.spentAmount) || 0) >= (Number(c.budgetAmount) || 0)) return false;
                if (c.endsAt && new Date(c.endsAt).getTime() <= Date.now()) return false;
                return true;
            })
            .map((p) => {
                const c = p.sponsoredMeta?.campaignId ? campMap.get(String(p.sponsoredMeta.campaignId)) : null;
                return { post: p, score: scoreSponsoredCandidate(p, c, viewerGeo), advId: String(p.authorId._id) };
            })
            .sort((a, b) => b.score - a.score);

        // Enforce advertiser diversity inside the batch
        const pacedAds = [];
        const seenAdvertisers = new Set();
        for (const item of eligibleAds) {
            if (!seenAdvertisers.has(item.advId)) {
                seenAdvertisers.add(item.advId);
                pacedAds.push(item.post);
            }
        }
        for (const item of eligibleAds) {
            if (!pacedAds.includes(item.post)) pacedAds.push(item.post);
        }

        const adSpacing = Math.max(4, Number(weights?.sponsoredFrequency) || 5);
        const maxAdsInBatch = Math.max(1, Math.floor(limit / adSpacing));
        const firstAdSlot = Math.min(orderedOrganic.length, Math.min(3, Math.max(2, Math.floor(limit / 2))));
        const mixed = [];
        let adIdx = 0;
        let organicSinceAd = 0;

        for (let i = 0; i < orderedOrganic.length && mixed.length < limit; i++) {
            mixed.push(orderedOrganic[i]);
            organicSinceAd += 1;
            const shouldInsert = adIdx < pacedAds.length
                && adIdx < maxAdsInBatch
                && mixed.length < limit
                && ((adIdx === 0 && organicSinceAd >= firstAdSlot) || (adIdx > 0 && organicSinceAd >= adSpacing));
            if (shouldInsert) {
                mixed.push(pacedAds[adIdx++]);
                organicSinceAd = 0;
            }
        }
        ordered = mixed;
    }

    const merged = ordered.slice(0, limit);
    const hydrated = await hydratePosts(merged, viewerId, graph, { commentLimit: 2, replyLimit: 2, viewerLang });

    const organicLast = [...orderedOrganic.slice(0, limit)].pop();
    const hasMore = orderedOrganic.length > limit || organicCandidates.length >= Math.max(limit * 4, 24);
    const lastPost = organicLast || (merged.length ? merged[merged.length - 1] : null);
    const nextCursor = hasMore && lastPost ? new Date(lastPost.createdAt).toISOString() : null;

    return { posts: hydrated, nextCursor, hasMore };
}

module.exports = {
    getViewerGraph,
    canViewPost,
    hydratePosts,
    getRankedFeed,
};
