const { Notification, User } = require('../models');
const { CHANNELS, triggerEvent } = require('../config/pusher');

const PREF_BY_TYPE = {
    post_like: 'likesAndComments',
    comment: 'likesAndComments',
    reply: 'replyToComments',
    birthday: 'birthdays',
    celebration: 'birthdays',
    event_invite: 'events',
    event_reminder: 'events',
};

async function createNotification({
    recipientId,
    actorId = null,
    type,
    targetType = '',
    targetId = null,
    message,
    actionUrl = '/',
    groupKey = '',
}) {
    if (!recipientId) return null;
    if (actorId && String(recipientId) === String(actorId)) return null;

    const recipient = await User.findById(recipientId).select('notificationPrefs status').lean();
    if (!recipient || recipient.status !== 'active') return null;

    const prefs = recipient.notificationPrefs || {};
    if (Array.isArray(prefs.mutedTypes) && prefs.mutedTypes.includes(type)) return null;
    if (actorId && Array.isArray(prefs.mutedUserIds) && prefs.mutedUserIds.some((id) => String(id) === String(actorId))) {
        return null;
    }
    const prefField = PREF_BY_TYPE[type];
    if (prefField && prefs[prefField] === false) return null;

    let doc = null;
    let isCoalesced = false;

    // Coalesce burst notifications within a 15-minute sliding window
    if (groupKey) {
        const windowStart = new Date(Date.now() - 15 * 60 * 1000);
        doc = await Notification.findOne({
            recipientId,
            groupKey,
            isRead: false,
            createdAt: { $gte: windowStart },
        });
        if (doc) {
            if (actorId && !doc.actorIds.some((id) => String(id) === String(actorId))) {
                doc.actorIds.push(actorId);
            }
            if (actorId) doc.latestActorId = actorId;
            doc.message = message;
            doc.actionUrl = actionUrl;
            await doc.save();
            isCoalesced = true;
        }
    }

    if (!doc) {
        doc = await Notification.create({
            recipientId,
            actorIds: actorId ? [actorId] : [],
            latestActorId: actorId,
            type,
            targetType,
            targetId,
            message,
            actionUrl,
            groupKey,
            isRead: false,
        });
    }

    if (prefs.pushNotifications !== false) {
        const actor = actorId
            ? await User.findById(actorId).select('firstName lastName username avatarUrl').lean()
            : null;
        const unreadCount = await Notification.countDocuments({ recipientId, isRead: false });

        await triggerEvent(
            CHANNELS.userPrivate(String(recipientId)),
            isCoalesced ? 'notification:coalesced' : 'notification:new',
            {
                id: String(doc._id),
                type: doc.type,
                message: doc.message,
                actionUrl: doc.actionUrl,
                unreadCount,
                actorCount: doc.actorIds.length,
                actor,
                createdAt: doc.createdAt,
            }
        );
    }

    return doc;
}

async function getUnreadSummary(userId, limit = 6) {
    const [items, unreadCount] = await Promise.all([
        Notification.find({ recipientId: userId })
            .sort({ createdAt: -1 })
            .limit(limit)
            .populate('latestActorId', 'firstName lastName username avatarUrl')
            .lean(),
        Notification.countDocuments({ recipientId: userId, isRead: false }),
    ]);
    return { items, unreadCount };
}

async function markAllRead(userId) {
    const now = new Date();
    await Notification.updateMany(
        { recipientId: userId, isRead: false },
        { $set: { isRead: true, readAt: now } }
    );
    await triggerEvent(CHANNELS.userPrivate(String(userId)), 'notification:read', { all: true, unreadCount: 0 });
}

module.exports = {
    createNotification,
    getUnreadSummary,
    markAllRead,
};
