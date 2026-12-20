const mongoose = require('mongoose');
const { Schema } = mongoose;

const albumSchema = new Schema({
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 140 },
    audience: {
        type: String,
        enum: ['public', 'friends', 'specific_friends', 'only_me', 'custom'],
        default: 'public',
    },
    customUserIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    media: [{
        assetId: { type: Schema.Types.ObjectId, ref: 'MediaAsset' },
        url: { type: String, required: true },
        thumbUrl: { type: String, default: '' },
        caption: { type: String, default: '' },
        taggedUserIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
        likesCount: { type: Number, default: 0, min: 0 },
        commentsCount: { type: Number, default: 0, min: 0 },
    }],
    likesCount: { type: Number, default: 0, min: 0 },
    commentsCount: { type: Number, default: 0, min: 0 },
    isHiddenByMod: { type: Boolean, default: false },
}, { timestamps: true });

module.exports = mongoose.model('Album', albumSchema);
