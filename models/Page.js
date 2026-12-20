const mongoose = require('mongoose');
const { Schema } = mongoose;

const pageSchema = new Schema({
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    roles: [{
        userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        role: { type: String, enum: ['owner', 'editor', 'analyst'], default: 'editor' },
    }],
    pageName: { type: String, required: true, trim: true, maxlength: 140 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    displayName: { type: String, required: true, trim: true, maxlength: 140 },
    email: { type: String, default: 'contact@mygrovia.com', lowercase: true, trim: true },
    category: { type: String, default: 'General', trim: true, index: true },
    country: { type: String, default: '' },
    locale: { type: String, default: 'English' },
    location: { type: String, default: 'Lagos, Nigeria' },
    websiteUrl: { type: String, default: '' },
    phone: { type: String, default: '' },
    about: { type: String, default: '', maxlength: 2000 },
    socialLinks: { type: Schema.Types.Mixed, default: () => ({}) },
    avatarUrl: { type: String, default: '/nova/images/blank/blank_page.png' },
    coverUrl: { type: String, default: '/images/bg/02.jpg' },
    isVerified: { type: Boolean, default: false },
    isSuspended: { type: Boolean, default: false },
    followersCount: { type: Number, default: 0, min: 0 },
}, { timestamps: true });

pageSchema.index({ pageName: 'text', displayName: 'text', category: 'text', about: 'text' }, { language_override: 'mongoTextLang' });

module.exports = mongoose.model('Page', pageSchema);
