const mongoose = require('mongoose');
const { Schema } = mongoose;

const marketProductSchema = new Schema({
    postId: { type: Schema.Types.ObjectId, ref: 'Post', default: null, index: true },
    sellerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    pageId: { type: Schema.Types.ObjectId, ref: 'Page', default: null },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    price: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'NGN' },
    quantity: { type: Number, default: 1, min: 0 },
    category: { type: String, default: 'General', index: true },
    condition: { type: String, enum: ['new', 'used'], default: 'new' },
    isDigital: { type: Boolean, default: false },
    digitalUrl: { type: String, default: '' },
    digitalFile: { type: String, default: '' },
    location: { type: String, default: 'Lagos, Nigeria' },
    photos: [{ type: String }],
    status: { type: String, enum: ['available', 'sold', 'out_of_stock'], default: 'available', index: true },
    orders: [{
        orderHash: { type: String, index: true },
        buyerId: { type: Schema.Types.ObjectId, ref: 'User' },
        quantity: { type: Number, default: 1 },
        subTotal: { type: Number, default: 0 },
        commission: { type: Number, default: 0 },
        total: { type: Number, default: 0 },
        shippingAddress: { type: String, default: '' },
        shippingAddressDetails: { type: Schema.Types.Mixed, default: {} },
        trackingLink: { type: String, default: '' },
        trackingNumber: { type: String, default: '' },
        status: { type: String, enum: ['pending', 'placed', 'canceled', 'cancelled', 'accepted', 'packed', 'shipped', 'delivered'], default: 'placed' },
        createdAt: { type: Date, default: Date.now },
    }],
    cartItems: [{
        userId: { type: Schema.Types.ObjectId, ref: 'User' },
        quantity: { type: Number, default: 1 },
        addedAt: { type: Date, default: Date.now },
    }],
}, { timestamps: true });

marketProductSchema.index({ name: 'text', description: 'text', category: 'text' });

module.exports = mongoose.model('MarketProduct', marketProductSchema);
