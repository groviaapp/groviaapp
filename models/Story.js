const mongoose = require('mongoose');
const { Schema } = mongoose;

const storySchema = new Schema({
    authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    items: [{
        mediaId: { type: Schema.Types.ObjectId, ref: 'MediaAsset' },
        type: { type: String, enum: ['photo', 'video', 'text'], default: 'photo' },
        url: { type: String, default: '' },
        previewUrl: { type: String, default: '' },
        durationSec: { type: Number, default: 5 },
        background: { type: String, default: 'aurora' },
        filter: { type: String, default: '' },
        drawing: { type: String, default: '' },
        layers: { type: [Schema.Types.Mixed], default: [] },
        link: { type: String, default: '' },
        linkText: { type: String, default: '' },
        seenByUserIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
        views: [{
            userId: { type: Schema.Types.ObjectId, ref: 'User' },
            viewedAt: { type: Date, default: Date.now },
        }],
        reactions: [{
            userId: { type: Schema.Types.ObjectId, ref: 'User' },
            reaction: { type: String, default: 'like' },
            createdAt: { type: Date, default: Date.now },
        }],
        caption: { type: String, default: '' },
        musicId: { type: Schema.Types.ObjectId, ref: 'MediaCatalog', default: null },
        audience: { type: String, enum: ['public', 'friends', 'close_friends', 'custom'], default: 'public' },
        audienceUserIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
        poll: {
            question: { type: String, default: '' },
            options: [{ text: String, votes: [{ type: Schema.Types.ObjectId, ref: 'User' }] }],
        },
        isArchived: { type: Boolean, default: false },
        createdAt: { type: Date, default: Date.now },
        expiresAt: {
            type: Date,
            default: () => new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
    }],
    expiresAt: {
        type: Date,
        default: () => new Date(Date.now() + 24 * 60 * 60 * 1000),
        index: { expires: 0 },
    },
}, { timestamps: true });

module.exports = mongoose.model('Story', storySchema);
