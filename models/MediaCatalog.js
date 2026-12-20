const mongoose = require('mongoose');
const { Schema } = mongoose;

const mediaCatalogSchema = new Schema({
    catalogType: {
        type: String,
        enum: ['sticker', 'colored_pattern', 'story_music', 'story_highlight'],
        required: true,
        index: true,
    },
    title: { type: String, default: '' },
    artist: { type: String, default: '' },
    image: { type: String, default: '' },
    source: { type: String, default: '' },
    patternType: { type: String, enum: ['color', 'image'], default: 'color' },
    backgroundColor1: { type: String, default: '#0f6fec' },
    backgroundColor2: { type: String, default: '#6610f2' },
    textColor: { type: String, default: '#ffffff' },
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    storyItemIds: [{ type: Schema.Types.ObjectId }],
    order: { type: Number, default: 0 },
    active: { type: Boolean, default: true },
}, { timestamps: true });

module.exports = mongoose.model('MediaCatalog', mediaCatalogSchema);
