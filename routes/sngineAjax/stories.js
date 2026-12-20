'use strict';

const { Story, User, Follow, MediaCatalog, Notification } = require('../../models');
const { isOid, getActiveStories } = require('../../services/sngineCoreService');

const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v)(\?|$)/i;

function formatStoryItemForViewer(doc, it, viewerId) {
    const uid = viewerId ? String(viewerId) : '';
    const seen = uid
        ? (it.seenByUserIds || []).some((s) => String(s) === uid)
        : false;
    const myReactObj = uid
        ? (it.reactions || []).find((r) => String(r.userId) === uid)
        : null;
    const rawPreview = String(it.previewUrl || '').trim();
    const isVideo = it.type === 'video' || VIDEO_EXT_RE.test(String(it.url || ''));
    const safeThumb = rawPreview && !VIDEO_EXT_RE.test(rawPreview) ? rawPreview : '';

    // Build poll structure expected by stories.js (stories_context accesses item.poll.voted!)
    const pollOpts = Array.isArray(it.poll?.options) ? it.poll.options : [];
    const votes = [
        pollOpts[0] ? (pollOpts[0].votes || []).length : 0,
        pollOpts[1] ? (pollOpts[1].votes || []).length : 0,
    ];
    let voted = 0;
    if (uid && pollOpts.length >= 2) {
        if ((pollOpts[0].votes || []).some((v) => String(v) === uid)) voted = 1;
        else if ((pollOpts[1].votes || []).some((v) => String(v) === uid)) voted = 2;
    }

    let layers = Array.isArray(it.layers) ? it.layers : [];
    if (!layers.length && it.caption) {
        layers = [{
            type: 'text',
            text: it.caption,
            x: 0.5,
            y: 0.82,
            scale: 1,
            rotation: 0,
            color: '#ffffff',
            background: 'rgba(0, 0, 0, 0.5)',
            font: 'modern',
            align: 'center',
        }];
    }

    const viewsCount = Math.max((it.views || []).length, (it.seenByUserIds || []).length);
    return {
        id: String(it._id),
        story_id: String(doc._id),
        type: it.type === 'text' ? 'text' : (isVideo ? 'video' : 'photo'),
        source: it.url || '',
        thumbnail: safeThumb,
        duration: Number(it.durationSec) || (isVideo ? 15 : 5),
        time: it.createdAt ? new Date(it.createdAt).toISOString() : new Date().toISOString(),
        seen,
        privacy: it.audience || 'public',
        views_count: viewsCount,
        reactions_count: (it.reactions || []).length,
        reaction: myReactObj ? (myReactObj.reaction || 'like') : '',
        layers,
        music: null,
        poll: { votes, voted },
        filter: it.filter || '',
        background: it.background || 'aurora',
        drawing: it.drawing || '',
    };
}

async function buildUserStoriesPayload(authorId, viewer, opts = {}) {
    if (!isOid(authorId)) return { items: [] };
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const docs = await Story.find({ authorId })
        .populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier')
        .sort({ createdAt: 1 })
        .lean();

    if (!docs.length || !docs[0].authorId) return { items: [] };
    const author = docs[0].authorId;
    const viewerId = viewer ? String(viewer._id) : '';
    const isMe = Boolean(viewerId && viewerId === String(author._id));
    const isAdmin = Boolean(viewer && ['admin', 'super_admin', 'moderator'].includes(viewer.role));

    const items = [];
    for (const doc of docs) {
        const sorted = (doc.items || [])
            .filter((it) => {
                if (opts.includeArchive) return true;
                if (it.isArchived) return false;
                if (it.expiresAt && new Date(it.expiresAt) < new Date()) return false;
                if (it.createdAt && new Date(it.createdAt) < cutoff) return false;
                return true;
            })
            .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0)); // oldest -> recent last
        for (const it of sorted) {
            items.push(formatStoryItemForViewer(doc, it, viewerId));
        }
    }

    if (!items.length) return { items: [] };

    let canFollow = false;
    if (viewerId && !isMe) {
        const alreadyFollowing = await Follow.exists({ followerId: viewer._id, targetType: 'user', targetId: author._id });
        canFollow = !alreadyFollowing;
    }

    let start = 0;
    if (opts.targetItemId) {
        const idx = items.findIndex((i) => i.id === String(opts.targetItemId) || i.story_id === String(opts.targetItemId));
        if (idx >= 0) start = idx;
    }

    const fullName = [author.firstName, author.lastName].filter(Boolean).join(' ') || author.username || 'Member';
    return {
        user: {
            id: String(author._id),
            fullname: fullName,
            picture: author.avatarUrl || '/images/avatar/placeholder.jpg',
            url: `/${author.username}`,
        },
        is_me: isMe,
        can_manage: isMe || isAdmin,
        can_reply: Boolean(viewerId && !isMe),
        can_react: Boolean(viewerId && !isMe),
        can_highlight: isMe,
        can_repost: Boolean(viewerId && !isMe),
        can_follow: canFollow,
        can_tip: false,
        video_max: 30,
        start,
        highlight: opts.highlight || null,
        items,
    };
}

