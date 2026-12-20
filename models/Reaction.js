const mongoose = require('mongoose');
const { Schema } = mongoose;

const reactionSchema = new Schema({
    targetType: { type: String, enum: ['post', 'comment', 'album', 'video', 'photo', 'message', 'forum'], required: true },
    targetId: { type: Schema.Types.ObjectId, required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    type: {
        type: String,
        enum: ['like', 'love', 'haha', 'yay', 'wow', 'sad', 'angry', 'dislike'],
        default: 'like',
    },
}, { timestamps: true });

reactionSchema.index({ targetType: 1, targetId: 1, userId: 1 }, { unique: true });

module.exports = mongoose.model('Reaction', reactionSchema);
