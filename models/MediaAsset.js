const mongoose = require('mongoose');
const { Schema } = mongoose;

const mediaAssetSchema = new Schema({
    uploaderId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    r2Key: { type: String, required: true, unique: true },
    publicUrl: { type: String, required: true },
    sha256: { type: String, default: '', index: true },
    mimeType: { type: String, required: true },
    sizeBytes: { type: Number, required: true, min: 0 },
    purpose: {
        type: String,
        enum: ['avatar', 'cover', 'post', 'story', 'album', 'video', 'event', 'group', 'page', 'chat', 'blog'],
        default: 'post',
        index: true,
    },
    status: { type: String, enum: ['pending', 'attached', 'deleted'], default: 'pending', index: true },
    refCount: { type: Number, default: 1, min: 0 },
    variants: {
        thumbKey: { type: String, default: '' },
        thumbUrl: { type: String, default: '' },
        optimizedUrl: { type: String, default: '' },
    },
}, { timestamps: true });

mediaAssetSchema.index({ status: 1, createdAt: 1 });

module.exports = mongoose.model('MediaAsset', mediaAssetSchema);
