const mongoose = require('mongoose');
const { Schema } = mongoose;

const blogPostSchema = new Schema({
    authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: true, trim: true, maxlength: 220 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    category: { type: String, default: 'Lifestyle', index: true },
    tags: [{ type: String, lowercase: true, trim: true, index: true }],
    coverUrl: { type: String, default: '/images/post/16by9/big/03.jpg' },
    excerpt: { type: String, default: '', maxlength: 500 },
    bodyHtml: { type: String, required: true },
    readMinutes: { type: Number, default: 5 },
    viewsCount: { type: Number, default: 0, min: 0 },
    isPaid: { type: Boolean, default: false },
    price: { type: Number, default: 0 },
    paidText: { type: String, default: '' },
    forSubscriptions: { type: Boolean, default: false },
    isPublished: { type: Boolean, default: true, index: true },
    isFeaturedNews: { type: Boolean, default: true },
    publishedAt: { type: Date, default: Date.now },
}, { timestamps: true });

blogPostSchema.index({ title: 'text', excerpt: 'text', tags: 'text' });

module.exports = mongoose.model('BlogPost', blogPostSchema);
