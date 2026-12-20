'use strict';

const { SupportTicket } = require('../../models');
const { isOid } = require('../../services/sngineCoreService');

/**
 * Handles Sngine includes/ajax/support/ticket.php.
 */
async function handleSupportAjax(req, res) {
    const body = { ...(req.query || {}), ...(req.body || {}) };
    const viewer = req.user || null;
    if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });

    try {
        const doAct = String(body.do || 'create');
        const id = String(body.ticket_id || body.id || '');

        if (doAct === 'reply' && isOid(id)) {
            await SupportTicket.updateOne(
                { _id: id },
                { $push: { replies: { userId: viewer._id, text: String(body.text || body.message || '').trim() } } }
            );
            return res.json({ callback: 'window.location.reload();' });
        }
        if (doAct === 'close' && isOid(id)) {
            await SupportTicket.updateOne({ _id: id }, { $set: { status: 'closed' } });
            return res.json({ callback: 'window.location.reload();' });
        }

        const t = await SupportTicket.create({
            userId: viewer._id,
            subject: String(body.subject || 'Support Request').trim(),
            content: String(body.text || body.content || '').trim(),
            status: 'opened',
        });
        return res.json({ callback: `window.location.href = "/support/tickets/${t._id}";` });
    } catch (err) {
        return res.json({ error: true, message: err.message || 'Support ticket error.' });
    }
}

module.exports = { handleSupportAjax };
