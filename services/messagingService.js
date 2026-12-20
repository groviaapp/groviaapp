const { Conversation, Message, Connection, User, Story } = require('../models');
const { CHANNELS, triggerEvent } = require('../config/pusher');
const { sanitizePlain } = require('../utils/text');
const { filterActiveStoryItems } = require('./storyService');
const { translateBiDirectional } = require('./translationService');

const ONLINE_WINDOW_MS = 5 * 60 * 1000;

async function getUnviewedStoryAuthorsSet(viewerId, userIds) {
    if (!viewerId || !Array.isArray(userIds) || !userIds.length) return new Set();
    const now = new Date();
    const nowMs = now.getTime();
    const stories = await Story.find({
        authorId: { $in: userIds },
        expiresAt: { $gt: now },
    })
        .select('authorId items updatedAt createdAt')
        .lean();

    const vid = String(viewerId);
    const result = new Set();
    for (const st of stories) {
        const items = filterActiveStoryItems(st, nowMs);
        if (!items.length) continue;
        const hasUnseen = items.some(
            (it) => !Array.isArray(it.seenByUserIds) || !it.seenByUserIds.some((s) => String(s) === vid)
        );
        if (hasUnseen) result.add(String(st.authorId));
    }
    return result;
}

async function getUserConversations(userId) {
    const convs = await Conversation.find({
        participants: {
            $elemMatch: { userId, isDeletedForUser: false },
        },
    })
        .sort({ lastMessageAt: -1 })
        .limit(40)
        .populate('participants.userId', 'firstName lastName username avatarUrl headline lastActiveAt isVerifiedBadge planTier')
        .lean();

    const otherIds = [];
    for (const c of convs) {
        for (const p of c.participants) {
            if (p.userId && String(p.userId._id) !== String(userId)) {
                otherIds.push(p.userId._id);
            }
        }
    }
    const unviewedStoryAuthors = await getUnviewedStoryAuthorsSet(userId, otherIds);
    const nowMs = Date.now();

    return convs.map((conv) => {
        const selfPart = conv.participants.find((p) => String(p.userId?._id || p.userId) === String(userId));
        const othersRaw = conv.participants.filter((p) => String(p.userId?._id || p.userId) !== String(userId));
        const others = othersRaw
            .map((o) => {
                if (!o.userId) return null;
                const uid = String(o.userId._id);
                const isOnline = Boolean(o.userId.lastActiveAt && (nowMs - new Date(o.userId.lastActiveAt).getTime()) < ONLINE_WINDOW_MS);
                return {
                    ...o.userId,
                    role: o.role || 'member',
                    fullName: [o.userId.firstName, o.userId.lastName].filter(Boolean).join(' ').trim() || o.userId.username,
                    isVerified: Boolean(o.userId.isVerifiedBadge || o.userId.planTier === 'pro'),
                    isOnline,
                    hasUnviewedStory: unviewedStoryAuthors.has(uid),
                };
            })
            .filter(Boolean);

        const displayTitle = conv.type === 'group' && conv.title
            ? conv.title
            : others.map((o) => o.fullName).join(', ') || 'Conversation';

        const lastReadMs = selfPart?.lastReadAt ? new Date(selfPart.lastReadAt).getTime() : 0;
        const lastMsgMs = conv.lastMessageAt ? new Date(conv.lastMessageAt).getTime() : 0;
        const isUnread = Boolean(
            selfPart?.isUnreadForced
            || (conv.lastSenderId && String(conv.lastSenderId) !== String(userId) && lastReadMs < lastMsgMs)
        );
        return {
            ...conv,
            displayTitle,
            others,
            selfState: selfPart || {},
            isArchived: Boolean(selfPart?.isArchived),
            isMuted: Boolean(selfPart?.isMuted),
            isUnread,
        };
    });
}

