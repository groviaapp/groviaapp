const mongoose = require('mongoose');
const { Schema } = mongoose;

const spamControlSchema = new Schema({
    recordType: {
        type: String,
        enum: ['rule', 'mark', 'appeal', 'log', 'blacklist'],
        required: true,
        index: true,
    },
    // Rule fields
    ruleKey: { type: String, default: '' },
    title: { type: String, default: '' },
    actionType: { type: String, default: '' },
    threshold: { type: Number, default: 5 },
    windowMinutes: { type: Number, default: 60 },
    enabled: { type: Boolean, default: true },
    // Blacklist fields
    blacklistType: { type: String, enum: ['ip', 'email', 'username', ''], default: '' },
    value: { type: String, default: '', index: true },
    // Mark / Appeal / Log fields
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    adminId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reason: { type: String, default: '' },
    message: { type: String, default: '' },
    status: { type: String, enum: ['active', 'pending', 'approved', 'rejected', 'resolved'], default: 'active', index: true },
    meta: { type: Schema.Types.Mixed, default: {} },
}, { timestamps: true });

module.exports = mongoose.model('SpamControl', spamControlSchema);
