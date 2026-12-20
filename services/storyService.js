const { Story, Connection, Reaction } = require('../models');
const { isDbConnected } = require('../config/db');
const { getViewerGraph } = require('./feedRankerService');

/**
 * Compute 2-hop mutual friend counts for candidate story authors.
 * Keeps discovery lightweight by scoping to active story authors only.
 */
async function getMutualCountsForAuthors(viewerId, friendIdsSet, candidateAuthorIds) {
    const mutualCounts = new Map();
    if (!viewerId || !friendIdsSet.size || !candidateAuthorIds.length) return mutualCounts;

    const myFriends = Array.from(friendIdsSet);
    const conns = await Connection.find({
        status: 'accepted',
        $or: [
            { requesterId: { $in: myFriends }, recipientId: { $in: candidateAuthorIds } },
            { recipientId: { $in: myFriends }, requesterId: { $in: candidateAuthorIds } },
        ],
    })
        .select('requesterId recipientId')
        .lean();

    for (const c of conns) {
        const reqId = String(c.requesterId);
        const recId = String(c.recipientId);
        const authorId = friendIdsSet.has(reqId) ? recId : reqId;
        const mutualId = friendIdsSet.has(reqId) ? reqId : recId;
        if (!mutualCounts.has(authorId)) mutualCounts.set(authorId, new Set());
        mutualCounts.get(authorId).add(mutualId);
    }

    const result = new Map();
    for (const [authorId, set] of mutualCounts.entries()) {
        result.set(authorId, set.size);
    }
    return result;
}

/**
 * Compute recent viewer engagement affinity (reactions on authors' posts).
 */
async function getRecentInteractionAuthors(viewerId) {
    const map = new Map();
    if (!viewerId) return map;
    const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
    const recentReactions = await Reaction.find({
        userId: viewerId,
        targetType: 'post',
        createdAt: { $gte: since },
    })
        .sort({ createdAt: -1 })
        .limit(60)
        .populate('targetId', 'authorId')
        .lean();

    for (const r of recentReactions) {
        const authorId = r.targetId?.authorId ? String(r.targetId.authorId) : null;
        if (authorId && authorId !== String(viewerId)) {
            map.set(authorId, (map.get(authorId) || 0) + 1);
        }
    }
    return map;
}

const STORY_TTL_MS = 24 * 60 * 60 * 1000;

function isVideoMediaUrl(url) {
    return /\.(mp4|webm|mov|m4v|ogv|3gp)(\?|$)/i.test(String(url || '').trim());
}

function resolveStoryThumbUrl(item, author) {
    const rawPreview = String(item?.previewUrl || '').trim();
    const rawSrc = String(item?.url || '').trim();
    const isVid = item?.type === 'video' || isVideoMediaUrl(rawSrc);
    if (rawPreview && !isVideoMediaUrl(rawPreview) && (!isVid || rawPreview !== rawSrc)) {
        return { previewUrl: rawPreview, hasImageThumb: true };
    }
    if (!isVid && rawSrc && !isVideoMediaUrl(rawSrc)) {
        return { previewUrl: rawSrc, hasImageThumb: true };
    }
    return {
        previewUrl: author?.avatarUrl || '/images/avatar/placeholder.jpg',
        hasImageThumb: false,
    };
}

function isStoryItemActive(item, storyUpdatedAt = null, nowMs = Date.now()) {
    if (!item || !item.url) return false;
    if (item.expiresAt) {
        return new Date(item.expiresAt).getTime() > nowMs;
    }
    const createdMs = new Date(item.createdAt || storyUpdatedAt || 0).getTime();
    return Number.isFinite(createdMs) && createdMs > 0 && (nowMs - createdMs) < STORY_TTL_MS;
}

function filterActiveStoryItems(story, nowMs = Date.now()) {
    if (!story || !Array.isArray(story.items)) return [];
    const fallbackTs = story.updatedAt || story.createdAt || null;
    return story.items
        .filter((it) => isStoryItemActive(it, fallbackTs, nowMs))
        .sort((a, b) => new Date(a.createdAt || fallbackTs || 0).getTime() - new Date(b.createdAt || fallbackTs || 0).getTime());
}

function getNewestItemTime(story) {
    const items = filterActiveStoryItems(story);
    if (!items.length) return new Date(story.updatedAt || story.createdAt || Date.now()).getTime();
    return items.reduce((max, item) => {
        const t = new Date(item.createdAt || story.updatedAt || Date.now()).getTime();
        return t > max ? t : max;
    }, 0);
}

/**
 * Fetch and intelligently rank active stories for the Zuck.js Stories strip.
 * Order: Own story -> Unseen friends/followed (affinity + freshness) -> Unseen discovery -> Seen stories.
 */
