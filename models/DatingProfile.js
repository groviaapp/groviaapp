const mongoose = require('mongoose');
const { Schema } = mongoose;

const datingProfileSchema = new Schema({
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
    bio: { type: String, default: '' },
    gender: { type: String, default: '' },
    lookingFor: { type: String, default: 'all' },
    showGenders: [{ type: String }],
    minAge: { type: Number, default: 18 },
    maxAge: { type: Number, default: 50 },
    maxDistanceKm: { type: Number, default: 100 },
    city: { type: String, default: 'Lagos' },
    country: { type: String, default: 'Nigeria' },
    countryId: { type: String, default: '' },
    lat: { type: Number, default: null },
    lng: { type: Number, default: null },
    hideFromFriends: { type: Boolean, default: true },
    hideAge: { type: Boolean, default: false },
    hideDistance: { type: Boolean, default: false },
    incognito: { type: Boolean, default: false },
    status: { type: String, enum: ['active', 'paused', 'suspended'], default: 'active' },
    interests: [{ type: String }],
    photos: [{
        url: { type: String, required: true },
        order: { type: Number, default: 0 },
    }],
    swipes: [{
        targetUserId: { type: Schema.Types.ObjectId, ref: 'User' },
        action: { type: String, enum: ['like', 'pass', 'superlike'], default: 'like' },
        createdAt: { type: Date, default: Date.now },
    }],
    matches: [{
        userId: { type: Schema.Types.ObjectId, ref: 'User' },
        matchedAt: { type: Date, default: Date.now },
        conversationId: { type: Schema.Types.ObjectId, ref: 'Conversation', default: null },
    }],
    boostExpiresAt: { type: Date, default: null },
    superLikesCount: { type: Number, default: 1 },
    purchases: [{
        itemType: { type: String },
        amount: { type: Number, default: 0 },
        purchasedAt: { type: Date, default: Date.now },
    }],
    active: { type: Boolean, default: true },
}, { timestamps: true });

module.exports = mongoose.model('DatingProfile', datingProfileSchema);
