const mongoose = require('mongoose');
const { Schema } = mongoose;

const sessionActivitySchema = new Schema({
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    sessionId: { type: String, required: true, unique: true, index: true },
    deviceLabel: { type: String, default: 'Web Browser' },
    browser: { type: String, default: 'Unknown' },
    os: { type: String, default: 'Unknown' },
    ipHash: { type: String, default: '' },
    locationLabel: { type: String, default: 'Unknown Location' },
    lastActiveAt: { type: Date, default: Date.now },
    revokedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
}, { timestamps: true });

module.exports = mongoose.model('SessionActivity', sessionActivitySchema);
