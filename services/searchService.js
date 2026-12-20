const { User, Post, Group, Page, Event, BlogPost, HelpArticle } = require('../models');

function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function globalSearch({ query, viewerId = null, limit = 6 }) {
    const q = String(query || '').trim();
    if (!q) {
        return { users: [], posts: [], groups: [], pages: [], events: [], blogs: [], help: [] };
    }

    const rx = new RegExp(escapeRegex(q), 'i');

    const [users, posts, groups, pages, events, blogs, help] = await Promise.all([
        User.find({
            status: 'active',
            $or: [{ firstName: rx }, { lastName: rx }, { username: rx }, { headline: rx }],
        })
            .limit(limit)
            .select('firstName lastName username avatarUrl headline isVerifiedBadge planTier')
            .lean(),
        Post.find({
            isHiddenByMod: false,
            audience: 'public',
            $or: [{ title: rx }, { content: rx }, { hashtags: rx }],
        })
            .sort({ createdAt: -1 })
            .limit(limit)
            .populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier')
            .lean(),
        Group.find({ isSuspended: false, $or: [{ name: rx }, { description: rx }, { category: rx }] })
            .limit(limit)
            .lean(),
        Page.find({ isSuspended: false, $or: [{ pageName: rx }, { displayName: rx }, { category: rx }] })
            .limit(limit)
            .lean(),
        Event.find({ isCancelled: false, $or: [{ title: rx }, { description: rx }, { location: rx }] })
            .limit(limit)
            .lean(),
        BlogPost.find({ isPublished: true, $or: [{ title: rx }, { excerpt: rx }, { tags: rx }] })
            .limit(limit)
            .lean(),
        HelpArticle.find({ isPublished: true, $or: [{ title: rx }, { summary: rx }] })
            .limit(limit)
            .lean(),
    ]);

    if (viewerId && q.length >= 2) {
        const viewer = await User.findById(viewerId).select('privacyPrefs.saveSearchHistory').lean();
        if (viewer?.privacyPrefs?.saveSearchHistory !== false) {
            await User.updateOne(
                { _id: viewerId },
                {
                    $push: {
                        searchHistory: {
                            $each: [{ query: q, searchedAt: new Date() }],
                            $slice: -20,
                        },
                    },
                }
            ).catch(() => {});
        }
    }

    return { users, posts, groups, pages, events, blogs, help };
}

module.exports = { globalSearch };
