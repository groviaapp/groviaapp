const mongoose = require('mongoose');
const { Schema } = mongoose;

const movieSchema = new Schema({
    title: { type: String, required: true, trim: true },
    slug: { type: String, default: '', index: true },
    description: { type: String, default: '' },
    source: { type: String, default: '' },
    sourceType: { type: String, enum: ['youtube', 'vimeo', 'link', 'uploaded'], default: 'youtube' },
    poster: { type: String, default: '' },
    cover: { type: String, default: '' },
    genres: [{ type: String }],
    stars: { type: String, default: '' },
    releaseYear: { type: Number, default: 2026 },
    duration: { type: Number, default: 90 },
    imdbUrl: { type: String, default: '' },
    isPaid: { type: Boolean, default: false },
    price: { type: Number, default: 0 },
    availableFor: { type: Number, default: 30 },
    views: { type: Number, default: 0 },
    purchasedBy: [{
        userId: { type: Schema.Types.ObjectId, ref: 'User' },
        purchasedAt: { type: Date, default: Date.now },
        expiresAt: { type: Date, default: null },
    }],
}, { timestamps: true });

module.exports = mongoose.model('Movie', movieSchema);
