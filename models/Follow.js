const mongoose = require('mongoose');
const { Schema } = mongoose;

const followSchema = new Schema({
    followerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    targetType: { type: String, enum: ['user', 'page'], default: 'user' },
    targetId: { type: Schema.Types.ObjectId, required: true },
}, { timestamps: true });

followSchema.index({ followerId: 1, targetType: 1, targetId: 1 }, { unique: true });
followSchema.index({ targetType: 1, targetId: 1 });

module.exports = mongoose.model('Follow', followSchema);