async function getFeedStories(viewerId, limit = 25) {
    if (!isDbConnected()) return [];
    const now = new Date();
    const nowMs = now.getTime();
    const viewerStr = viewerId ? String(viewerId) : null;

    const [stories, graph, interactionBoosts] = await Promise.all([
        Story.find({ expiresAt: { $gt: now } })
            .sort({ updatedAt: -1 })
            .limit(Math.max(limit * 2, 40))
            .populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier followersCount status')
            .lean(),
        getViewerGraph(viewerId),
        getRecentInteractionAuthors(viewerId),
    ]);

    const visibleStories = stories
        .map((s) => ({ ...s, activeItems: filterActiveStoryItems(s, nowMs) }))
        .filter((s) => {
            if (!s.authorId || !s.activeItems.length) return false;
            if (s.authorId.status && s.authorId.status !== 'active') return false;
            const authorId = String(s.authorId._id);
            return !graph.blockedUserIds.has(authorId);
        });

    const candidateAuthors = visibleStories
        .map((s) => String(s.authorId._id))
        .filter((id) => id !== viewerStr);
    const mutualCounts = await getMutualCountsForAuthors(viewerId, graph.friendIds, candidateAuthors);

    const scored = visibleStories.map((s) => {
        const author = s.authorId;
        const authorId = String(author._id);
        const isOwn = Boolean(viewerStr && authorId === viewerStr);
        const isFriend = graph.friendIds.has(authorId);
        const isFollowing = graph.followingUserIds.has(authorId);
        const mutuals = mutualCounts.get(authorId) || 0;
        const recentInteractions = interactionBoosts.get(authorId) || 0;

        let unseenCount = 0;
        let totalViews = 0;
        const items = s.activeItems.map((item) => {
            const seenList = item.seenByUserIds || [];
            const viewRecords = Array.isArray(item.views) ? item.views : [];
            const seenCount = Math.max(seenList.length, viewRecords.length);
            const seen = viewerStr
                ? (seenList.some((id) => String(id) === viewerStr) || viewRecords.some((v) => String(v.userId) === viewerStr))
                : false;
            if (!seen) unseenCount += 1;
            totalViews += seenCount;
            const { previewUrl, hasImageThumb } = resolveStoryThumbUrl(item, author);
            return {
                id: String(item._id),
                type: item.type || 'photo',
                length: item.durationSec || 5,
                src: item.url,
                preview: previewUrl,
                hasImageThumb,
                time: Math.floor(new Date(item.createdAt || s.updatedAt).getTime() / 1000),
                link: item.link || '',
                linkText: item.linkText || '',
                seen,
                seenCount,
                viewsCount: seenCount,
            };
        });

        const newestMs = getNewestItemTime(s);
        const ageHours = Math.max(0, (Date.now() - newestMs) / (1000 * 60 * 60));
        const hasUnseen = unseenCount > 0;

        let rankScore = 0;
        if (isOwn) {
            rankScore = 100000 + (hasUnseen ? 500 : 0) + newestMs / 1e8;
        } else {
            const tierBase = hasUnseen
                ? (isFriend || isFollowing ? 4000 : 2500)
                : (isFriend || isFollowing ? 800 : 200);
            const relationshipWeight =
                (isFriend ? 120 : 0) +
                (isFollowing ? 70 : 0) +
                Math.min(mutuals * 20, 80) +
                Math.min(recentInteractions * 15, 75) +
                (author.isVerifiedBadge ? 15 : 0);
            const engagementBoost = Math.log1p(totalViews + (author.followersCount || 0) * 0.1) * 10;
            // Strongly prioritize newest status updates so recent statuses appear first
            const recencyBoost = 500 / Math.pow(ageHours + 0.5, 1.15);
            rankScore = tierBase + recencyBoost + relationshipWeight + engagementBoost;
        }

        return {
            rankScore,
            story: {
                id: String(s._id),
                photo: author.avatarUrl || '/images/avatar/placeholder.jpg',
                name: [author.firstName, author.lastName].filter(Boolean).join(' ') || author.username,
                link: `/u/${author.username}`,
                lastUpdated: Math.floor(newestMs / 1000),
                isOwn,
                isFriend,
                isFollowing,
                isVerified: Boolean(author.isVerifiedBadge || author.planTier === 'pro'),
                unseenCount,
                totalViews,
                authorUsername: author.username,
                items,
            },
        };
    });

    scored.sort((a, b) => b.rankScore - a.rankScore);
    return scored.slice(0, limit).map((x) => x.story);
}

/**
 * Intelligent Suggested Stories discovery for Home Default carousel.
 * Prioritizes non-followed / mutual-friend active stories with real visual previews.
 */
