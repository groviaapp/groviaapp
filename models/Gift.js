const mongoose = require('mongoose');
const { Schema } = mongoose;

const giftSchema = new Schema({
    title: { type: String, required: true, trim: true },
    image: { type: String, required: true },
    price: { type: Number, default: 0 },
    sentRecords: [{
        fromUserId: { type: Schema.Types.ObjectId, ref: 'User' },
        toUserId: { type: Schema.Types.ObjectId, ref: 'User' },
        sentAt: { type: Date, default: Date.now },
    }],
}, { timestamps: true });

module.exports = mongoose.model('Gift', giftSchema);
