const mongoose = require('mongoose');
const { Schema } = mongoose;

const messageSchema = new Schema({
    conversationId: { type: Schema.Types.ObjectId, ref: 'Conversation', required: true, index: true },
    senderId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    body: { type: String, default: '', maxlength: 4000 },
    mediaUrl: { type: String, default: '' },
    detectedLang: { type: String, default: '' },
    translations: {
        en: { type: String, default: '' },
        fr: { type: String, default: '' },
    },
    attachments: [{
        assetId: { type: Schema.Types.ObjectId, ref: 'MediaAsset' },
        url: { type: String },
        name: { type: String },
        mimeType: { type: String },
        sizeBytes: { type: Number, default: 0 },
    }],
    gifUrl: { type: String, default: '' },
    sharedPostId: { type: Schema.Types.ObjectId, ref: 'Post', default: null },
    callMetadata: {
        callType: { type: String, enum: ['audio', 'video', ''], default: '' },
        status: { type: String, default: '' },
        durationSec: { type: Number, default: 0 },
    },
    readBy: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    deletedForUserIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
}, { timestamps: true });

messageSchema.index({ conversationId: 1, createdAt: -1 });

module.exports = mongoose.model('Message', messageSchema);
