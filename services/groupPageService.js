const { Group, GroupMember, Page, Follow, Post, User } = require('../models');
const { getViewerGraph } = require('./feedRankerService');

function sortSpecFromCode(code = 'SG') {
    if (code === 'AB') return { name: 1 };
    if (code === 'NG') return { createdAt: -1 };
    if (code === 'RA') return { updatedAt: -1, postsCount: -1 };
    return { membersCount: -1, postsCount: -1 };
}

async function enrichGroups(groups, viewerId = null) {
    if (!Array.isArray(groups) || !groups.length) return [];
    const groupIds = groups.map((g) => g._id);
    const [activeMembers, viewerMemberships] = await Promise.all([
        GroupMember.find({ groupId: { $in: groupIds }, status: 'active' })
            .populate('userId', 'firstName lastName username avatarUrl')
            .sort({ createdAt: 1 })
            .lean(),
        viewerId
            ? GroupMember.find({ groupId: { $in: groupIds }, userId: viewerId }).lean()
            : Promise.resolve([]),
    ]);

    const avatarsMap = new Map();
    for (const m of activeMembers) {
        if (!m.userId) continue;
        const gid = String(m.groupId);
        if (!avatarsMap.has(gid)) avatarsMap.set(gid, []);
        const arr = avatarsMap.get(gid);
        if (arr.length < 4 && !arr.some((u) => String(u._id) === String(m.userId._id))) {
            arr.push({
                _id: m.userId._id,
                fullName: [m.userId.firstName, m.userId.lastName].filter(Boolean).join(' '),
                username: m.userId.username,
                avatarUrl: m.userId.avatarUrl || '/images/avatar/01.jpg',
            });
        }
    }

    const viewerStatusMap = new Map(viewerMemberships.map((m) => [String(m.groupId), m.status]));

    return groups.map((g) => {
        const gid = String(g._id);
        const memberAvatars = avatarsMap.get(gid) || [];
        const total = Math.max(g.membersCount || 0, memberAvatars.length);
        return {
            ...g,
            memberAvatars,
            extraMembersCount: Math.max(0, total - memberAvatars.length),
            viewerStatus: viewerStatusMap.get(gid) || 'none',
        };
    });
}

