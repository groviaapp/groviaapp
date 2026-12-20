const { User, Connection, Follow, Group, GroupMember, Event } = require('../models');
const { computeLocationRelevance } = require('./locationService');

const recCache = new Map();
const REC_TTL_MS = 5 * 60 * 1000;

/**
 * Facebook-Style "People You May Know" Multi-Signal Graph Scoring:
 * - 2nd-degree mutual connections
 * - Shared active groups
 * - Shared location / city / state / proximity
 * - Shared workplaces or schools
 * - Shared page interests
 */
async function getPeopleYouMayKnow(userId, limit = 8, viewerGeo = null) {
    if (!userId) {
        return User.find({ status: 'active' })
            .sort({ followersCount: -1 })
            .limit(limit)
            .select('firstName lastName username avatarUrl headline designation location isVerifiedBadge planTier isFounder followersCount')
            .lean();
    }

    const geoSig = viewerGeo ? `${viewerGeo.city || ''}:${viewerGeo.state || ''}` : '';
    const cacheKey = `${userId}:${limit}:${geoSig}`;
    const cached = recCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < REC_TTL_MS) {
        return cached.data;
    }

    const [viewer, myConnections, myFollows, myMemberships] = await Promise.all([
        User.findById(userId).select('location geo workplaces educations interests').lean(),
        Connection.find({
            $or: [{ requesterId: userId }, { recipientId: userId }],
        }).lean(),
        Follow.find({ followerId: userId, targetType: 'user' }).select('targetId').lean(),
        GroupMember.find({ userId, status: 'active' }).select('groupId').lean(),
    ]);

    const excluded = new Set([String(userId)]);
    const myFriends = [];
    for (const c of myConnections) {
        const other = String(c.requesterId) === String(userId) ? String(c.recipientId) : String(c.requesterId);
        excluded.add(other);
        if (c.status === 'accepted') myFriends.push(other);
    }

    const followedSet = new Set(myFollows.map((f) => String(f.targetId)));
    const myGroupIds = myMemberships.map((m) => m.groupId);

    // 2-hop mutual friends + shared group members in parallel
    const [secondDegree, groupPeers] = await Promise.all([
        myFriends.length
            ? Connection.find({
                $or: [{ requesterId: { $in: myFriends } }, { recipientId: { $in: myFriends } }],
                status: 'accepted',
            }).lean()
            : Promise.resolve([]),
        myGroupIds.length
            ? GroupMember.find({
                groupId: { $in: myGroupIds },
                userId: { $ne: userId },
                status: 'active',
            }).limit(150).select('userId groupId').lean()
            : Promise.resolve([]),
    ]);

    const mutualMap = new Map();
    for (const c of secondDegree) {
        const reqId = String(c.requesterId);
        const recId = String(c.recipientId);
        const friendIsReq = myFriends.includes(reqId);
        const candidateId = friendIsReq ? recId : reqId;
        const mutualFriendId = friendIsReq ? reqId : recId;

        if (!excluded.has(candidateId)) {
            if (!mutualMap.has(candidateId)) mutualMap.set(candidateId, new Set());
            mutualMap.get(candidateId).add(mutualFriendId);
        }
    }

    const sharedGroupCountMap = new Map();
    for (const gm of groupPeers) {
        const uid = String(gm.userId);
        if (!excluded.has(uid)) {
            sharedGroupCountMap.set(uid, (sharedGroupCountMap.get(uid) || 0) + 1);
        }
    }

    const priorityIds = Array.from(new Set([...mutualMap.keys(), ...sharedGroupCountMap.keys()])).slice(0, 40);
    const excludeArr = Array.from(excluded);

    const priorityUsers = priorityIds.length
        ? await User.find({ _id: { $in: priorityIds }, status: 'active' })
            .select('firstName lastName username avatarUrl headline designation location geo workplaces educations interests isVerifiedBadge planTier isFounder followersCount')
            .lean()
        : [];
    let extraPool = [];
    if (priorityUsers.length < limit) {
        const needed = Math.max(limit * 2, 24);
        extraPool = await User.find({ _id: { $nin: [...excludeArr, ...priorityIds] }, status: 'active' })
            .sort({ followersCount: -1, lastActiveAt: -1 })
            .limit(needed)
            .select('firstName lastName username avatarUrl headline designation location geo workplaces educations interests isVerifiedBadge planTier isFounder followersCount')
            .lean();

        // When total active users on the platform is still small, expand to include unfollowed active users too
        if (priorityUsers.length + extraPool.length < limit) {
            const alreadyInIds = new Set([
                String(userId),
                ...priorityUsers.map((u) => String(u._id)),
                ...extraPool.map((u) => String(u._id)),
                ...Array.from(followedSet),
            ]);
            const blockedIds = myConnections
                .filter((c) => c.status === 'blocked')
                .map((c) => (String(c.requesterId) === String(userId) ? String(c.recipientId) : String(c.requesterId)));
            for (const bid of blockedIds) alreadyInIds.add(bid);

            const smallAppExpand = await User.find({ _id: { $nin: Array.from(alreadyInIds) }, status: 'active' })
                .sort({ followersCount: -1, lastActiveAt: -1 })
                .limit(limit - (priorityUsers.length + extraPool.length))
                .select('firstName lastName username avatarUrl headline designation location geo workplaces educations interests isVerifiedBadge planTier isFounder followersCount')
                .lean();
            extraPool = extraPool.concat(smallAppExpand);
        }
    }

    const effectiveGeo = viewerGeo || viewer?.geo || null;
    const myCompanies = new Set((viewer?.workplaces || []).map((w) => String(w.company || '').toLowerCase()).filter(Boolean));
    const mySchools = new Set((viewer?.educations || []).map((ed) => String(ed.school || '').toLowerCase()).filter(Boolean));
    const myInterestSet = new Set((viewer?.interests || []).map(String));

    const scoredCandidates = priorityUsers.concat(extraPool).map((u) => {
        const uid = String(u._id);
        const mutualCount = mutualMap.get(uid)?.size || 0;
        const sharedGroupsCount = sharedGroupCountMap.get(uid) || 0;

        let score = mutualCount * 40 + sharedGroupsCount * 22;
        let reason = '';

        if (mutualCount > 0) {
            reason = `${mutualCount} mutual ${mutualCount === 1 ? 'connection' : 'connections'}`;
        }

        const rel = computeLocationRelevance(u, effectiveGeo);
        if (rel.boost > 1.0) {
            score += Math.round((rel.boost - 1.0) * 18);
            if (!reason && (u.geo?.city || u.location)) {
                reason = `Near ${u.geo?.city || u.location.split(',')[0]}`;
            }
        }

        const matchedCompany = (u.workplaces || []).find((w) => w.company && myCompanies.has(w.company.toLowerCase()));
        if (matchedCompany) {
            score += 24;
            if (!reason) reason = `Works at ${matchedCompany.company}`;
        }

        const matchedSchool = (u.educations || []).find((ed) => ed.school && mySchools.has(ed.school.toLowerCase()));
        if (matchedSchool) {
            score += 20;
            if (!reason) reason = `Studied at ${matchedSchool.school}`;
        }

        const sharedInterests = (u.interests || []).filter((id) => myInterestSet.has(String(id))).length;
        score += sharedInterests * 12;

        if (!reason && sharedGroupsCount > 0) {
            reason = `${sharedGroupsCount} shared ${sharedGroupsCount === 1 ? 'group' : 'groups'}`;
        }

        score += Math.log1p(u.followersCount || 0) * 2;
        if (followedSet.has(uid)) score += 3;

        return {
            ...u,
            mutualCount,
            sharedGroupsCount,
            suggestionReason: reason,
            isFollowing: followedSet.has(uid),
            _score: score,
        };
    });

    scoredCandidates.sort((a, b) => b._score - a._score);
    const result = scoredCandidates.slice(0, limit).map(({ _score, workplaces, educations, interests, geo, ...rest }) => rest);

    recCache.set(cacheKey, { ts: Date.now(), data: result });
    return result;
}

function invalidateRecommendations(userId) {
    for (const key of recCache.keys()) {
        if (key.startsWith(`${userId}:`)) recCache.delete(key);
    }
}

async function getSuggestedGroups(userId, limit = 6) {
    const joinedIds = userId
        ? (await GroupMember.find({ userId, status: { $in: ['active', 'pending'] } }).select('groupId').lean()).map((m) => m.groupId)
        : [];
    return Group.find({ _id: { $nin: joinedIds }, isSuspended: false })
        .sort({ membersCount: -1, createdAt: -1 })
        .limit(limit)
        .lean();
}

async function getRelatedEvents(excludeId = null, limit = 4) {
    const filter = { isCancelled: false };
    if (excludeId) filter._id = { $ne: excludeId };
    return Event.find(filter).sort({ startAt: 1, goingCount: -1 }).limit(limit).lean();
}

module.exports = {
    getPeopleYouMayKnow,
    invalidateRecommendations,
    getSuggestedGroups,
    getRelatedEvents,
};
