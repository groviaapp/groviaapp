const mongoose = require('mongoose');
const { Schema } = mongoose;

const staticPageSchema = new Schema({
    itemType: { type: String, enum: ['static_page', 'announcement', 'widget', 'sitemap'], default: 'static_page', index: true },
    url: { type: String, default: '', index: true },
    title: { type: String, required: true, trim: true },
    text: { type: String, default: '' },
    inFooter: { type: Boolean, default: true },
    inSidebar: { type: Boolean, default: false },
    order: { type: Number, default: 0 },
    // Announcement fields
    announcementType: { type: String, enum: ['primary', 'info', 'success', 'warning', 'danger'], default: 'info' },
    startDate: { type: Date, default: null },
    endDate: { type: Date, default: null },
    dismissedByUserIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    // Widget fields
    place: { type: String, default: 'home' },
    code: { type: String, default: '' },
    active: { type: Boolean, default: true },
}, { timestamps: true });

module.exports = mongoose.model('StaticPage', staticPageSchema);
