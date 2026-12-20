const mongoose = require('mongoose');
const { Schema } = mongoose;

const commentSchema = new Schema({
    targetType: { type: String, enum: ['post', 'album', 'blog'], default: 'post' },
    targetId: { type: Schema.Types.ObjectId, required: true, index: true },
    authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    parentCommentId: { type: Schema.Types.ObjectId, ref: 'Comment', default: null },
    content: { type: String, required: true, trim: true, maxlength: 2000 },
    detectedLang: { type: String, default: '' },
    translations: {
        en: { type: String, default: '' },
        fr: { type: String, default: '' },
    },
    likesCount: { type: Number, default: 0, min: 0 },
    repliesCount: { type: Number, default: 0, min: 0 },
    isHiddenByMod: { type: Boolean, default: false },
}, { timestamps: true });

commentSchema.index({ targetType: 1, targetId: 1, parentCommentId: 1, createdAt: 1 });

module.exports = mongoose.model('Comment', commentSchema);
