'use strict';

const express = require('express');
const { handleAdminAjax } = require('./admin');
const { handleCoreAjax } = require('./core');
const { handlePostsAjax } = require('./posts');
const { handleStoriesAjax } = require('./stories');
const { handleAlbumsAjax } = require('./albums');
const { handleUsersAjax } = require('./users');
const { handleDataAjax } = require('./data');
const { handleChatAjax } = require('./chat');
const { handleModulesAjax } = require('./modules');
const { handleForumsAjax } = require('./forums');
const { handleAdsAjax } = require('./ads');
const { handleLiveAjax } = require('./live');
const { handleDatingAjax } = require('./dating');
const { handleSupportAjax } = require('./support');
const { handleDevelopersAjax } = require('./developers');
const { handleAiAjax } = require('./ai');
const { handlePaymentsAjax } = require('./payments');

const router = express.Router();

const GROUP_HANDLERS = {
    admin: handleAdminAjax,
    core: handleCoreAjax,
    posts: handlePostsAjax,
    stories: handleStoriesAjax,
    albums: handleAlbumsAjax,
    users: handleUsersAjax,
    data: handleDataAjax,
    chat: handleChatAjax,
    modules: handleModulesAjax,
    forums: handleForumsAjax,
    ads: handleAdsAjax,
    live: handleLiveAjax,
    dating: handleDatingAjax,
    support: handleSupportAjax,
    developers: handleDevelopersAjax,
    ai: handleAiAjax,
    payments: handlePaymentsAjax,
    monetization: handlePaymentsAjax,
};

// Plugin AJAX hook compatibility (/includes/ajax/plugin.php)
router.all('/plugin.php', (req, res) => res.json({ ok: true }));
router.all('/plugin', (req, res) => res.json({ ok: true }));

// Unified Express 5 router for ALL 183 Sngine includes/ajax/<group>/<action>.php endpoints
router.all('/:group/:action', async (req, res) => {
    const group = String(req.params.group || '').toLowerCase();
    const handler = GROUP_HANDLERS[group];
    if (!handler) {
        return res.status(404).json({ error: true, message: `Unknown AJAX group: ${group}` });
    }
    return handler(req, res);
});

module.exports = router;
