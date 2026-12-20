const mongoose = require('mongoose');
const { Schema } = mongoose;

const fundingCampaignSchema = new Schema({
    postId: { type: Schema.Types.ObjectId, ref: 'Post', default: null, index: true },
    authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    category: { type: String, default: 'Education', index: true },
    amount: { type: Number, required: true, min: 1 },
    raisedAmount: { type: Number, default: 0, min: 0 },
    currency: { type: String, default: 'NGN' },
    coverImage: { type: String, default: '' },
    donors: [{
        userId: { type: Schema.Types.ObjectId, ref: 'User' },
        amount: { type: Number, required: true },
        note: { type: String, default: '' },
        donatedAt: { type: Date, default: Date.now },
    }],
}, { timestamps: true });

fundingCampaignSchema.index({ title: 'text', description: 'text' });

module.exports = mongoose.model('FundingCampaign', fundingCampaignSchema);
