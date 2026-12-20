const mongoose = require('mongoose');
const { Schema } = mongoose;

const forumSchema = new Schema({
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, index: true },
    description: { type: String, default: '' },
    sectionId: { type: Schema.Types.ObjectId, ref: 'Forum', default: null },
    order: { type: Number, default: 0 },
    threads: [{
        authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        title: { type: String, required: true, trim: true },
        text: { type: String, default: '' },
        views: { type: Number, default: 0 },
        likes: [{ type: Schema.Types.ObjectId, ref: 'User' }],
        replies: [{
            authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
            text: { type: String, required: true },
            likes: [{ type: Schema.Types.ObjectId, ref: 'User' }],
            createdAt: { type: Date, default: Date.now },
        }],
        createdAt: { type: Date, default: Date.now },
    }],
}, { timestamps: true });

module.exports = mongoose.model('Forum', forumSchema);
