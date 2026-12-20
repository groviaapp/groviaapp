const mongoose = require('mongoose');
const { Schema } = mongoose;

const adCampaignSchema = new Schema({
    advertiserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    sourcePostId: { type: Schema.Types.ObjectId, ref: 'Post', default: null, index: true },
    sponsorName: { type: String, required: true, trim: true, maxlength: 100 },
    sponsorLogoUrl: { type: String, default: '' },
    title: { type: String, default: '', trim: true, maxlength: 140 },
    content: { type: String, default: '', trim: true, maxlength: 1000 },
    footerNote: { type: String, default: '', trim: true, maxlength: 120 },
    imageUrl: { type: String, default: '' },
    mediaAssetId: { type: Schema.Types.ObjectId, ref: 'MediaAsset', default: null },
    ctaLabel: { type: String, default: 'Learn more', trim: true, maxlength: 40 },
    ctaUrl: { type: String, default: '/', trim: true, maxlength: 400 },
    biddingType: { type: String, enum: ['click', 'view'], default: 'click' },
    adsType: { type: String, default: 'url', trim: true },
    placement: { type: String, default: 'newsfeed', trim: true },
    targetScope: { type: String, enum: ['all', 'targeted'], default: 'all' },
    targetLocations: [{ type: String, trim: true }],
    targetGeo: {
        lat: { type: Number, default: null },
        lng: { type: Number, default: null },
        label: { type: String, default: '' },
        city: { type: String, default: '' },
        state: { type: String, default: '' },
        country: { type: String, default: '' },
    },
    targetCategories: [{ type: String, trim: true }],
    placements: {
        type: [String],
        enum: ['feed', 'right_rail', 'video_feed', 'discovery'],
        default: ['feed', 'right_rail', 'video_feed', 'discovery'],
    },
    durationDays: { type: Number, default: 7, min: 1, max: 90 },
    budgetAmount: { type: Number, required: true, min: 0 },
    spentAmount: { type: Number, default: 0, min: 0 },
    currency: { type: String, default: 'NGN', uppercase: true, maxlength: 10 },
    billingRates: {
        costPerImpression: { type: Number, default: 0.05 },
        costPerView: { type: Number, default: 0.10 },
        costPerClick: { type: Number, default: 1 },
        costPerEngagement: { type: Number, default: 0.5 },
    },
    paymentGateway: { type: String, enum: ['paystack', 'admin_free', ''], default: 'paystack' },
    paymentStatus: {
        type: String,
        enum: ['unpaid', 'pending', 'paid', 'failed', 'refunded'],
        default: 'unpaid',
        index: true,
    },
    paymentReference: { type: String, default: '', index: true },
    paidAt: { type: Date, default: null },
    status: {
        type: String,
        enum: ['pending_payment', 'pending_review', 'approved', 'rejected', 'paused', 'completed'],
        default: 'pending_payment',
        index: true,
    },
    rejectionReason: { type: String, default: '', maxlength: 300 },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    startsAt: { type: Date, default: null },
    endsAt: { type: Date, default: null },
    impressions: { type: Number, default: 0, min: 0 },
    views: { type: Number, default: 0, min: 0 },
    clicks: { type: Number, default: 0, min: 0 },
    engagements: { type: Number, default: 0, min: 0 },
    linkedPostId: { type: Schema.Types.ObjectId, ref: 'Post', default: null, index: true },
}, { timestamps: true });

adCampaignSchema.index({ advertiserId: 1, createdAt: -1 });
adCampaignSchema.index({ status: 1, endsAt: 1 });
adCampaignSchema.index({ placements: 1, status: 1 });

module.exports = mongoose.model('AdCampaign', adCampaignSchema);
