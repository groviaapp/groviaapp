const mongoose = require('mongoose');
const { Schema } = mongoose;

const conversationSchema = new Schema({
    type: { type: String, enum: ['direct', 'group'], default: 'direct' },
    title: { type: String, default: '' },
    pageId: { type: Schema.Types.ObjectId, ref: 'Page', default: null, index: true },
    color: { type: String, default: '#0f6fec' },
    participants: [{
        userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        role: { type: String, enum: ['admin', 'member'], default: 'member' },
        lastReadAt: { type: Date, default: Date.now },
        isMuted: { type: Boolean, default: false },
        isArchived: { type: Boolean, default: false },
        isDeletedForUser: { type: Boolean, default: false },
        isUnreadForced: { type: Boolean, default: false },
        isRequestPending: { type: Boolean, default: false },
    }],
    lastMessageText: { type: String, default: '' },
    lastMessageAt: { type: Date, default: Date.now, index: true },
    lastSenderId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    pinnedMessageId: { type: Schema.Types.ObjectId, ref: 'Message', default: null },
}, { timestamps: true });

conversationSchema.index({ 'participants.userId': 1, lastMessageAt: -1 });

module.exports = mongoose.model('Conversation', conversationSchema);