async function getOrCreateDirectConversation(senderId, recipientId) {
    if (String(senderId) === String(recipientId)) {
        throw new Error('Cannot start a direct conversation with yourself.');
    }
    const blocked = await Connection.findOne({
        $or: [
            { requesterId: senderId, recipientId, status: 'blocked' },
            { requesterId: recipientId, recipientId: senderId, status: 'blocked' },
        ],
    }).lean();
    if (blocked) throw new Error('Messaging unavailable due to block settings.');

    let conv = await Conversation.findOne({
        type: 'direct',
        'participants.userId': { $all: [senderId, recipientId] },
        $expr: { $eq: [{ $size: '$participants' }, 2] },
    });

    if (!conv) {
        const [recipient, conn] = await Promise.all([
            User.findById(recipientId).select('communicationPrefs').lean(),
            Connection.findOne({
                $or: [
                    { requesterId: senderId, recipientId, status: 'accepted' },
                    { requesterId: recipientId, recipientId: senderId, status: 'accepted' },
                ],
            }).lean(),
        ]);
        const isRequest = !conn && recipient?.communicationPrefs?.messageRequestNotifications !== false;
        conv = await Conversation.create({
            type: 'direct',
            participants: [
                { userId: senderId, role: 'member', isRequestPending: false },
                { userId: recipientId, role: 'member', isRequestPending: isRequest },
            ],
        });
    } else {
        await Conversation.updateOne(
            { _id: conv._id, 'participants.userId': senderId },
            { $set: { 'participants.$.isDeletedForUser': false } }
        );
    }

    return conv;
}

async function sendMessage({ conversationId, senderId, body = '', attachments = [], gifUrl = '', sharedPostId = null }) {
    const conv = await Conversation.findOne({
        _id: conversationId,
        'participants.userId': senderId,
    });
    if (!conv) throw new Error('Conversation not found or access denied.');

    const cleanBody = sanitizePlain(body, 4000);
    if (!cleanBody && !attachments.length && !gifUrl && !sharedPostId) {
        throw new Error('Message cannot be empty.');
    }

    const transMeta = cleanBody
        ? await translateBiDirectional(cleanBody).catch(() => ({ detectedLang: '', translations: { en: cleanBody, fr: cleanBody } }))
        : { detectedLang: '', translations: { en: '', fr: '' } };

    const msg = await Message.create({
        conversationId,
        senderId,
        body: cleanBody,
        detectedLang: transMeta.detectedLang,
        translations: transMeta.translations,
        attachments,
        gifUrl,
        sharedPostId,
        readBy: [senderId],
    });

    const summary = cleanBody || (gifUrl ? 'Sent a GIF' : attachments.length ? 'Sent an attachment' : 'Shared a post');
    conv.lastMessageText = summary.slice(0, 120);
    conv.lastMessageAt = msg.createdAt;
    conv.lastSenderId = senderId;
    for (const p of conv.participants) {
        if (String(p.userId) === String(senderId)) {
            p.lastReadAt = msg.createdAt;
            p.isUnreadForced = false;
        }
        p.isDeletedForUser = false;
    }
    await conv.save();

    const populated = await Message.findById(msg._id)
        .populate('senderId', 'firstName lastName username avatarUrl isVerifiedBadge planTier')
        .populate({
            path: 'sharedPostId',
            select: 'title content type media poll externalVideoUrl locationCheckIn authorId createdAt',
            populate: { path: 'authorId', select: 'firstName lastName username avatarUrl isVerifiedBadge planTier' },
        })
        .lean();

    await triggerEvent(CHANNELS.conversationPrivate(String(conversationId)), 'message:new', {
        conversationId: String(conversationId),
        message: populated,
    });

    for (const p of conv.participants) {
        if (String(p.userId) !== String(senderId) && !p.isMuted) {
            await triggerEvent(CHANNELS.userPrivate(String(p.userId)), 'chat:conversation-updated', {
                conversationId: String(conversationId),
                lastMessageText: conv.lastMessageText,
                lastMessageAt: conv.lastMessageAt,
                sender: populated.senderId,
            });
        }
    }

    return populated;
}

async function markConversationRead(conversationId, userId) {
    const now = new Date();
    await Promise.all([
        Conversation.updateOne(
            { _id: conversationId, 'participants.userId': userId },
            { $set: { 'participants.$.lastReadAt': now, 'participants.$.isUnreadForced': false, 'participants.$.isRequestPending': false } }
        ),
        Message.updateMany(
            { conversationId, readBy: { $ne: userId } },
            { $addToSet: { readBy: userId } }
        ),
    ]);
    await triggerEvent(CHANNELS.conversationPrivate(String(conversationId)), 'message:read', {
        conversationId: String(conversationId),
        userId: String(userId),
        readAt: now,
    });
}

module.exports = {
    ONLINE_WINDOW_MS,
    getUnviewedStoryAuthorsSet,
    getUserConversations,
    getOrCreateDirectConversation,
    sendMessage,
    markConversationRead,
};
