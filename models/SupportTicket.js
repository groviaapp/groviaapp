const mongoose = require('mongoose');
const { Schema } = mongoose;

const supportTicketSchema = new Schema({
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    agentId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    subject: { type: String, required: true, trim: true },
    content: { type: String, required: true },
    status: { type: String, enum: ['opened', 'in_progress', 'pending', 'solved', 'closed'], default: 'opened', index: true },
    replies: [{
        userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        text: { type: String, required: true },
        createdAt: { type: Date, default: Date.now },
    }],
}, { timestamps: true });

module.exports = mongoose.model('SupportTicket', supportTicketSchema);
