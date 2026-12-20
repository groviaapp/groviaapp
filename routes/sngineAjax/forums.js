'use strict';

const { Forum } = require('../../models');
const { isOid } = require('../../services/sngineCoreService');

/**
 * Handles all 5 Sngine includes/ajax/forums/*.php actions:
 * thread, reply, react, delete, live.
 */
async function handleForumsAjax(req, res) {
    const action = String(req.params.action || '').replace(/\.php$/i, '');
    const body = { ...(req.query || {}), ...(req.body || {}) };
    const viewer = req.user || null;

    try {
        switch (action) {
            case 'thread': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                const forumId = String(body.id || body.forum_id || '');
                const forum = isOid(forumId) ? await Forum.findById(forumId) : await Forum.findOne();
                if (!forum) return res.json({ error: true, message: 'Forum not found.' });
                forum.threads.push({
                    authorId: viewer._id,
                    title: String(body.title || 'Discussion Thread').trim(),
                    text: String(body.text || '').trim(),
                });
                await forum.save();
                const created = forum.threads[forum.threads.length - 1];
                return res.json({ path: `/forums/thread/${created._id}`, callback: `window.location.href = "/forums/thread/${created._id}";` });
            }

            case 'reply': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                const tid = String(body.id || body.thread_id || '');
                const forum = isOid(tid) ? await Forum.findOne({ 'threads._id': tid }) : null;
                if (!forum) return res.json({ error: true, message: 'Thread not found.' });
                const thread = forum.threads.id(tid);
                thread.replies.push({ authorId: viewer._id, text: String(body.text || '').trim() });
                await forum.save();
                return res.json({ callback: 'window.location.reload();' });
            }

            case 'react': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                const tid = String(body.id || '');
                const forum = isOid(tid) ? await Forum.findOne({ 'threads._id': tid }) : null;
                if (forum) {
                    const thread = forum.threads.id(tid);
                    const has = thread.likes.some((u) => String(u) === String(viewer._id));
                    if (has) thread.likes = thread.likes.filter((u) => String(u) !== String(viewer._id));
                    else thread.likes.push(viewer._id);
                    await forum.save();
                }
                return res.json({ ok: true });
            }

            case 'delete': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                const tid = String(body.id || '');
                if (isOid(tid)) {
                    await Forum.updateOne({ 'threads._id': tid }, { $pull: { threads: { _id: tid, authorId: viewer._id } } });
                }
                return res.json({ callback: 'window.location.href = "/forums";' });
            }

            case 'live':
            default:
                return res.json({ ok: true });
        }
    } catch (err) {
        return res.json({ error: true, message: err.message || 'Forum action failed.' });
    }
}

module.exports = { handleForumsAjax };
