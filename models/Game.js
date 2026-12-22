const mongoose = require('mongoose');
const { Schema } = mongoose;

const gameSchema = new Schema({
    title: { type: String, required: true, trim: true },
    slug: { type: String, default: '', index: true },
    description: { type: String, default: '' },
    source: { type: String, default: '' },
    thumbnail: { type: String, default: '' },
    genres: [{ type: String }],
    players: [{
        userId: { type: Schema.Types.ObjectId, ref: 'User' },
        lastPlayedAt: { type: Date, default: Date.now },
    }],
    guestPlays: { type: Number, default: 0, min: 0 },
}, { timestamps: true });

module.exports = mongoose.model('Game', gameSchema);
