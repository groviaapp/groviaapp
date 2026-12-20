const mongoose = require('mongoose');
const { Schema } = mongoose;

const courseListingSchema = new Schema({
    postId: { type: Schema.Types.ObjectId, ref: 'Post', default: null, index: true },
    authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    pageId: { type: Schema.Types.ObjectId, ref: 'Page', default: null },
    title: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    category: { type: String, default: 'Technology', index: true },
    location: { type: String, default: 'Online / Lagos, Nigeria' },
    fees: { type: Number, default: 0, min: 0 },
    currency: { type: String, default: 'NGN' },
    startDate: { type: Date, default: null },
    endDate: { type: Date, default: null },
    coverImage: { type: String, default: '' },
    available: { type: Boolean, default: true, index: true },
    applications: [{
        userId: { type: Schema.Types.ObjectId, ref: 'User' },
        name: { type: String, default: '' },
        email: { type: String, default: '' },
        phone: { type: String, default: '' },
        location: { type: String, default: '' },
        note: { type: String, default: '' },
        appliedAt: { type: Date, default: Date.now },
    }],
}, { timestamps: true });

courseListingSchema.index({ title: 'text', description: 'text', category: 'text' });

module.exports = mongoose.model('CourseListing', courseListingSchema);
