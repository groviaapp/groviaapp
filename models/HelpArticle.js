const mongoose = require('mongoose');
const { Schema } = mongoose;

const helpArticleSchema = new Schema({
    authorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    section: {
        type: String,
        enum: ['get_started', 'account_setup', 'other_topics'],
        default: 'get_started',
        index: true,
    },
    summary: { type: String, default: '' },
    bodyHtml: { type: String, required: true },
    helpfulYes: { type: Number, default: 0 },
    helpfulNo: { type: Number, default: 0 },
    isPublished: { type: Boolean, default: true },
}, { timestamps: true });

helpArticleSchema.index({ title: 'text', summary: 'text', bodyHtml: 'text' });

module.exports = mongoose.model('HelpArticle', helpArticleSchema);
