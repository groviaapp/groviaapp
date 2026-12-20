'use strict';

const crypto = require('crypto');
const { DeveloperApp } = require('../../models');
const { isOid } = require('../../services/sngineCoreService');

/**
 * Handles Sngine includes/ajax/developers/app.php.
 */
async function handleDevelopersAjax(req, res) {
    const body = { ...(req.query || {}), ...(req.body || {}) };
    const viewer = req.user || null;
    if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });

    try {
        const doAct = String(body.do || 'create');
        const id = String(body.id || '');

        if (doAct === 'delete' && isOid(id)) {
            await DeveloperApp.deleteOne({ _id: id, userId: viewer._id });
            return res.json({ callback: 'window.location.href = "/developers/apps";' });
        }
        if (doAct === 'oauth' && isOid(id)) {
            const authKey = crypto.randomBytes(24).toString('hex');
            const app = await DeveloperApp.findByIdAndUpdate(
                id,
                { $push: { authorizedUsers: { userId: viewer._id, authKey } } },
                { new: true }
            );
            const redirect = app && app.redirectUrl ? `${app.redirectUrl}?auth_key=${authKey}` : '/developers/apps';
            return res.json({ callback: `window.location.href = ${JSON.stringify(redirect)};` });
        }

        const payload = {
            userId: viewer._id,
            name: String(body.app_name || 'Grovia OAuth App').trim(),
            domain: String(body.app_domain || '').trim(),
            redirectUrl: String(body.app_redirect_url || '').trim(),
            description: String(body.app_description || '').trim(),
            category: String(body.app_category || 'Utilities'),
            icon: String(body.app_icon || ''),
        };

        if (doAct === 'edit' && isOid(id)) {
            await DeveloperApp.updateOne({ _id: id, userId: viewer._id }, { $set: payload });
            return res.json({ success: true, message: 'App updated successfully.' });
        }

        const created = await DeveloperApp.create({
            ...payload,
            appAuthId: `grv_${crypto.randomBytes(10).toString('hex')}`,
            appAuthSecret: crypto.randomBytes(24).toString('hex'),
        });
        return res.json({ callback: `window.location.href = "/developers/edit/${created._id}";` });
    } catch (err) {
        return res.json({ error: true, message: err.message || 'Developer app error.' });
    }
}

module.exports = { handleDevelopersAjax };
