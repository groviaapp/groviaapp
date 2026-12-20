const mongoose = require('mongoose');
const { Schema } = mongoose;

const hiddenPostSchema = new Schema({
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    postId: { type: Schema.Types.ObjectId, ref: 'Post', required: true },
}, { timestamps: true });

hiddenPostSchema.index({ userId: 1, postId: 1 }, { unique: true });

module.exports = mongoose.model('HiddenPost', hiddenPostSchema);
