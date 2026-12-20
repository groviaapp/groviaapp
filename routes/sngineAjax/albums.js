'use strict';

const { Album } = require('../../models');
const { isOid } = require('../../services/sngineCoreService');

/**
 * Handles all 2 Sngine includes/ajax/albums/*.php actions: action, modal.
 */
async function handleAlbumsAjax(req, res) {
    const action = String(req.params.action || '').replace(/\.php$/i, '');
    const body = { ...(req.query || {}), ...(req.body || {}) };
    const viewer = req.user || null;

    try {
        if (action === 'modal') {
            const doAct = String(body.do || 'edit_title');
            const album = isOid(body.id) ? await Album.findById(body.id).lean() : null;
            const tpl = doAct === 'add_photos' ? 'ajax.album.add_photos.tpl' : 'ajax.album.edit_name.tpl';
            const modal = res.renderNovaHtml(tpl, {
                album: album ? { album_id: String(album._id), title: album.title } : { album_id: body.id || '', title: '' },
            });
            return res.json({ modal });
        }

        if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
        const doAct = String(body.do || '');
        const id = String(body.id || '');

        if (doAct === 'edit_title' && isOid(id)) {
            await Album.updateOne({ _id: id, ownerId: viewer._id }, { $set: { title: String(body.title || 'Album').trim() } });
            return res.json({ callback: 'window.location.reload();' });
        }
        if (doAct === 'delete_album' && isOid(id)) {
            await Album.deleteOne({ _id: id, ownerId: viewer._id });
            return res.json({ callback: 'window.location.reload();' });
        }
        if (doAct === 'add_photos' && isOid(id)) {
            const photos = typeof body.photos === 'string' ? JSON.parse(body.photos || '{}') : (body.photos || {});
            const additions = Object.values(photos).map((v) => ({ url: typeof v === 'string' ? v : v.source, thumbUrl: typeof v === 'string' ? v : v.source })).filter((x) => x.url);
            if (additions.length) await Album.updateOne({ _id: id, ownerId: viewer._id }, { $push: { media: { $each: additions } } });
            return res.json({ callback: 'window.location.reload();' });
        }
        return res.json({ ok: true });
    } catch (err) {
        return res.json({ error: true, message: err.message || 'Album operation failed.' });
    }
}

module.exports = { handleAlbumsAjax };