async function getSuggestedStories(viewerId, limit = 10) {
    if (!isDbConnected()) return [];
    const now = new Date();
    const nowMs = now.getTime();
    const viewerStr = viewerId ? String(viewerId) : null;

    const [stories, graph, interactionBoosts] = await Promise.all([
        Story.find({ expiresAt: { $gt: now } })
            .sort({ updatedAt: -1 })
            .limit(40)
            .populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier followersCount status')
            .lean(),
        getViewerGraph(viewerId),
        getRecentInteractionAuthors(viewerId),
    ]);

    const candidates = stories
        .map((s) => ({ ...s, activeItems: filterActiveStoryItems(s, nowMs) }))
        .filter((s) => {
            if (!s.authorId || !s.activeItems.length) return false;
            if (s.authorId.status && s.authorId.status !== 'active') return false;
            const authorId = String(s.authorId._id);
            if (viewerStr && authorId === viewerStr) return false;
            return !graph.blockedUserIds.has(authorId);
        });

    const candidateAuthors = candidates.map((s) => String(s.authorId._id));
    const mutualCounts = await getMutualCountsForAuthors(viewerId, graph.friendIds, candidateAuthors);

    const ranked = candidates.map((s) => {
        const author = s.authorId;
        const authorId = String(author._id);
        const isFriend = graph.friendIds.has(authorId);
        const isFollowing = graph.followingUserIds.has(authorId);
        const mutualCount = mutualCounts.get(authorId) || 0;
        const recentInteractions = interactionBoosts.get(authorId) || 0;

        // Prefer oldest unseen item (or newest item if all seen) for preview continuity
        let previewItem = s.activeItems[s.activeItems.length - 1];
        let unseenCount = 0;
        let totalViews = 0;
        for (let i = 0; i < s.activeItems.length; i += 1) {
            const it = s.activeItems[i];
            const views = it.seenByUserIds || [];
            totalViews += views.length;
            const seen = viewerStr ? views.some((id) => String(id) === viewerStr) : false;
            if (!seen) {
                if (unseenCount === 0) previewItem = it;
                unseenCount += 1;
            }
        }

        const newestMs = getNewestItemTime(s);
        const ageHours = Math.max(0, (Date.now() - newestMs) / (1000 * 60 * 60));

        // Discovery scoring: reward non-followed creators + mutual connections + unseen stories
        const discoveryBoost = !isFriend && !isFollowing ? 35 : !isFollowing ? 18 : 0;
        const mutualBoost = Math.min(mutualCount * 12, 48);
        const unseenBoost = unseenCount > 0 ? 22 : 0;
        const verifiedBoost = author.isVerifiedBadge ? 8 : 0;
        const affinityBoost = Math.min(recentInteractions * 6, 24);
        const engagementBoost = Math.log1p(totalViews + (author.followersCount || 0) * 0.25) * 4;
        const freshnessBoost = 28 / Math.pow(ageHours + 2, 1.1);

        const score = discoveryBoost + mutualBoost + unseenBoost + verifiedBoost + affinityBoost + engagementBoost + freshnessBoost;

        let reason = 'Suggested for you';
        if (mutualCount > 0) reason = `${mutualCount} mutual ${mutualCount === 1 ? 'friend' : 'friends'}`;
        else if (unseenCount > 0 && !isFollowing) reason = 'New story';
        else if (author.isVerifiedBadge) reason = 'Verified creator';
        else if (totalViews > 0) reason = 'Trending story';

        const resolvedPreview = resolveStoryThumbUrl(previewItem, author);
        return {
            score,
            item: {
                storyId: String(s._id),
                itemId: String(previewItem._id),
                authorId,
                firstName: author.firstName,
                lastName: author.lastName,
                fullName: [author.firstName, author.lastName].filter(Boolean).join(' ') || author.username,
                username: author.username,
                avatarUrl: author.avatarUrl || '/images/avatar/placeholder.jpg',
                isVerifiedBadge: Boolean(author.isVerifiedBadge),
                previewUrl: resolvedPreview.previewUrl || '/images/albums/01.jpg',
                hasImageThumb: resolvedPreview.hasImageThumb,
                videoUrl: previewItem.type === 'video' ? previewItem.url : '',
                mediaType: previewItem.type || 'photo',
                itemsCount: s.activeItems.length,
                unseenCount,
                totalViews,
                mutualCount,
                isFollowing,
                isFriend,
                reason,
            },
        };
    });

    ranked.sort((a, b) => b.score - a.score);
    return ranked.slice(0, limit).map((x) => x.item);
}

module.exports = {
    STORY_TTL_MS,
    isStoryItemActive,
    filterActiveStoryItems,
    getFeedStories,
    getSuggestedStories,
};
