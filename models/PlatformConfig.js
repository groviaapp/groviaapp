const mongoose = require('mongoose');
const { Schema } = mongoose;

const platformConfigSchema = new Schema({
    key: { type: String, required: true, unique: true, default: 'global' },
    maintenanceMode: { type: Boolean, default: false },
    maintenanceMessage: { type: String, default: 'Hang on! We are under maintenance!' },
    registrationOpen: { type: Boolean, default: true },
    readOnlyMode: { type: Boolean, default: false },
    allowUnfollowAdmin: { type: Boolean, default: false },
    showLandingPage: { type: Boolean, default: false },
    showAppDownloadPage: { type: Boolean, default: false },
    maxUploadMb: { type: Number, default: 25 },
    maxVideoUploadMb: { type: Number, default: 200 },
    chatSettings: {
        allowOtherFileTypes: { type: Boolean, default: false },
        maxChatFileMb: { type: Number, default: 5 },
    },
    allowedMimePrefixes: [{ type: String }],
    bannedKeywords: [{ type: String }],
    feedWeights: {
        affinityWeight: { type: Number, default: 1.5 },
        engagementWeight: { type: Number, default: 1.2 },
        gravityDecay: { type: Number, default: 1.4 },
        sponsoredFrequency: { type: Number, default: 6 },
    },
    categories: {
        event: {
            type: [String],
            default: ['Technology', 'Business', 'Music & Arts', 'Education', 'Spa & Wellness', 'Gaming', 'Comedy', 'Sports', 'Food & Drink'],
        },
        group: {
            type: [String],
            default: ['General', 'Technology', 'Education', 'Design & UI', 'Business & Startups', 'Health & Wellness', 'Entertainment', 'Sports'],
        },
        page: {
            type: [String],
            default: ['Technology', 'Comedy', 'Education', 'Entertainment', 'Hotel', 'Travel', 'Business', 'Design & UI', 'News & Media'],
        },
        blog: {
            type: [String],
            default: ['Technology', 'Lifestyle', 'Community', 'Design & UI', 'Business', 'News'],
        },
    },
    privacyTermsHtml: { type: String, default: '' },
    privacyUpdatedAt: { type: Date, default: Date.now },
    payments: {
        paystackEnabled: { type: Boolean, default: false },
        paystackPublicKey: { type: String, default: '' },
        paystackSecretKey: { type: String, default: '' },
        currency: { type: String, enum: ['NGN', 'USD', 'GHS', 'ZAR', 'KES'], default: 'NGN' },
        ngnPerUsdRate: { type: Number, default: 1600 },
        adDailyRate: { type: Number, default: 100 },
        adCostPerImpression: { type: Number, default: 0.05 },
        adCostPerView: { type: Number, default: 0.10 },
        adCostPerClick: { type: Number, default: 1 },
        adCostPerEngagement: { type: Number, default: 0.5 },
        adAutoApprovePaid: { type: Boolean, default: false },
    },
    activeBroadcast: {
        message: { type: String, default: '' },
        level: { type: String, enum: ['info', 'warning', 'danger', 'success'], default: 'info' },
        active: { type: Boolean, default: false },
        updatedAt: { type: Date, default: null },
    },
    sngineOptions: {
        type: Schema.Types.Mixed,
        default: () => ({
            system_title: 'Grovia',
            movies_enabled: true,
            games_enabled: true,
            dating_enabled: true,
            payment_vat_enabled: false,
            payment_vat_percentage: 0,
            payment_fees_enabled: false,
            payment_fees_percentage: 0,
        }),
    },
}, { timestamps: true });

module.exports = mongoose.model('PlatformConfig', platformConfigSchema);
