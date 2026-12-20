const mongoose = require('mongoose');
const { Schema } = mongoose;

const customFieldSchema = new Schema({
    fieldFor: { type: String, enum: ['user', 'page', 'group', 'event', 'product', 'job', 'course'], default: 'user', index: true },
    type: { type: String, enum: ['textbox', 'textarea', 'selectbox', 'multipleselectbox'], default: 'textbox' },
    label: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    selectOptions: [{ type: String }],
    place: { type: String, enum: ['basic', 'work', 'location', 'education', 'other'], default: 'basic' },
    length: { type: Number, default: 255 },
    order: { type: Number, default: 0 },
    mandatory: { type: Boolean, default: false },
    inRegistration: { type: Boolean, default: false },
    inProfile: { type: Boolean, default: true },
    inSearch: { type: Boolean, default: false },
    values: [{
        nodeId: { type: Schema.Types.ObjectId, index: true },
        nodeType: { type: String },
        value: { type: Schema.Types.Mixed },
    }],
}, { timestamps: true });

module.exports = mongoose.model('CustomField', customFieldSchema);