async function queryGroups({ viewerId = null, viewerLocation = '', tab = 'suggested', sort = 'SG', limit = 24 } = {}) {
    const filter = { isSuspended: false };
    const sortSpec = sortSpecFromCode(sort);

    let joinedIds = [];
    let friendGroupSet = new Set();
    if (viewerId) {
        joinedIds = await GroupMember.distinct('groupId', { userId: viewerId, status: { $in: ['active', 'pending'] } });
        const graph = await getViewerGraph(viewerId);
        const friendIds = [...graph.friendIds, ...graph.followingUserIds];
        if (friendIds.length) {
            const fIds = await GroupMember.distinct('groupId', { userId: { $in: friendIds }, status: 'active' });
            friendGroupSet = new Set(fIds.map(String));
        }
    }

    if (tab === 'my' && viewerId) {
        filter._id = { $in: joinedIds };
    } else if (tab === 'friends') {
        if (viewerId) {
            filter._id = { $in: Array.from(friendGroupSet) };
        } else {
            filter.privacy = 'public';
        }
    } else if (tab === 'suggested') {
        if (joinedIds.length) {
            filter._id = { $nin: joinedIds };
        }
    } else if (tab === 'popular') {
        // Popular near you prioritizes public/high-member groups near viewerLocation
    } else if (tab === 'more') {
        if (joinedIds.length) {
            filter._id = { $nin: joinedIds };
        }
    }

    const raw = await Group.find(filter)
        .sort(sortSpec)
        .limit(Math.max(limit * 2, 24))
        .populate('creatorId', 'firstName lastName username avatarUrl')
        .lean();

    const locTokens = String(viewerLocation || '')
        .toLowerCase()
        .split(/[\s,]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 3);

    const hasLocMatch = (g) => {
        if (!locTokens.length) return false;
        const hay = `${g.location || ''} ${g.name || ''} ${g.description || ''}`.toLowerCase();
        return locTokens.some((tok) => hay.includes(tok));
    };

    let ordered = raw;
    if (sort === 'SG') {
        if (tab === 'suggested') {
            ordered = [...raw].sort((a, b) => {
                const aScore = (friendGroupSet.has(String(a._id)) ? 50 : 0) + (hasLocMatch(a) ? 20 : 0) + (a.membersCount || 0) + (a.postsCount || 0) * 2;
                const bScore = (friendGroupSet.has(String(b._id)) ? 50 : 0) + (hasLocMatch(b) ? 20 : 0) + (b.membersCount || 0) + (b.postsCount || 0) * 2;
                return bScore - aScore;
            });
        } else if (tab === 'popular') {
            ordered = [...raw].sort((a, b) => {
                const aScore = (hasLocMatch(a) ? 100 : 0) + (a.membersCount || 0) * 2 + (a.postsCount || 0) + (a.isVerified ? 10 : 0);
                const bScore = (hasLocMatch(b) ? 100 : 0) + (b.membersCount || 0) * 2 + (b.postsCount || 0) + (b.isVerified ? 10 : 0);
                return bScore - aScore;
            });
        } else if (tab === 'more') {
            ordered = [...raw].sort((a, b) => {
                const aRank = (a.isVerified ? 5 : 0) + (new Date(a.createdAt).getTime() / 1e12);
                const bRank = (b.isVerified ? 5 : 0) + (new Date(b.createdAt).getTime() / 1e12);
                return bRank - aRank;
            });
        }
    }

    return enrichGroups(ordered.slice(0, limit), viewerId);
}

async function enrichPages(pages, viewerId = null) {
    if (!Array.isArray(pages) || !pages.length) return [];
    const pageIds = pages.map((p) => p._id);
    const [follows, postCounts] = await Promise.all([
        viewerId
            ? Follow.find({ followerId: viewerId, targetType: 'page', targetId: { $in: pageIds } }).select('targetId').lean()
            : Promise.resolve([]),
        Post.aggregate([
            { $match: { pageId: { $in: pageIds }, isHiddenByMod: false } },
            { $group: { _id: '$pageId', count: { $sum: 1 } } },
        ]),
    ]);
    const followedSet = new Set(follows.map((f) => String(f.targetId)));
    const postsMap = new Map(postCounts.map((c) => [String(c._id), c.count]));

    return pages.map((p) => ({
        ...p,
        viewerFollowing: followedSet.has(String(p._id)),
        isOwner: Boolean(
            viewerId && (
                String(p.ownerId) === String(viewerId)
                || (p.roles || []).some((r) => String(r.userId) === String(viewerId))
            )
        ),
        postsCount: postsMap.get(String(p._id)) || 0,
    }));
}

async function queryPages({ viewerId = null, tab = 'discover', category = '', limit = 24 } = {}) {
    const filter = { isSuspended: false };
    if (category && category !== 'all') {
        filter.category = new RegExp(`^${category.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    }
    if (tab === 'my' && viewerId) {
        filter.$or = [{ ownerId: viewerId }, { 'roles.userId': viewerId }];
    } else if (tab === 'following' && viewerId) {
        const ids = await Follow.distinct('targetId', { followerId: viewerId, targetType: 'page' });
        filter._id = { $in: ids };
    }

    const raw = await Page.find(filter)
        .sort({ followersCount: -1, createdAt: -1 })
        .limit(limit)
        .populate('ownerId', 'firstName lastName username avatarUrl')
        .lean();
    return enrichPages(raw, viewerId);
}

module.exports = {
    enrichGroups,
    queryGroups,
    enrichPages,
    queryPages,
};
