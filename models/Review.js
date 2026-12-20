const mongoose = require('mongoose');
const { Schema } = mongoose;

const reviewSchema = new Schema({
    nodeId: { type: Schema.Types.ObjectId, required: true, index: true },
    nodeType: { type: String, enum: ['page', 'group', 'event', 'product', 'post'], required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    rate: { type: Number, required: true, min: 1, max: 5 },
    review: { type: String, default: '' },
    photos: [{ type: String }],
    reply: { type: String, default: '' },
    repliedAt: { type: Date, default: null },
}, { timestamps: true });

reviewSchema.index({ nodeId: 1, nodeType: 1, createdAt: -1 });

module.exports = mongoose.model('Review', reviewSchema);
