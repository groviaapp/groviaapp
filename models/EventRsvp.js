const mongoose = require('mongoose');
const { Schema } = mongoose;

const eventRsvpSchema = new Schema({
    eventId: { type: Schema.Types.ObjectId, ref: 'Event', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    status: { type: String, enum: ['going', 'interested', 'not_going'], default: 'interested' },
}, { timestamps: true });

eventRsvpSchema.index({ eventId: 1, userId: 1 }, { unique: true });
eventRsvpSchema.index({ userId: 1, status: 1 });

module.exports = mongoose.model('EventRsvp', eventRsvpSchema);
