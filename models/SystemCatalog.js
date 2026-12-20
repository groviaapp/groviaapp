const mongoose = require('mongoose');
const { Schema } = mongoose;

const systemCatalogSchema = new Schema({
    catalogType: {
        type: String,
        enum: [
            'country', 'currency', 'gender', 'language', 'reaction', 'social_link',
            'theme', 'theme_landing', 'plugin', 'extension_license', 'update_record',
            'translation_cache', 'auto_connect', 'hashtag', 'category', 'dating_interest',
        ],
        required: true,
        index: true,
    },
    domain: { type: String, default: '', index: true }, // For categories: pages, groups, events, blogs, market, jobs, courses, funding, offers, videos, live, merits, reports, apps
    code: { type: String, default: '', index: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    parentId: { type: Schema.Types.ObjectId, ref: 'SystemCatalog', default: null },
    symbol: { type: String, default: '' },
    icon: { type: String, default: '' },
    image: { type: String, default: '' },
    color: { type: String, default: '' },
    dir: { type: String, default: 'LTR' },
    phoneCode: { type: String, default: '' },
    vatPercent: { type: Number, default: 0 },
    rate: { type: Number, default: 1 },
    order: { type: Number, default: 0 },
    isDefault: { type: Boolean, default: false },
    enabled: { type: Boolean, default: true },
    count: { type: Number, default: 0 },
    meta: { type: Schema.Types.Mixed, default: {} },
}, { timestamps: true });

systemCatalogSchema.index({ catalogType: 1, domain: 1, order: 1 });

module.exports = mongoose.model('SystemCatalog', systemCatalogSchema);
