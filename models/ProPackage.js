const mongoose = require('mongoose');
const { Schema } = mongoose;

const proPackageSchema = new Schema({
    name: { type: String, required: true, trim: true },
    slug: { type: String, default: '', index: true },
    price: { type: Number, default: 0, min: 0 },
    currency: { type: String, default: 'NGN' },
    periodNum: { type: Number, default: 1 },
    period: { type: String, enum: ['day', 'week', 'month', 'year', 'life'], default: 'month' },
    color: { type: String, default: '#0f6fec' },
    icon: { type: String, default: '' },
    verificationBadgeEnabled: { type: Boolean, default: true },
    boostPostsEnabled: { type: Boolean, default: true },
    boostPostsLimit: { type: Number, default: 5 },
    boostPagesEnabled: { type: Boolean, default: true },
    boostPagesLimit: { type: Number, default: 2 },
    boostGroupsEnabled: { type: Boolean, default: false },
    boostGroupsLimit: { type: Number, default: 0 },
    boostEventsEnabled: { type: Boolean, default: false },
    boostEventsLimit: { type: Number, default: 0 },
    pointsBonus: { type: Number, default: 0 },
    customDescription: { type: String, default: '' },
    permissionGroupId: { type: Schema.Types.ObjectId, ref: 'Role', default: null },
    order: { type: Number, default: 0 },
    active: { type: Boolean, default: true },
}, { timestamps: true });

module.exports = mongoose.model('ProPackage', proPackageSchema);
