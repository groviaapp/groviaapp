const mongoose = require('mongoose');
const { Schema } = mongoose;

const monetizationPlanSchema = new Schema({
    nodeId: { type: Schema.Types.ObjectId, required: true, index: true },
    nodeType: { type: String, enum: ['user', 'page', 'group'], default: 'user', index: true },
    creatorId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true, trim: true },
    price: { type: Number, default: 0, min: 0 },
    discountedPrice: { type: Number, default: 0, min: 0 },
    currency: { type: String, default: 'NGN' },
    periodNum: { type: Number, default: 1 },
    period: { type: String, enum: ['day', 'week', 'month', 'year', 'life'], default: 'month' },
    customDescription: { type: String, default: '' },
    coupons: [{
        code: { type: String, uppercase: true, trim: true },
        discountPercent: { type: Number, default: 10 },
        maxUses: { type: Number, default: 100 },
        usedBy: [{ type: Schema.Types.ObjectId, ref: 'User' }],
        expiresAt: { type: Date, default: null },
    }],
    subscribers: [{
        userId: { type: Schema.Types.ObjectId, ref: 'User' },
        subscribedAt: { type: Date, default: Date.now },
        expiresAt: { type: Date, default: null },
        status: { type: String, enum: ['active', 'expired', 'cancelled'], default: 'active' },
    }],
    sneakPeakUserIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    active: { type: Boolean, default: true },
}, { timestamps: true });

module.exports = mongoose.model('MonetizationPlan', monetizationPlanSchema);
