const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { CHANNELS, authorizeChannel } = require('../config/pusher');
const { can } = require('../config/permissions');
const { Conversation } = require('../models');

router.post('/auth', requireAuth, async (req, res) => {
    try {
        const socketId = req.body.socket_id;
        const channelName = req.body.channel_name;
        if (!socketId || !channelName) {
            return res.status(400).json({ ok: false, error: 'Missing socket_id or channel_name.' });
        }

        if (channelName === CHANNELS.presenceNetwork()) {
            const authRes = authorizeChannel(socketId, channelName, {
                user_id: String(req.user._id),
                user_info: {
                    name: req.user.fullName,
                    username: req.user.username,
                    avatarUrl: req.user.avatarUrl,
                },
            });
            return res.send(authRes);
        }

        if (channelName === CHANNELS.userPrivate(String(req.user._id))) {
            return res.send(authorizeChannel(socketId, channelName));
        }

        if (channelName === CHANNELS.adminOps()) {
            if (!can(req.user, 'admin:dashboard:view', req.roleDefinitionsMap)) {
                return res.status(403).json({ ok: false, error: 'Forbidden admin channel.' });
            }
            return res.send(authorizeChannel(socketId, channelName));
        }

        if (channelName.startsWith('private-conversation-')) {
            const convId = channelName.replace('private-conversation-', '');
            const isMember = await Conversation.exists({
                _id: convId,
                'participants.userId': req.user._id,
            });
            if (!isMember) {
                return res.status(403).json({ ok: false, error: 'Not a conversation participant.' });
            }
            return res.send(authorizeChannel(socketId, channelName));
        }

        return res.status(403).json({ ok: false, error: 'Unauthorized channel.' });
    } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
    }
});

module.exports = router;
