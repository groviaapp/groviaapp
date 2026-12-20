'use strict';

const crypto = require('crypto');
const { LiveStream, Post, Comment, UserSocialMeta, Follow, Notification } = require('../../models');
const { CHANNELS, triggerEvent } = require('../../config/pusher');
const { isOid, toSngineComment, toSnginePost } = require('../../services/sngineCoreService');
const { uploadBufferToR2 } = require('../../config/r2');

async function resolveLiveThumbnail(rawThumb) {
    const raw = String(rawThumb || '').trim();
    if (!raw || raw === 'data:,' || raw.length < 24) return '/images/events/01.jpg';
    if (/^(https?:\/\/|\/)/i.test(raw)) return raw;
    const m = raw.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
    if (!m) return '/images/events/01.jpg';
    const mime = m[1].toLowerCase();
    const ext = mime.includes('png') ? 'png' : (mime.includes('webp') ? 'webp' : 'jpg');
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length < 32) return '/images/events/01.jpg';
    try {
        const key = `live/thumb-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const uploaded = await uploadBufferToR2(key, buf, mime);
        if (uploaded && uploaded.url) return uploaded.url;
    } catch {}
    return raw.length <= 220000 ? raw : '/images/events/01.jpg';
}

/**
 * Handles all 2 Sngine includes/ajax/live/*.php actions: reaction.php, moderate.php.
 */
async function handleLiveAjax(req, res) {
    const action = String(req.params.action || '').replace(/\.php$/i, '');
    const body = { ...(req.query || {}), ...(req.body || {}) };
    const viewer = req.user || null;
    if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });

    try {
        if (action === 'reaction') {
            const doAct = String(body.do || '');

            if (doAct === 'start') {
                const title = String(body.title || `${viewer.firstName || viewer.username} is Live on Grovia`).trim();
                const channelName = String(body.channel_name || `grovia-live-${Date.now().toString(36)}`);
                const thumbUrl = await resolveLiveThumbnail(body.video_thumbnail);
                const post = await Post.create({
                    authorId: viewer._id,
                    pageId: body.node === 'page' && isOid(body.node_id) ? body.node_id : null,
                    groupId: body.node === 'group' && isOid(body.node_id) ? body.node_id : null,
                    eventId: body.node === 'event' && isOid(body.node_id) ? body.node_id : null,
                    type: 'live',
                    isLiveVideo: true,
                    content: `${title}${body.description ? '\n' + String(body.description).trim() : ''}`,
                    audience: body.privacy === 'friends' ? 'friends' : 'public',
                    isPaid: body.is_paid === 'true' || body.is_paid === true,
                    paidPrice: Number(body.post_price || 0),
                    media: [{ url: thumbUrl, thumbUrl, mimeType: 'image/jpeg' }],
                });
                const stream = await LiveStream.create({
                    postId: post._id,
                    hostId: viewer._id,
                    channelName,
                    title,
                    description: String(body.description || '').trim(),
                    categoryId: String(body.category_id || ''),
                    videoThumbnail: thumbUrl,
                    isLive: true,
                    startedAt: new Date(),
                });
                // Notify followers that the creator went live (exact PHP parity!)
                const followers = await Follow.find({ targetType: 'user', targetId: viewer._id }).select('followerId').limit(200).lean().catch(() => []);
                const hostName = [viewer.firstName, viewer.lastName].filter(Boolean).join(' ') || viewer.username || 'Someone';
                if (followers.length) {
                    const notifDocs = followers
                        .filter((f) => String(f.followerId) !== String(viewer._id))
                        .map((f) => ({
                            recipientId: f.followerId,
                            latestActorId: viewer._id,
                            actorIds: [viewer._id],
                            type: 'live',
                            targetType: 'post',
                            targetId: post._id,
                            message: `${hostName} is live now: ${title}`,
                            actionUrl: `/posts/${post._id}`,
                        }));
                    if (notifDocs.length) {
                        await Notification.insertMany(notifDocs, { ordered: false }).catch(() => {});
                    }
                    if (typeof triggerEvent === 'function') {
                        for (const f of followers.slice(0, 25)) {
                            await triggerEvent(CHANNELS.user(String(f.followerId)), 'live:started', {
                                postId: String(post._id),
                                liveId: String(stream._id),
                                hostName,
                                title,
                                thumbnail: thumbUrl,
                            }).catch(() => {});
                        }
                    }
                }
                return res.json({
                    post_id: String(post._id),
                    live_id: String(stream._id),
                    channel: channelName,
                    thumbnail: thumbUrl,
                    ok: true,
                });
            }

            if (doAct === 'end') {
                const pid = String(body.post_id || body.id || '');
                const isStaff = ['admin', 'super_admin', 'moderator'].includes(viewer.role);
                if (isOid(pid)) {
                    const lsFilter = isStaff
                        ? { $or: [{ _id: pid }, { postId: pid }] }
                        : { $or: [{ _id: pid }, { postId: pid }], hostId: viewer._id };
                    const matchingStreams = await LiveStream.find(lsFilter).select('postId').lean().catch(() => []);
                    await LiveStream.updateMany(lsFilter, { $set: { isLive: false, endedAt: new Date() } });
                    const postIdsToEnd = [pid, ...matchingStreams.map((s) => String(s.postId || '')).filter(isOid)];
                    const postFilter = isStaff ? { _id: { $in: postIdsToEnd } } : { _id: { $in: postIdsToEnd }, authorId: viewer._id };
                    await Post.updateMany(postFilter, { $set: { isLiveVideo: false } }).catch(() => {});
                }
                return res.json({ ok: true });
            }

            if (doAct === 'join') {
                const pid = String(body.post_id || body.id || '');
                let stream = isOid(pid)
                    ? await LiveStream.findOne({ $or: [{ _id: pid }, { postId: pid }] })
                        .populate('hostId', 'firstName lastName username avatarUrl isVerifiedBadge planTier')
                        .lean()
                    : null;
                let postDoc = null;
                if (stream && stream.postId) {
                    postDoc = await Post.findById(stream.postId)
                        .populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier lastActiveAt')
                        .lean();
                } else if (isOid(pid)) {
                    postDoc = await Post.findById(pid)
                        .populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier lastActiveAt')
                        .lean();
                }

                const liveEnded = stream ? !stream.isLive : (postDoc ? !postDoc.isLiveVideo : true);

                if (stream && !liveEnded) {
                    await LiveStream.updateOne(
                        { _id: stream._id },
                        { $addToSet: { viewers: { userId: viewer._id } } }
                    ).catch(() => {});
                }

                const commentTargetId = (postDoc && postDoc._id) || (stream && stream.postId) || (stream && stream._id) || pid;
                const commentDocs = isOid(commentTargetId)
                    ? await Comment.find({ targetType: 'post', targetId: commentTargetId, parentCommentId: null })
                        .populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier')
                        .sort({ createdAt: -1 })
                        .limit(30)
                        .lean()
                    : [];
                const commentsMap = new Map();
                commentsMap.set(
                    String(commentTargetId),
                    commentDocs.map((c) => toSngineComment(c, viewer._id, req.sngineStickers))
                );

                let sngPost = null;
                if (postDoc) {
                    sngPost = toSnginePost(postDoc, {
                        viewerId: String(viewer._id),
                        viewerLang: req.viewerLang || 'en',
                        commentsMap,
                        stickers: req.sngineStickers || null,
                    });
                } else if (stream) {
                    const host = stream.hostId && typeof stream.hostId === 'object' ? stream.hostId : {};
                    const hostName = [host.firstName, host.lastName].filter(Boolean).join(' ') || host.username || 'Host';
                    sngPost = {
                        post_id: String(stream.postId || stream._id),
                        post_type: 'live',
                        post_author_id: String(host._id || stream.hostId || ''),
                        post_author_name: hostName,
                        post_author_url: host.username ? `/${host.username}` : '/',
                        post_author_picture: host.avatarUrl || '/images/avatar/placeholder.jpg',
                        post_author_verified: Boolean(host.isVerifiedBadge || host.planTier === 'pro'),
                        text: stream.title || 'Live on Grovia',
                        text_plain: stream.title || 'Live on Grovia',
                        time: stream.startedAt ? new Date(stream.startedAt).toISOString() : new Date().toISOString(),
                        comments: commentDocs.length,
                        comments_formatted: String(commentDocs.length),
                        post_comments: commentsMap.get(String(commentTargetId)) || [],
                        reactions: { like: 0, love: 0, haha: 0, yay: 0, wow: 0, sad: 0, angry: 0 },
                        reactions_total_count: 0,
                        reactions_total_count_formatted: '0',
                        shares: 0,
                        shares_formatted: '0',
                        can_get_details: true,
                    };
                }

                const videoUrl = (sngPost && sngPost.video && sngPost.video.source) || '';
                const thumbUrl = (stream && stream.videoThumbnail && stream.videoThumbnail !== 'data:,')
                    ? stream.videoThumbnail
                    : ((sngPost && sngPost.video && sngPost.video.thumbnail) || '/images/events/01.jpg');
                if (sngPost) {
                    sngPost.post_type = 'live';
                    sngPost.live = {
                        live_id: String(stream ? stream._id : sngPost.post_id),
                        live_title: (stream && stream.title) || (sngPost && sngPost.text_plain) || 'Live on Grovia',
                        video_thumbnail: thumbUrl,
                        live_ended: liveEnded,
                        live_recorded: Boolean(liveEnded && videoUrl),
                        agora_channel_name: (stream && stream.channelName) || `grovia-live-${sngPost.post_id}`,
                        agora_file: videoUrl,
                        video_url: videoUrl,
                    };
                }

                const lightbox = sngPost
                    ? res.renderNovaHtml('ajax.lightbox-live.tpl', { post: sngPost })
                    : '<div class="lightbox-post p-6 text-center text-sm text-base-content/60">This live broadcast has ended.</div>';

                return res.json({
                    ok: true,
                    lightbox,
                    live_ended: liveEnded,
                    live_provider: 'webrtc',
                    agora_channel_name: (stream && stream.channelName) || `grovia-live-${pid}`,
                    agora_audience_token: '',
                    agora_audience_uid: 0,
                    stream_title: (stream && stream.title) || (sngPost && sngPost.text_plain) || 'Live Broadcast',
                    stream_video_url: videoUrl,
                    stream_thumbnail: thumbUrl,
                    host_name: (sngPost && sngPost.post_author_name) || 'Grovia Creator',
                    host_avatar: (sngPost && sngPost.post_author_picture) || '/images/avatar/placeholder.jpg',
                    viewers_count: Math.max(1, (stream && stream.viewers ? stream.viewers.length : 1)),
                });
            }

            if (doAct === 'leave') {
                const pid = String(body.post_id || body.id || '');
                if (isOid(pid)) {
                    await LiveStream.updateOne(
                        { $or: [{ _id: pid }, { postId: pid }] },
                        { $pull: { viewers: { userId: viewer._id } } }
                    ).catch(() => {});
                }
                return res.json({ ok: true });
            }

            if (doAct === 'stats') {
                const pid = String(body.post_id || body.id || '');
                const stream = isOid(pid)
                    ? await LiveStream.findOne({ $or: [{ _id: pid }, { postId: pid }] }).lean()
                    : null;
                if (!stream) return res.json({ live_count: 0, live_ended: true, comments: '' });
                const commentTargetId = stream.postId || stream._id;
                const lastCommentId = isOid(body.last_comment_id) ? body.last_comment_id : null;
                const cQuery = { targetType: 'post', targetId: commentTargetId };
                if (lastCommentId) cQuery._id = { $gt: lastCommentId };
                const newComments = await Comment.find(cQuery)
                    .populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier')
                    .sort({ createdAt: 1 })
                    .limit(20)
                    .lean();
                const html = newComments.length
                    ? res.renderNovaHtml('ajax.live.comments.tpl', {
                        comments: newComments.map((c) => toSngineComment(c, viewer._id)),
                    })
                    : '';
                return res.json({
                    live_count: Math.max(1, (stream.viewers || []).length),
                    live_ended: !stream.isLive,
                    comments: html,
                });
            }

            if (doAct === 'rtmp_prepare' || doAct === 'rtmp_reset') {
                const streamKey = `grv_${crypto.randomBytes(12).toString('hex')}`;
                return res.json({
                    rtmp_url: 'rtmps://live.mygrovia.com/app',
                    stream_key: streamKey,
                    ok: true,
                });
            }

            if (isOid(body.id) && typeof triggerEvent === 'function') {
                await triggerEvent(CHANNELS.conversation(String(body.id)), 'live:reaction', {
                    userId: String(viewer._id),
                    reaction: body.reaction || 'love',
                }).catch(() => {});
            }
            return res.json({ ok: true });
        }

        // moderate.php
        const op = String(body.do || '');
        const hostType = String(body.host_type || 'user');
        const hostId = String(body.host_id || viewer._id);

        if (op === 'settings') {
            const meta = await UserSocialMeta.findOne({ metaType: 'live_mod_settings', userId: viewer._id }).lean();
            const settings = (meta && meta.data) || { slow_mode: 0, blocked_words: '', links_blocked: false, repeats_blocked: false, rules: '' };
            const modal = res.renderNovaHtml('ajax.live.settings.tpl', {
                host_type: hostType,
                host_id: hostId,
                settings,
            });
            return res.json({ modal });
        }

        if (op === 'save_settings') {
            await UserSocialMeta.findOneAndUpdate(
                { metaType: 'live_mod_settings', userId: viewer._id },
                {
                    $set: {
                        data: {
                            slow_mode: Number(body.slow_mode || 0),
                            blocked_words: String(body.blocked_words || ''),
                            links_blocked: body.links_blocked === 'on' || body.links_blocked === 'true',
                            repeats_blocked: body.repeats_blocked === 'on' || body.repeats_blocked === 'true',
                            rules: String(body.rules || ''),
                        },
                    },
                },
                { upsert: true }
            );
            return res.json({ success: true, message: 'Live moderation settings saved!' });
        }

        const streamId = String(body.live_id || body.post_id || body.id || '');
        if (isOid(streamId)) {
            const targetUid = String(body.user_id || '');
            if (isOid(targetUid)) {
                await LiveStream.updateOne(
                    { $or: [{ _id: streamId }, { postId: streamId }] },
                    {
                        $push: {
                            restrictions: { userId: targetUid, type: op === 'ban' ? 'ban' : 'mute' },
                            moderationLogs: { moderatorId: viewer._id, targetUserId: targetUid, action: op || 'mute' },
                        },
                    }
                );
            }
        }
        return res.json({ ok: true, success: true });
    } catch (err) {
        return res.json({ error: true, message: err.message || 'Live action failed.' });
    }
}

module.exports = { handleLiveAjax };
