const mongoose = require('mongoose');
const { Schema } = mongoose;

const walletTransactionSchema = new Schema({
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    counterpartyId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    nodeType: {
        type: String,
        enum: [
            'wallet', 'recharge', 'transfer', 'transfer_in', 'transfer_out', 'withdraw',
            'package', 'packages', 'pro', 'ad', 'ads', 'market', 'marketplace', 'order',
            'funding', 'donate', 'monetization', 'subscribe', 'tip', 'tips', 'gift', 'gifts',
            'paid_post', 'post', 'paid_chat', 'movie', 'movies', 'course',
            'dating', 'commission', 'points', 'affiliate', 'affiliates',
            'bank_transfer', 'ai_credit', 'refund', 'admin',
        ],
        default: 'recharge',
        index: true,
    },
    nodeId: { type: Schema.Types.ObjectId, default: null },
    type: { type: String, enum: ['in', 'out'], default: 'in' },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'NGN' },
    gateway: { type: String, default: 'paystack' },
    reference: { type: String, default: '', index: true },
    status: { type: String, enum: ['pending', 'completed', 'approved', 'declined', 'failed'], default: 'completed', index: true },
    bankReceiptUrl: { type: String, default: '' },
    note: { type: String, default: '' },
    meta: { type: Schema.Types.Mixed, default: {} },
}, { timestamps: true });

walletTransactionSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.model('WalletTransaction', walletTransactionSchema);
