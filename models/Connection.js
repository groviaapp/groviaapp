const mongoose = require('mongoose');
const { Schema } = mongoose;

const connectionSchema = new Schema({
    requesterId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    recipientId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    status: {
        type: String,
        enum: ['pending', 'accepted', 'declined', 'blocked'],
        default: 'pending',
        index: true,
    },
    blockedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true });

connectionSchema.index({ requesterId: 1, recipientId: 1 }, { unique: true });
connectionSchema.index({ recipientId: 1, status: 1 });
connectionSchema.index({ requesterId: 1, status: 1 });

module.exports = mongoose.model('Connection', connectionSchema);
