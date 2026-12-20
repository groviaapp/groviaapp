const mongoose = require('mongoose');
const { Schema } = mongoose;

const developerAppSchema = new Schema({
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    appAuthId: { type: String, required: true, unique: true, index: true },
    appAuthSecret: { type: String, required: true },
    name: { type: String, required: true, trim: true },
    domain: { type: String, default: '' },
    redirectUrl: { type: String, default: '' },
    description: { type: String, default: '' },
    category: { type: String, default: 'Utilities' },
    icon: { type: String, default: '' },
    authorizedUsers: [{
        userId: { type: Schema.Types.ObjectId, ref: 'User' },
        authKey: { type: String },
        authorizedAt: { type: Date, default: Date.now },
    }],
}, { timestamps: true });

module.exports = mongoose.model('DeveloperApp', developerAppSchema);
