const mongoose = require('mongoose');
const { Schema } = mongoose;

const userSocialMetaSchema = new Schema({
    metaType: {
        type: String,
        enum: [
            'verification_request', 'profile_photo_request', 'profile_photo_reason',
            'invitation_code', 'user_address', 'poke', 'shortcut', 'top_friend',
            'linked_account', 'ai_usage', 'push_device', 'sms_log', 'login_country',
            'pending_upload', 'page_like', 'page_admin', 'page_invite',
            'group_admin', 'group_invite', 'group_question', 'group_answer', 'call_log',
            'market_checkout', 'user_shortcuts', 'live_mod_settings',
        ],
        required: true,
        index: true,
    },
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    targetUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    nodeId: { type: Schema.Types.ObjectId, default: null, index: true },
    nodeType: { type: String, default: '' },
    code: { type: String, default: '', index: true },
    title: { type: String, default: '' },
    status: { type: String, default: 'pending', index: true },
    photoUrl: { type: String, default: '' },
    passportUrl: { type: String, default: '' },
    message: { type: String, default: '' },
    data: { type: Schema.Types.Mixed, default: {} },
}, { timestamps: true });

userSocialMetaSchema.index({ metaType: 1, userId: 1, createdAt: -1 });

module.exports = mongoose.model('UserSocialMeta', userSocialMetaSchema);
