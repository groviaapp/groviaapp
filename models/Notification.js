const mongoose = require('mongoose');
const { Schema } = mongoose;

const notificationSchema = new Schema({
    recipientId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    actorIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    latestActorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    type: {
        type: String,
        required: true,
        enum: [
            'friend_request', 'friend_accept', 'follow', 'post_like', 'comment', 'reply',
            'mention', 'share', 'birthday', 'celebration', 'group_invite',
            'event_invite', 'event_reminder', 'payout_or_system', 'admin_alert',
        ],
    },
    targetType: { type: String, default: '' },
    targetId: { type: Schema.Types.ObjectId, default: null },
    message: { type: String, required: true },
    actionUrl: { type: String, default: '/' },
    groupKey: { type: String, default: '' },
    isRead: { type: Boolean, default: false },
    readAt: { type: Date, default: null },
}, { timestamps: true });

notificationSchema.index({ recipientId: 1, isRead: 1, createdAt: -1 });
notificationSchema.index({ recipientId: 1, groupKey: 1, isRead: 1, createdAt: -1 });
notificationSchema.index({ readAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60, partialFilterExpression: { isRead: true } });

module.exports = mongoose.model('Notification', notificationSchema);
