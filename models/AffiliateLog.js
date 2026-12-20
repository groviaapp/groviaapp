const mongoose = require('mongoose');
const { Schema } = mongoose;

const affiliateLogSchema = new Schema({
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    kind: { type: String, enum: ['affiliate_referral', 'points_earn', 'points_redeem'], default: 'points_earn', index: true },
    referredUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    nodeType: { type: String, default: '' },
    nodeId: { type: Schema.Types.ObjectId, default: null },
    points: { type: Number, default: 0 },
    amount: { type: Number, default: 0 },
    note: { type: String, default: '' },
}, { timestamps: true });

module.exports = mongoose.model('AffiliateLog', affiliateLogSchema);
