const mongoose = require('mongoose');
const { Schema } = mongoose;

const meritSchema = new Schema({
    postId: { type: Schema.Types.ObjectId, ref: 'Post', default: null },
    senderId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    recipientIds: [{ type: Schema.Types.ObjectId, ref: 'User', index: true }],
    category: { type: String, default: 'Teamwork', index: true },
    categoryImage: { type: String, default: '' },
    message: { type: String, default: '' },
    points: { type: Number, default: 10 },
}, { timestamps: true });

module.exports = mongoose.model('Merit', meritSchema);
