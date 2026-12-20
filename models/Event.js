const mongoose = require('mongoose');
const { Schema } = mongoose;

const eventSchema = new Schema({
    creatorId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    coHostIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    groupId: { type: Schema.Types.ObjectId, ref: 'Group', default: null },
    title: { type: String, required: true, trim: true, maxlength: 180 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    description: { type: String, default: '', maxlength: 3000 },
    startDate: { type: String, default: '' },
    startTime: { type: String, default: '' },
    startAt: { type: Date, default: Date.now, index: true },
    durationText: { type: String, default: '1hr' },
    location: { type: String, default: '' },
    geo: {
        lat: { type: Number, default: null },
        lng: { type: Number, default: null },
        label: { type: String, default: '' },
        city: { type: String, default: '' },
        state: { type: String, default: '' },
        country: { type: String, default: '' },
        postcode: { type: String, default: '' },
        source: { type: String, default: '' },
    },
    isOnline: { type: Boolean, default: false, index: true },
    category: { type: String, default: 'General', index: true },
    venueBadge: { type: String, default: '' },
    eventTypeLabel: { type: String, default: 'Public' },
    entryFeeLabel: { type: String, default: 'Free' },
    ticketPrice: { type: String, default: 'Free' },
    organizerName: { type: String, default: '' },
    coverUrl: { type: String, default: '/images/events/06.jpg' },
    attachments: [{
        assetId: { type: Schema.Types.ObjectId, ref: 'MediaAsset' },
        url: { type: String },
        name: { type: String },
    }],
    invitedEmails: [{ type: String, lowercase: true, trim: true }],
    invitedUserIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    goingCount: { type: Number, default: 1, min: 0 },
    interestedCount: { type: Number, default: 0, min: 0 },
    ratingAvg: { type: Number, default: 4.5, min: 0, max: 5 },
    ratingCount: { type: Number, default: 0, min: 0 },
    stats: {
        visitors: { type: Number, default: 0 },
        registered: { type: Number, default: 0 },
        attendance: { type: Number, default: 0 },
    },
    highlights: [{ type: String }],
    schedule: [{
        timeLabel: { type: String, default: '' },
        title: { type: String, default: '' },
        description: { type: String, default: '' },
        speakerName: { type: String, default: '' },
        speakerRole: { type: String, default: '' },
        speakerAvatar: { type: String, default: '/images/avatar/01.jpg' },
    }],
    faqs: [{
        question: { type: String, default: '' },
        answer: { type: String, default: '' },
    }],
    isFeatured: { type: Boolean, default: false },
    isCancelled: { type: Boolean, default: false },
}, { timestamps: true });

eventSchema.index({ title: 'text', description: 'text', location: 'text' });

module.exports = mongoose.model('Event', eventSchema);
