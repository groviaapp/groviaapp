const mongoose = require('mongoose');
const { Schema } = mongoose;

const payoutRequestSchema = new Schema({
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    source: {
        type: String,
        enum: ['wallet', 'affiliates', 'points', 'market', 'funding', 'monetization'],
        default: 'wallet',
        index: true,
    },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'NGN' },
    method: { type: String, default: 'bank' },
    methodValue: { type: String, default: '' },
    batchCode: { type: String, default: '', index: true },
    status: { type: String, enum: ['pending', 'paid', 'declined'], default: 'pending', index: true },
    processedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    processedAt: { type: Date, default: null },
    note: { type: String, default: '' },
}, { timestamps: true });

module.exports = mongoose.model('PayoutRequest', payoutRequestSchema);
