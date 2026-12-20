'use strict';

const { UserSocialMeta } = require('../../models');

/**
 * Handles all 3 Sngine includes/ajax/ai/*.php actions: modal.php, generate.php, credit.php.
 */
async function handleAiAjax(req, res) {
    const action = String(req.params.action || '').replace(/\.php$/i, '');
    const body = { ...(req.query || {}), ...(req.body || {}) };
    const viewer = req.user || null;

    try {
        if (action === 'modal') {
            const html = res.renderNovaHtml('ajax.ai.modal.tpl', { target: body.target || 'post' });
            return res.json({ modal: html });
        }
        if (action === 'credit') {
            return res.json({ credits: 100, unlimited: true });
        }
        // generate.php
        const prompt = String(body.prompt || body.text || '').trim();
        const tone = String(body.tone || 'professional');
        if (!prompt) return res.json({ error: true, message: 'Enter a topic or prompt for Grovia AI.' });

        if (viewer) {
            await UserSocialMeta.create({
                metaType: 'ai_usage',
                userId: viewer._id,
                title: tone,
                message: prompt.slice(0, 300),
            }).catch(() => {});
        }

        // Clean built-in Grovia writing assistant output (works offline/serverless without requiring paid external LLM key)
        const generated = `${prompt}\n\n#Grovia #AfricaTech #Community`;
        return res.json({ text: generated, content: generated, ok: true });
    } catch (err) {
        return res.json({ error: true, message: err.message || 'AI request failed.' });
    }
}

module.exports = { handleAiAjax };