async function findStoryAndItem(targetId, authorFilter = null) {
    if (!isOid(targetId)) return { story: null, item: null };
    const queryByItem = { 'items._id': targetId };
    if (authorFilter) queryByItem.authorId = authorFilter;
    let story = await Story.findOne(queryByItem);
    if (story) {
        const item = story.items.id(targetId) || story.items.find((it) => String(it._id) === String(targetId));
        return { story, item };
    }
    const queryByDoc = { _id: targetId };
    if (authorFilter) queryByDoc.authorId = authorFilter;
    story = await Story.findOne(queryByDoc);
    if (story && story.items.length) {
        return { story, item: story.items[story.items.length - 1] };
    }
    return { story: null, item: null };
}

/**
 * Handles all 6 Sngine includes/ajax/stories/*.php actions:
 * publish, action, load, audience, highlights, music.
 * Preserves Grovia story rules: 24h auto-expiry, chronological recent-last,
 * video preview snapshot, per-viewer blue->grey seen ring, viewer list + owner delete.
 */
async function handleStoriesAjax(req, res) {
    const action = String(req.params.action || '').replace(/\.php$/i, '');
    const body = { ...(req.query || {}), ...(req.body || {}) };
    const viewer = req.user || null;

    try {
        switch (action) {
            case 'publish': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                if (req.method === 'GET' || body.do === 'create') {
                    const composerCfg = {
                        is_admin: ['admin', 'super_admin', 'moderator'].includes(viewer.role),
                        can_upload_videos: true,
                        friends_enabled: true,
                        text: true,
                        polls: true,
                        video_max: 30,
                        music: false,
                        music_itunes: false,
                        music_library: false,
                        music_country: 'NG',
                    };
                    return res.json({
                        callback: `stories_composer_open(${JSON.stringify(composerCfg)});`,
                    });
                }

                let payload = {};
                if (typeof body.story === 'string') {
                    try { payload = JSON.parse(body.story); } catch { payload = {}; }
                } else if (body.story && typeof body.story === 'object') {
                    payload = body.story;
                }

                const mediaUrl = String(payload.source || body.photo || body.video || body.source || '').trim();
                const storyType = payload.type === 'text'
                    ? 'text'
                    : ((payload.type === 'video' || Boolean(body.video) || VIDEO_EXT_RE.test(mediaUrl)) ? 'video' : 'photo');
                if (storyType !== 'text' && !mediaUrl) {
                    return res.json({ error: true, message: 'Please upload a photo or video for your story.' });
                }

                const rawThumb = String(payload.thumbnail || body.thumbnail || body.preview || '').trim();
                const previewUrl = rawThumb && !VIDEO_EXT_RE.test(rawThumb)
                    ? rawThumb
                    : (storyType === 'photo' ? mediaUrl : '');

                const now = new Date();
                const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);
                const layers = Array.isArray(payload.layers) ? payload.layers : [];
                const pollLayer = layers.find((l) => l && l.type === 'poll' && Array.isArray(l.options));

                const newItem = {
                    type: storyType,
                    url: mediaUrl,
                    previewUrl,
                    durationSec: Number(payload.duration) || (storyType === 'video' ? 15 : 5),
                    background: String(payload.background || 'aurora'),
                    filter: String(payload.filter || ''),
                    drawing: String(payload.drawing || ''),
                    layers,
                    caption: String(payload.message || body.message || body.caption || ''),
                    audience: ['public', 'friends', 'close_friends', 'custom'].includes(payload.privacy || body.audience)
                        ? (payload.privacy || body.audience)
                        : 'public',
                    poll: pollLayer ? {
                        question: String(pollLayer.question || ''),
                        options: pollLayer.options.slice(0, 2).map((opt) => ({ text: String(opt), votes: [] })),
                    } : undefined,
                    createdAt: now,
                    expiresAt,
                };

                let story = await Story.findOne({ authorId: viewer._id });
                if (!story) {
                    story = await Story.create({ authorId: viewer._id, items: [newItem], expiresAt });
                } else {
                    story.items.push(newItem);
                    story.expiresAt = expiresAt;
                    await story.save();
                }
                const createdItem = story.items[story.items.length - 1];
                return res.json({
                    story_id: String(createdItem ? createdItem._id : story._id),
                    ok: true,
                });
            }

            case 'action': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                const doAct = String(body.do || '');
                const targetId = String(body.id || body.item_id || body.story_id || '').trim();

                if (doAct === 'view') {
                    const { story, item } = await findStoryAndItem(targetId);
                    if (story && item) {
                        if (!item.seenByUserIds.some((u) => String(u) === String(viewer._id))) {
                            item.seenByUserIds.push(viewer._id);
                            item.views.push({ userId: viewer._id, viewedAt: new Date() });
                            await story.save();
                        }
                    }
                    return res.json({ ok: true });
                }

                if (doAct === 'delete') {
                    const isAdmin = ['admin', 'super_admin', 'moderator'].includes(viewer.role);
                    const { story, item } = await findStoryAndItem(targetId, isAdmin ? null : viewer._id);
                    if (story && item) {
                        story.items = story.items.filter((it) => String(it._id) !== String(item._id));
                        if (story.items.length === 0) await Story.deleteOne({ _id: story._id });
                        else await story.save();
                    }
                    return res.json({ ok: true });
                }

                if (doAct === 'react') {
                    const { story, item } = await findStoryAndItem(targetId);
                    if (story && item) {
                        const reaction = String(body.reaction || 'love');
                        item.reactions = (item.reactions || []).filter((r) => String(r.userId) !== String(viewer._id));
                        item.reactions.push({ userId: viewer._id, reaction, createdAt: new Date() });
                        await story.save();

                        if (String(story.authorId) !== String(viewer._id)) {
                            const emojiMap = { like: '👍', love: '❤️', haha: '😂', yay: '🎉', wow: '😮', sad: '😢', angry: '😡' };
                            const icon = emojiMap[reaction] || '❤️';
                            await Notification.create({
                                recipientId: story.authorId,
                                latestActorId: viewer._id,
                                actorIds: [viewer._id],
                                type: 'reaction',
                                message: `${viewer.firstName || viewer.username} reacted ${icon} to your story`,
                                actionUrl: `/stories/archive`,
                            }).catch(() => {});
                        }
                        return res.json({
                            ok: true,
                            reaction,
                            reactions_count: item.reactions.length,
                        });
                    }
                    return res.json({ ok: true, reaction: '', reactions_count: 0 });
                }

                if (doAct === 'unreact') {
                    const { story, item } = await findStoryAndItem(targetId);
                    if (story && item) {
                        item.reactions = (item.reactions || []).filter((r) => String(r.userId) !== String(viewer._id));
                        await story.save();
                        return res.json({
                            ok: true,
                            reaction: '',
                            reactions_count: item.reactions.length,
                        });
                    }
                    return res.json({ ok: true, reaction: '', reactions_count: 0 });
                }

                if (doAct === 'vote') {
                    const optionIdx = Math.max(0, (parseInt(body.option, 10) || 1) - 1);
                    const { story, item } = await findStoryAndItem(targetId);
                    if (story && item && item.poll && Array.isArray(item.poll.options) && item.poll.options[optionIdx]) {
                        for (const opt of item.poll.options) {
                            opt.votes = (opt.votes || []).filter((u) => String(u) !== String(viewer._id));
                        }
                        item.poll.options[optionIdx].votes.push(viewer._id);
                        await story.save();
                        return res.json({
                            poll: {
                                votes: [
                                    (item.poll.options[0]?.votes || []).length,
                                    (item.poll.options[1]?.votes || []).length,
                                ],
                                voted: optionIdx + 1,
                            },
                        });
                    }
                    return res.json({ poll: { votes: [0, 0], voted: optionIdx + 1 } });
                }

                if (doAct === 'repost') {
                    const { item } = await findStoryAndItem(targetId);
                    if (item) {
                        const now = new Date();
                        const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);
                        const clone = {
                            type: item.type || 'photo',
                            url: item.url || '',
                            previewUrl: item.previewUrl || '',
                            durationSec: item.durationSec || 5,
                            background: item.background || 'aurora',
                            filter: item.filter || '',
                            drawing: item.drawing || '',
                            layers: item.layers || [],
                            caption: item.caption || '',
                            audience: 'public',
                            createdAt: now,
                            expiresAt,
                        };
                        let myStory = await Story.findOne({ authorId: viewer._id });
                        if (!myStory) myStory = await Story.create({ authorId: viewer._id, items: [clone], expiresAt });
                        else {
                            myStory.items.push(clone);
                            myStory.expiresAt = expiresAt;
                            await myStory.save();
                        }
                        return res.json({ story_id: String(myStory.items[myStory.items.length - 1]._id) });
                    }
                    return res.json({ ok: true });
                }

                return res.json({ ok: true });
            }

            case 'load': {
                const doType = String(body.do || '');
                const targetId = String(body.id || '').trim();

                if (doType === 'user') {
                    const data = await buildUserStoriesPayload(targetId, viewer);
                    return res.json(data);
                }

                if (doType === 'story' || doType === 'archive') {
                    const { story, item } = await findStoryAndItem(targetId);
                    if (!story) return res.json({ items: [] });
                    const data = await buildUserStoriesPayload(story.authorId, viewer, {
                        targetItemId: item ? item._id : targetId,
                        includeArchive: doType === 'archive',
                    });
                    return res.json(data);
                }

                if (doType === 'highlight') {
                    const hl = isOid(targetId) ? await MediaCatalog.findById(targetId).lean() : null;
                    if (!hl || !hl.userId) return res.json({ items: [] });
                    const data = await buildUserStoriesPayload(hl.userId, viewer, {
                        includeArchive: true,
                        highlight: { id: String(hl._id), title: hl.title || 'Highlight' },
                    });
                    return res.json(data);
                }

                if (doType === 'viewers') {
                    const offset = Math.max(0, parseInt(body.offset, 10) || 0);
                    const pageSize = 15;
                    const { item } = await findStoryAndItem(targetId);
                    if (!item) {
                        return res.json({ views_count: 0, reactions_count: 0, count: 0, more: false, viewers: '' });
                    }
                    const viewerIdsSet = new Set();
                    for (const v of item.views || []) if (v.userId) viewerIdsSet.add(String(v.userId));
                    for (const s of item.seenByUserIds || []) viewerIdsSet.add(String(s));
                    const reactionByUser = new Map((item.reactions || []).map((r) => [String(r.userId), r.reaction]));

                    const allIds = [...viewerIdsSet].filter(isOid);
                    const sliceIds = allIds.slice(offset * pageSize, (offset + 1) * pageSize);
                    const userDocs = sliceIds.length
                        ? await User.find({ _id: { $in: sliceIds } }).select('firstName lastName username avatarUrl isVerifiedBadge planTier').lean()
                        : [];
                    const viewers = userDocs.map((u) => ({
                        user_id: String(u._id),
                        user_name: u.username,
                        user_firstname: u.firstName || '',
                        user_lastname: u.lastName || '',
                        user_fullname: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username,
                        user_picture: u.avatarUrl || '/images/avatar/placeholder.jpg',
                        user_verified: Boolean(u.isVerifiedBadge || u.planTier === 'pro'),
                        reaction: reactionByUser.get(String(u._id)) || '',
                    }));
                    const html = res.renderNovaHtml('ajax.stories.viewers.tpl', { viewers });
                    return res.json({
                        views_count: allIds.length,
                        reactions_count: (item.reactions || []).length,
                        count: viewers.length,
                        more: (offset + 1) * pageSize < allIds.length,
                        viewers: html,
                    });
                }

                const { stories } = await getActiveStories(viewer ? String(viewer._id) : null);
                return res.json({ stories: stories.users });
            }

            case 'highlights': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                if (body.title) {
                    await MediaCatalog.create({
                        catalogType: 'story_highlight',
                        userId: viewer._id,
                        title: String(body.title).trim(),
                        image: body.cover || '',
                    });
                    return res.json({ success: true, message: 'Highlight created.' });
                }
                const list = await MediaCatalog.find({ catalogType: 'story_highlight', userId: viewer._id }).lean();
                return res.json({ highlights: list });
            }

            case 'music': {
                const tracks = await MediaCatalog.find({ catalogType: 'story_music', active: true }).lean();
                return res.json({ tracks });
            }

            case 'audience':
                return res.json({ ok: true });

            default:
                return res.json({ ok: true });
        }
    } catch (err) {
        return res.json({ error: true, message: err.message || 'Story action failed.' });
    }
}

module.exports = { handleStoriesAjax };
