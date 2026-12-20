const mongoose = require('mongoose');
const { Schema } = mongoose;

const celebrationWishSchema = new Schema({
    senderId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    recipientId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    occasionType: { type: String, enum: ['birthday', 'anniversary', 'work_anniversary', 'congratulations', 'event', 'milestone'], default: 'birthday' },
    message: { type: String, required: true, maxlength: 500 },
    isHiddenForRecipient: { type: Boolean, default: false },
}, { timestamps: true });

celebrationWishSchema.index({ recipientId: 1, createdAt: -1 });

module.exports = mongoose.model('CelebrationWish', celebrationWishSchema);
