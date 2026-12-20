const mongoose = require('mongoose');
const { Schema } = mongoose;

const groupMemberSchema = new Schema({
    groupId: { type: Schema.Types.ObjectId, ref: 'Group', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: ['owner', 'admin', 'moderator', 'member'], default: 'member' },
    status: { type: String, enum: ['active', 'pending', 'invited', 'banned'], default: 'active', index: true },
    invitedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true });

groupMemberSchema.index({ groupId: 1, userId: 1 }, { unique: true });
groupMemberSchema.index({ userId: 1, status: 1 });

module.exports = mongoose.model('GroupMember', groupMemberSchema);
