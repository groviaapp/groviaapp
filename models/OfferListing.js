const mongoose = require('mongoose');
const { Schema } = mongoose;

const offerListingSchema = new Schema({
    postId: { type: Schema.Types.ObjectId, ref: 'Post', default: null, index: true },
    authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    pageId: { type: Schema.Types.ObjectId, ref: 'Page', default: null },
    title: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    category: { type: String, default: 'General', index: true },
    discountType: {
        type: String,
        enum: ['discount_percent', 'discount_amount', 'buy_get_discount', 'spend_get_off', 'free_shipping'],
        default: 'discount_percent',
    },
    discountPercent: { type: Number, default: 0 },
    discountAmount: { type: Number, default: 0 },
    buyX: { type: Number, default: 0 },
    getY: { type: Number, default: 0 },
    spendX: { type: Number, default: 0 },
    amountY: { type: Number, default: 0 },
    price: { type: Number, default: 0 },
    endDate: { type: Date, default: null },
    thumbnail: { type: String, default: '' },
}, { timestamps: true });

module.exports = mongoose.model('OfferListing', offerListingSchema);
