const mongoose = require('mongoose');
const { Schema } = mongoose;

const liveStreamSchema = new Schema({
    postId: { type: Schema.Types.ObjectId, ref: 'Post', default: null, index: true },
    hostId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    nodeType: { type: String, enum: ['user', 'page', 'group', 'event'], default: 'user' },
    nodeId: { type: Schema.Types.ObjectId, default: null },
    channelName: { type: String, required: true, index: true },
    title: { type: String, default: '' },
    category: { type: String, default: 'General' },
    isLive: { type: Boolean, default: true, index: true },
    videoThumbnail: { type: String, default: '' },
    recordingUrl: { type: String, default: '' },
    streamKey: { type: String, default: '' },
    rtmpUrl: { type: String, default: '' },
    viewers: [{
        userId: { type: Schema.Types.ObjectId, ref: 'User' },
        joinedAt: { type: Date, default: Date.now },
    }],
    moderators: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    restrictions: [{
        userId: { type: Schema.Types.ObjectId, ref: 'User' },
        type: { type: String, enum: ['mute', 'ban'], default: 'mute' },
        expiresAt: { type: Date, default: null },
    }],
    moderationSettings: {
        slowModeSec: { type: Number, default: 0 },
        subscribersOnly: { type: Boolean, default: false },
        blockedWords: [{ type: String }],
    },
    moderationLogs: [{
        moderatorId: { type: Schema.Types.ObjectId, ref: 'User' },
        targetUserId: { type: Schema.Types.ObjectId, ref: 'User' },
        action: { type: String },
        createdAt: { type: Date, default: Date.now },
    }],
    endedAt: { type: Date, default: null },
}, { timestamps: true });

module.exports = mongoose.model('LiveStream', liveStreamSchema);
