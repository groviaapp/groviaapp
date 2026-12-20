const Pusher = require('pusher');
const env = require('./env');

let pusherClient = null;
if (env.flags.hasPusher) {
    pusherClient = new Pusher({
        appId: env.pusher.appId,
        key: env.pusher.key,
        secret: env.pusher.secret,
        cluster: env.pusher.cluster,
        useTLS: true,
    });
}

const CHANNELS = {
    userPrivate: (userId) => `private-user-${userId}`,
    user: (userId) => `private-user-${userId}`,
    conversationPrivate: (convId) => `private-conversation-${convId}`,
    conversation: (convId) => `private-conversation-${convId}`,
    presenceNetwork: () => 'presence-network',
    adminOps: () => 'private-admin-ops',
};

async function triggerEvent(channel, event, data) {
    if (!pusherClient) {
        return { sent: false, reason: 'pusher-not-configured' };
    }
    try {
        await pusherClient.trigger(channel, event, data);
        return { sent: true };
    } catch (err) {
        console.error(`[Pusher] trigger failed on ${channel}/${event}:`, err.message);
        return { sent: false, reason: err.message };
    }
}

function authorizeChannel(socketId, channelName, presenceData = null) {
    if (!pusherClient) return null;
    if (presenceData) {
        return pusherClient.authorizeChannel(socketId, channelName, presenceData);
    }
    return pusherClient.authorizeChannel(socketId, channelName);
}

module.exports = {
    pusherClient,
    CHANNELS,
    triggerEvent,
    authorizeChannel,
};
