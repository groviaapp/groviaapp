const mongoose = require('mongoose');
const { Schema } = mongoose;

const reportSchema = new Schema({
    reporterId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    targetType: {
        type: String,
        required: true,
        enum: ['post', 'comment', 'album', 'photo', 'video', 'group', 'page', 'event', 'conversation', 'user'],
        index: true,
    },
    targetId: { type: Schema.Types.ObjectId, required: true, index: true },
    targetOwnerId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    targetSummary: { type: String, default: '', maxlength: 240 },
    reason: { type: String, required: true, trim: true, maxlength: 200 },
    details: { type: String, default: '', maxlength: 1000 },
    severityScore: { type: Number, default: 1, index: true },
    autoFlagged: { type: Boolean, default: false },
    status: {
        type: String,
        enum: ['open', 'under_review', 'resolved', 'dismissed'],
        default: 'open',
        index: true,
    },
    resolutionAction: { type: String, default: '' },
    resolvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    resolvedAt: { type: Date, default: null },
}, { timestamps: true });

reportSchema.index({ status: 1, severityScore: -1, createdAt: -1 });

module.exports = mongoose.model('Report', reportSchema);
