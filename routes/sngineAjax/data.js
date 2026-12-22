'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const {
    User,
    Post,
    Comment,
    Connection,
    Conversation,
    Notification,
    Message,
    Report,
    Page,
    Group,
    Event,
    MediaAsset,
} = require('../../models');
const { formatConversation, formatMessage, getUnreadConversationSet } = require('./chat');
const { uploadBufferToR2, getR2ObjectStream, deleteR2Object } = require('../../config/r2');
const { CHAT_IMAGE_MIMES } = require('../../services/mediaService');
const { translateWithGoogle } = require('../../services/translationService');
const { isOid, getNewsfeedPosts } = require('../../services/sngineCoreService');

function collectUploadedFiles(reqFiles) {
    if (!reqFiles || typeof reqFiles !== 'object') return [];
    const out = [];
    for (const val of Object.values(reqFiles)) {
        if (Array.isArray(val)) out.push(...val);
        else if (val && val.data) out.push(val);
    }
    return out;
}

function streamToBuffer(stream) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        stream.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        stream.on('end', () => resolve(Buffer.concat(chunks)));
        stream.on('error', reject);
    });
}

function parseAllowedExtSet(raw, fallback) {
    const src = (raw !== undefined && raw !== null && String(raw).trim() !== '') ? String(raw) : fallback;
    const list = src
        .split(/[,\s]+/)
        .map((e) => e.trim().replace(/^\.+/, '').toLowerCase())
        .filter((e) => /^[a-z0-9]+$/.test(e));
    return new Set(list.length ? list : fallback.split(',').map((e) => e.trim().toLowerCase()));
}

function formatLimitLabel(kb) {
    const n = Number(kb) || 0;
    if (n >= 1048576) return `${(n / 1048576).toFixed(n % 1048576 === 0 ? 0 : 1)} GB`;
    if (n >= 1024) return `${(n / 1024).toFixed(n % 1024 === 0 ? 0 : 1)} MB`;
    return `${n} KB`;
}

function validateUploadConstraint({ uploadType, handle, ext, sizeBytes, sng }) {
    const cleanExt = String(ext || '').replace(/^\.+/, '').toLowerCase();
    const sizeKb = (Number(sizeBytes) || 0) / 1024;
    const s = sng && typeof sng === 'object' ? sng : {};

    if (uploadType === 'videos' || handle === 'video') {
        const allowed = parseAllowedExtSet(s.video_extensions, 'mp4, mov, webm, m4v, ogg, mkv, avi, 3gp');
        if (cleanExt && !allowed.has(cleanExt)) {
            return `Video format .${cleanExt} is not allowed. Allowed formats: ${[...allowed].join(', ')}`;
        }
        const maxKb = Number(s.max_video_size) || 204800;
        if (sizeKb > maxKb) {
            return `Video file size exceeds the maximum allowed limit of ${formatLimitLabel(maxKb)}.`;
        }
    } else if (uploadType === 'sounds' || uploadType === 'audios' || handle === 'audio') {
        const allowed = parseAllowedExtSet(s.audio_extensions, 'mp3, wav, ogg, m4a, aac, flac, opus');
        if (cleanExt && !allowed.has(cleanExt)) {
            return `Audio format .${cleanExt} is not allowed. Allowed formats: ${[...allowed].join(', ')}`;
        }
        const maxKb = Number(s.max_audio_size) || 20480;
        if (sizeKb > maxKb) {
            return `Audio file size exceeds the maximum allowed limit of ${formatLimitLabel(maxKb)}.`;
        }
    } else if (uploadType === 'files' || handle === 'file') {
        const allowed = parseAllowedExtSet(s.file_extensions, 'pdf, doc, docx, xls, xlsx, ppt, pptx, zip, rar, txt, csv');
        if (cleanExt && !allowed.has(cleanExt)) {
            return `File format .${cleanExt} is not allowed. Allowed formats: ${[...allowed].join(', ')}`;
        }
        const maxKb = Number(s.max_file_size) || 25600;
        if (sizeKb > maxKb) {
            return `File size exceeds the maximum allowed limit of ${formatLimitLabel(maxKb)}.`;
        }
    } else if (uploadType === 'photos' || handle === 'picture-user' || handle === 'cover-user') {
        let maxKb = Number(s.max_photo_size) || 10240;
        if (handle === 'picture-user') maxKb = Number(s.max_avatar_size) || 5120;
        else if (handle === 'cover-user') maxKb = Number(s.max_cover_size) || 10240;
        if (sizeKb > maxKb) {
            return `Image size exceeds the maximum allowed limit of ${formatLimitLabel(maxKb)}.`;
        }
    }
    return null;
}

function guessMimeFromExt(ext, fallbackMime) {
    const map = {
        '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.heic': 'image/heic', '.heif': 'image/heif',
        '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.m4v': 'video/x-m4v', '.ogg': 'video/ogg', '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.3gp': 'video/3gpp',
        '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
        '.pdf': 'application/pdf', '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        '.zip': 'application/zip', '.rar': 'application/vnd.rar', '.txt': 'text/plain', '.csv': 'text/csv',
    };
    return map[ext] || (fallbackMime && fallbackMime !== 'application/octet-stream' ? fallbackMime : 'application/octet-stream');
}

async function storeFinalBuffer({ buf, key, uploadType, ext, mime }) {
    try {
        const uploaded = await uploadBufferToR2(key, buf, mime);
        if (uploaded && (uploaded.url || uploaded.publicUrl)) {
            return uploaded.url || uploaded.publicUrl;
        }
    } catch (r2Err) {
        console.error('[R2 Upload Fallback]', r2Err?.message || r2Err);
    }
    const localBase = process.env.VERCEL
        ? path.join(os.tmpdir(), 'grovia-uploads', uploadType)
        : path.resolve(__dirname, '..', '..', 'public', 'uploads', uploadType);
    fs.mkdirSync(localBase, { recursive: true });
    const localName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
    fs.writeFileSync(path.join(localBase, localName), buf);
    return `/uploads/${uploadType}/${localName}`;
}

/**
 * Handles all 9 Sngine includes/ajax/data/*.php actions:
 * load, live, search, dropdown, upload, translate, report, delete, reset.
 */
async function handleDataAjax(req, res) {
    const action = String(req.params.action || '').replace(/\.php$/i, '');
    const viewer = req.user || null;

    try {
        if (action === 'upload') {
            if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
            const files = collectUploadedFiles(req.files);
            if (!files.length) return res.json({ error: true, message: 'No file received.' });

            const body = { ...(req.query || {}), ...(req.body || {}) };
            const uploadType = String(body.type || 'photos').replace(/[^a-z0-9_-]/gi, '') || 'photos';
            const handle = String(body.handle || 'publisher');
            const allowChatFiles = Boolean(req.platformConfig?.chatSettings?.allowOtherFileTypes);
            const totalChunks = Math.max(1, Number(body.totalChunks || 1));
            const chunkIndex = Math.max(0, Number(body.chunkIndex || 0));
            const chunkGuid = String(body.guid || '').replace(/[^a-zA-Z0-9_-]/g, '');

            // Handle multi-chunk uploads cleanly (works on both local disk & stateless Vercel via R2 chunk staging!)
            if (totalChunks > 1 && chunkGuid) {
                const f = files[0];
                const origName = String(body.name || f.name || f.originalname || 'upload.bin');
                const ext = path.extname(origName).toLowerCase().replace(/[^a-z0-9.]/g, '') || '.bin';
                const mime = guessMimeFromExt(ext, f.mimetype);
                const chunkBuf = f.data || f.buffer;

                if (handle === 'chat' && !allowChatFiles && !CHAT_IMAGE_MIMES.includes(mime)) {
                    return res.json({ error: true, message: 'Only image attachments are currently enabled in chat.' });
                }
                const preErr = validateUploadConstraint({
                    uploadType,
                    handle,
                    ext,
                    sizeBytes: Number(body.fileSize || f.size || 0),
                    sng: req.platformConfig?.sngineOptions,
                });
                if (preErr) return res.json({ error: true, message: preErr });

                const chunkKey = `_chunks/${chunkGuid}/${String(chunkIndex).padStart(5, '0')}`;
                let storedInR2 = false;
                try {
                    const r2Res = await uploadBufferToR2(chunkKey, chunkBuf, 'application/octet-stream');
                    storedInR2 = Boolean(r2Res && (r2Res.url || r2Res.publicUrl || r2Res.key));
                } catch {
                    storedInR2 = false;
                }
                if (!storedInR2) {
                    const tmpDir = path.join(os.tmpdir(), 'grovia-chunks', chunkGuid);
                    fs.mkdirSync(tmpDir, { recursive: true });
                    fs.writeFileSync(path.join(tmpDir, `${String(chunkIndex).padStart(5, '0')}.part`), chunkBuf);
                }

                if (chunkIndex < totalChunks - 1) {
                    return res.json({ ok: true, status: 'chunk_uploaded', chunkIndex, totalChunks });
                }

                // Assemble all chunks in order (parallelized in batches of 8 for fast serverless R2 assembly)
                const assembledParts = new Array(totalChunks);
                const BATCH_SIZE = 8;
                for (let b = 0; b < totalChunks; b += BATCH_SIZE) {
                    const batchIndices = [];
                    for (let i = b; i < Math.min(totalChunks, b + BATCH_SIZE); i += 1) batchIndices.push(i);
                    const batchResults = await Promise.all(batchIndices.map(async (i) => {
                        const partName = String(i).padStart(5, '0');
                        let partBuf = null;
                        if (storedInR2 && typeof getR2ObjectStream === 'function') {
                            try {
                                const obj = await getR2ObjectStream(`_chunks/${chunkGuid}/${partName}`);
                                if (obj && obj.stream) partBuf = await streamToBuffer(obj.stream);
                            } catch {}
                        }
                        if (!partBuf) {
                            const tmpPath = path.join(os.tmpdir(), 'grovia-chunks', chunkGuid, `${partName}.part`);
                            if (fs.existsSync(tmpPath)) partBuf = fs.readFileSync(tmpPath);
                        }
                        return { i, partBuf };
                    }));
                    for (const { i, partBuf } of batchResults) {
                        if (!partBuf) {
                            return res.json({ error: true, message: 'Upload chunk missing. Please try uploading again.' });
                        }
                        assembledParts[i] = partBuf;
                    }
                }
                const fullBuf = Buffer.concat(assembledParts);
                const sizeErr = validateUploadConstraint({
                    uploadType,
                    handle,
                    ext,
                    sizeBytes: fullBuf.length,
                    sng: req.platformConfig?.sngineOptions,
                });
                if (sizeErr) {
                    Promise.all(Array.from({ length: totalChunks }, (_, i) => {
                        const partName = String(i).padStart(5, '0');
                        const tmpPath = path.join(os.tmpdir(), 'grovia-chunks', chunkGuid, `${partName}.part`);
                        try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
                        if (storedInR2 && typeof deleteR2Object === 'function') {
                            return deleteR2Object(`_chunks/${chunkGuid}/${partName}`).catch(() => {});
                        }
                        return Promise.resolve();
                    })).catch(() => {});
                    return res.json({ error: true, message: sizeErr });
                }
                const key = `${uploadType}/${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}${ext}`;
                const publicUrl = await storeFinalBuffer({ buf: fullBuf, key, uploadType, ext, mime });

                // Best-effort parallel cleanup of staged chunks (fire-and-forget so response returns immediately)
                Promise.all(Array.from({ length: totalChunks }, (_, i) => {
                    const partName = String(i).padStart(5, '0');
                    const tmpPath = path.join(os.tmpdir(), 'grovia-chunks', chunkGuid, `${partName}.part`);
                    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
                    if (storedInR2 && typeof deleteR2Object === 'function') {
                        return deleteR2Object(`_chunks/${chunkGuid}/${partName}`).catch(() => {});
                    }
                    return Promise.resolve();
                })).catch(() => {});

                await MediaAsset.create({
                    ownerId: viewer._id,
                    purpose: handle === 'chat' ? 'chat' : 'post',
                    storageKey: key,
                    url: publicUrl,
                    mimeType: mime,
                    sizeBytes: fullBuf.length,
                }).catch(() => {});

                const itemRes = { source: publicUrl, blur: 0, name: origName, size: fullBuf.length };
                if (body.multiple === 'true') {
                    return res.json({ files: [itemRes], file: publicUrl, source: publicUrl, name: origName });
                }
                return res.json({ file: publicUrl, source: publicUrl, name: origName });
            }

            const results = [];
            for (const f of files) {
                const origName = String(body.name || f.name || f.originalname || 'upload.bin');
                const ext = path.extname(origName).toLowerCase().replace(/[^a-z0-9.]/g, '') || '.bin';
                const mime = guessMimeFromExt(ext, f.mimetype);
                const buf = f.data || f.buffer;
                if (handle === 'chat' && !allowChatFiles && !CHAT_IMAGE_MIMES.includes(mime)) {
                    return res.json({ error: true, message: 'Only image attachments are currently enabled in chat.' });
                }
                const uploadErr = validateUploadConstraint({
                    uploadType,
                    handle,
                    ext,
                    sizeBytes: f.size || (buf ? buf.length : 0),
                    sng: req.platformConfig?.sngineOptions,
                });
                if (uploadErr) {
                    return res.json({ error: true, message: uploadErr });
                }
                const key = `${uploadType}/${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}${ext}`;
                const publicUrl = await storeFinalBuffer({ buf, key, uploadType, ext, mime });

                await MediaAsset.create({
                    ownerId: viewer._id,
                    purpose: handle === 'chat' ? 'chat' : 'post',
                    storageKey: key,
                    url: publicUrl,
                    mimeType: mime,
                    sizeBytes: f.size || (buf ? buf.length : 0),
                }).catch(() => {});

                results.push({ source: publicUrl, blur: 0, name: origName, size: f.size || (buf ? buf.length : 0) });
            }

            if (results.length > 0 && (handle === 'picture-user' || handle === 'cover-user')) {
                const { invalidateAuthCache } = require('../../middleware/auth');
                if (handle === 'cover-user') {
                    await User.updateOne({ _id: viewer._id }, { $set: { coverUrl: results[0].source } }).catch(() => {});
                } else {
                    await User.updateOne({ _id: viewer._id }, { $set: { avatarUrl: results[0].source } }).catch(() => {});
                }
                invalidateAuthCache(viewer._id);
            }

            if (body.multiple === 'true') {
                return res.json({ files: results, file: results[0].source, source: results[0].source, name: results[0].name });
            }
            return res.json({ file: results[0].source, source: results[0].source, name: results[0].name });
        }

        const body = { ...(req.query || {}), ...(req.body || {}) };

        switch (action) {
            case 'load': {
                const getType = String(body.get || 'newsfeed');
                const pageSize = 10;
                const offset = Math.max(0, Number(body.offset || 0)) * pageSize;

                if (getType === 'conversations' || getType === 'conversations_search') {
                    if (!viewer) return res.json({ data: '' });
                    const filterMode = String(body.filter || 'all').toLowerCase();
                    const q = String(body.query || '').trim();
                    const re = q ? new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;
                    const convDocs = await Conversation.find({ 'participants.userId': viewer._id })
                        .populate('participants.userId', 'firstName lastName username avatarUrl lastActiveAt')
                        .sort({ lastMessageAt: -1 })
                        .skip(offset)
                        .limit(pageSize)
                        .lean();
                    const unreadSet = await getUnreadConversationSet(convDocs.map((c) => c._id), viewer._id);
                    const convs = convDocs
                        .map((c) => formatConversation(c, viewer._id, null, { unread: unreadSet.has(String(c._id)) }))
                        .filter((c) => {
                            if (filterMode === 'unread' && c.seen) return false;
                            if (filterMode === 'groups' && !c.multiple_recipients) return false;
                            if (re && !re.test(c.name) && !re.test(c.last_message_text || '')) return false;
                            return true;
                        });
                    const html = convs.map((c) => res.renderNovaHtml('__feeds_conversation.tpl', { conversation: c, _active_cid: body.active_cid || '' })).join('\n');
                    return res.json({ data: html, append: true });
                }

                if (getType === 'messages' && viewer && isOid(body.id)) {
                    const msgs = await Message.find({ conversationId: body.id })
                        .populate('senderId', 'firstName lastName username avatarUrl')
                        .sort({ createdAt: -1 })
                        .skip(offset)
                        .limit(25)
                        .lean();
                    const html = msgs.reverse().map((m) => {
                        const fm = formatMessage(m, viewer._id, req.viewerLang || 'en', req.sngineStickers);
                        return res.renderNovaHtml('__feeds_message.tpl', { message: fm, is_me: fm.is_mine });
                    }).join('\n');
                    return res.json({ data: html, append: false });
                }

                const posts = await getNewsfeedPosts(req, {
                    view: getType,
                    limit: pageSize,
                    offset,
                    filterType: body.filter || 'all',
                    country: body.country && body.country !== 'all' ? body.country : null,
                    authorId: getType === 'posts_profile' ? body.id : null,
                    pageId: getType === 'posts_page' ? body.id : null,
                    groupId: getType === 'posts_group' ? body.id : null,
                    eventId: getType === 'posts_event' ? body.id : null,
                    hashtag: getType === 'posts_hashtag' ? body.id : null,
                });
                const html = posts.map((post) => res.renderNovaHtml('__feeds_post.tpl', { post, standalone: false, _get: getType })).join('\n');
                return res.json({ data: html, append: true });
            }

            case 'live': {
                if (!viewer) return res.json({ ok: true });
                await User.updateOne({ _id: viewer._id }, { $set: { lastActiveAt: new Date() } }).catch(() => {});
                const lastNotifRaw = String(body.last_notification || '').trim();
                const isLastNotifOid = /^[a-fA-F0-9]{24}$/.test(lastNotifRaw);
                const newNotifFilter = { recipientId: viewer._id, isRead: false };
                if (isLastNotifOid) {
                    const lastDoc = await Notification.findById(lastNotifRaw).select('createdAt').lean().catch(() => null);
                    if (lastDoc && lastDoc.createdAt) {
                        newNotifFilter.createdAt = { $gt: lastDoc.createdAt };
                    }
                }
                const [unreadNotifs, unreadMsgs, pendingReqs, latestNotifs] = await Promise.all([
                    Notification.countDocuments({ recipientId: viewer._id, isRead: false }),
                    Message.countDocuments({ senderId: { $ne: viewer._id }, readBy: { $ne: viewer._id } }).catch(() => 0),
                    Connection.countDocuments({ recipientId: viewer._id, status: 'pending' }).catch(() => 0),
                    isLastNotifOid
                        ? Notification.find(newNotifFilter)
                            .populate('latestActorId', 'firstName lastName username avatarUrl')
                            .sort({ createdAt: -1 })
                            .limit(10)
                            .lean()
                            .catch(() => [])
                        : Promise.resolve([]),
                ]);
                let latestId = lastNotifRaw || '0';
                if (!isLastNotifOid) {
                    const newest = await Notification.findOne({ recipientId: viewer._id }).sort({ createdAt: -1 }).select('_id').lean().catch(() => null);
                    if (newest) latestId = String(newest._id);
                } else if (latestNotifs.length > 0) {
                    latestId = String(latestNotifs[0]._id);
                }
                const mappedNewNotifs = latestNotifs.map((n) => {
                    const actor = n.latestActorId;
                    const actorName = actor ? ([actor.firstName, actor.lastName].filter(Boolean).join(' ') || actor.username || 'Grovia') : 'Grovia';
                    const pic = actor?.avatarUrl || '/images/pwa/icon-192.png';
                    const msg = String(n.message || 'New activity on Grovia');
                    const url = n.actionUrl || '/notifications';
                    return {
                        notification_id: String(n._id),
                        seen: Boolean(n.isRead),
                        url,
                        full_url: url,
                        message: msg,
                        full_message: msg,
                        icon: n.type === 'live' ? 'icon-[tabler--broadcast]' : 'icon-[tabler--bell]',
                        time: n.createdAt ? new Date(n.createdAt).toISOString() : '',
                        user_fullname: actorName,
                        user_picture: pic,
                    };
                });
                let notificationsHtml = '';
                if (mappedNewNotifs.length > 0 && typeof res.renderNovaHtml === 'function') {
                    notificationsHtml = mappedNewNotifs.map((n) => {
                        try {
                            return res.renderNovaHtml('__feeds_notification.tpl', { notification: n });
                        } catch {
                            return '';
                        }
                    }).join('');
                }
                return res.json({
                    notifications_count: unreadNotifs,
                    notifications: notificationsHtml || undefined,
                    notifications_json: mappedNewNotifs.length > 0 ? mappedNewNotifs : undefined,
                    conversations_count: Math.min(unreadMsgs, 99),
                    messages_count: Math.min(unreadMsgs, 99),
                    requests_count: pendingReqs,
                    last_request_id: 0,
                    last_notification_id: latestId,
                    last_message_id: 0,
                });
            }

            case 'search': {
                const q = String(body.query || '').trim();
                if (!q) return res.json({ results: '' });
                const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
                const [users, pages, groups, events] = await Promise.all([
                    User.find({ $or: [{ firstName: re }, { lastName: re }, { username: re }, { bio: re }] }).limit(5).lean(),
                    Page.find({ $or: [{ displayName: re }, { pageName: re }, { slug: re }] }).limit(3).lean(),
                    Group.find({ $or: [{ name: re }, { slug: re }] }).limit(3).lean(),
                    Event.find({ title: re }).limit(3).lean(),
                ]);
                const results = [
                    ...users.map((u) => {
                        const first = u.firstName || u.username || '';
                        const last = u.lastName || '';
                        const fullname = `${first} ${last}`.trim() || u.username;
                        return {
                            type: 'user',
                            user_id: String(u._id),
                            user_name: u.username,
                            user_firstname: first,
                            user_lastname: last,
                            user_fullname: fullname,
                            user_picture: u.avatarUrl || '/images/avatar/placeholder.jpg',
                            user_verified: Boolean(u.isVerifiedBadge),
                            name: fullname,
                            url: `/${u.username}`,
                            picture: u.avatarUrl || '/images/avatar/placeholder.jpg',
                            verified: Boolean(u.isVerifiedBadge),
                        };
                    }),
                    ...pages.map((p) => {
                        const title = p.displayName || p.pageName || p.name || 'Page';
                        const slug = p.slug || String(p._id);
                        return {
                            type: 'page',
                            page_id: String(p._id),
                            page_name: slug,
                            page_title: title,
                            page_picture: p.avatarUrl || '/nova/images/blank/blank_page.png',
                            name: title,
                            url: `/pages/${slug}`,
                            picture: p.avatarUrl || '/nova/images/blank/blank_page.png',
                        };
                    }),
                    ...groups.map((g) => {
                        const slug = g.slug || String(g._id);
                        return {
                            type: 'group',
                            group_id: String(g._id),
                            group_name: slug,
                            group_title: g.name || 'Group',
                            group_picture: g.avatarUrl || '/nova/images/blank/blank_group.png',
                            name: g.name || 'Group',
                            url: `/groups/${slug}`,
                            picture: g.avatarUrl || '/nova/images/blank/blank_group.png',
                        };
                    }),
                    ...events.map((e) => ({
                        type: 'event',
                        event_id: String(e._id),
                        event_title: e.title || 'Event',
                        event_picture: e.coverUrl || '/images/events/01.jpg',
                        name: e.title || 'Event',
                        url: `/events/${e._id}`,
                        picture: e.coverUrl || '/images/events/01.jpg',
                    })),
                ];
                const html = res.renderNovaHtml('ajax.search.tpl', { results, query: q });
                return res.json({ results: html });
            }

            case 'dropdown': {
                if (!viewer) return res.json({ html: '', data: [] });
                const getWhat = String(body.get || 'notifications');

                if (getWhat === 'friend_requests') {
                    const reqDocs = await Connection.find({ recipientId: viewer._id, status: 'pending' })
                        .populate('requesterId', 'firstName lastName username avatarUrl isVerifiedBadge')
                        .sort({ createdAt: -1 })
                        .limit(15)
                        .lean();
                    const friendRequests = reqDocs.filter((r) => r.requesterId).map((r) => ({
                        id: String(r._id),
                        user_id: String(r.requesterId._id),
                        user_name: r.requesterId.username,
                        user_firstname: r.requesterId.firstName || '',
                        user_lastname: r.requesterId.lastName || '',
                        user_fullname: [r.requesterId.firstName, r.requesterId.lastName].filter(Boolean).join(' ') || r.requesterId.username,
                        user_picture: r.requesterId.avatarUrl || '/images/avatar/placeholder.jpg',
                        user_verified: Boolean(r.requesterId.isVerifiedBadge),
                    }));
                    const html = res.renderNovaHtml('_header.friend_requests.tpl', {
                        user: {
                            _logged_in: true,
                            _data: { ...(req.user || {}), user_id: String(viewer._id), friend_requests: friendRequests, user_live_requests_counter: friendRequests.length },
                        },
                    });
                    return res.json({ html, data: friendRequests });
                }

                if (getWhat === 'messages') {
                    const convDocs = await Conversation.find({ 'participants.userId': viewer._id })
                        .populate('participants.userId', 'firstName lastName username avatarUrl lastActiveAt')
                        .sort({ lastMessageAt: -1 })
                        .limit(15)
                        .lean();
                    const conversations = convDocs.map((c) => formatConversation(c, viewer._id));
                    const html = res.renderNovaHtml('_header.messages.tpl', {
                        user: {
                            _logged_in: true,
                            _data: { ...(req.user || {}), user_id: String(viewer._id), conversations, user_live_messages_counter: 0 },
                        },
                    });
                    return res.json({ html, data: conversations });
                }

                const notifs = await Notification.find({ recipientId: viewer._id })
                    .populate('latestActorId', 'firstName lastName username avatarUrl isVerifiedBadge')
                    .sort({ createdAt: -1 })
                    .limit(15)
                    .lean();
                const items = notifs.map((n) => ({
                    notification_id: String(n._id),
                    seen: Boolean(n.isRead),
                    url: n.actionUrl || '/',
                    message: n.message || 'Activity on your account',
                    icon: 'icon-[tabler--bell]',
                    time: n.createdAt ? new Date(n.createdAt).toISOString() : '',
                    user_fullname: n.latestActorId ? `${n.latestActorId.firstName} ${n.latestActorId.lastName}`.trim() : 'Grovia',
                    user_picture: n.latestActorId?.avatarUrl || '/images/avatar/placeholder.jpg',
                    user_verified: Boolean(n.latestActorId?.isVerifiedBadge),
                }));
                const html = res.renderNovaHtml('_header.notifications.tpl', {
                    user: {
                        _logged_in: true,
                        _data: { ...(req.user || {}), user_id: String(viewer._id), notifications: items, user_live_notifications_counter: items.filter((i) => !i.seen).length },
                    },
                });
                return res.json({ html, data: items });
            }

            case 'translate': {
                const nodeType = String(body.node_type || 'post');
                const nodeId = String(body.node_id || body.id || '');
                const field = String(body.field || '');
                const targetLang = req.sngineLangCode || req.viewerLang || 'en_us';

                let textSource = String(body.text || '').trim();
                let titleSource = '';
                let descSource = '';

                if (isOid(nodeId)) {
                    if (nodeType === 'post') {
                        const doc = await Post.findById(nodeId).select('content title').lean();
                        if (doc) {
                            textSource = textSource || doc.content || '';
                            titleSource = doc.title || '';
                        }
                    } else if (nodeType === 'message') {
                        const doc = await Message.findById(nodeId).select('body text').lean();
                        if (doc) textSource = textSource || doc.body || doc.text || '';
                    } else if (nodeType === 'page') {
                        const doc = await Page.findById(nodeId).select('name pageName about description').lean();
                        if (doc) {
                            titleSource = doc.name || doc.pageName || '';
                            descSource = doc.about || doc.description || '';
                        }
                    } else if (nodeType === 'group') {
                        const doc = await Group.findById(nodeId).select('name description').lean();
                        if (doc) {
                            titleSource = doc.name || '';
                            descSource = doc.description || '';
                        }
                    } else if (nodeType === 'event') {
                        const doc = await Event.findById(nodeId).select('title description').lean();
                        if (doc) {
                            titleSource = doc.title || '';
                            descSource = doc.description || '';
                        }
                    } else if (nodeType === 'user') {
                        const doc = await User.findById(nodeId).select('bio headline').lean();
                        if (doc) {
                            descSource = doc.bio || doc.headline || '';
                        }
                    }
                }

                const translations = {};
                let anyTranslated = false;

                if (field === 'title' && titleSource) {
                    const tr = await translateWithGoogle(titleSource, targetLang).catch(() => ({ text: titleSource, translated: false }));
                    translations.title = tr.text || titleSource;
                    anyTranslated = Boolean(tr.translated);
                } else if (field === 'description' && descSource) {
                    const tr = await translateWithGoogle(descSource, targetLang).catch(() => ({ text: descSource, translated: false }));
                    translations.description = tr.text || descSource;
                    anyTranslated = Boolean(tr.translated);
                } else {
                    if (textSource) {
                        const tr = await translateWithGoogle(textSource, targetLang).catch(() => ({ text: textSource, translated: false }));
                        translations.text = tr.text || textSource;
                        if (tr.translated) anyTranslated = true;
                    }
                    if (titleSource) {
                        const trTitle = await translateWithGoogle(titleSource, targetLang).catch(() => ({ text: titleSource, translated: false }));
                        translations.title = trTitle.text || titleSource;
                        if (trTitle.translated) anyTranslated = true;
                    }
                }

                return res.json({
                    success: true,
                    same: !anyTranslated && !Object.keys(translations).length,
                    translations,
                    translation: translations.text || translations.description || translations.title || textSource,
                });
            }

            case 'report': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                if (body.do === 'submit') {
                    await Report.create({
                        reporterId: viewer._id,
                        targetType: body.handle || 'post',
                        targetId: isOid(body.id) ? body.id : undefined,
                        reason: String(body.reason || body.category || 'Abuse / Policy Violation'),
                        details: String(body.reason || ''),
                        status: 'open',
                    });
                    return res.json({ success: true, message: 'Thank you. Your report has been submitted to Grovia moderators.' });
                }
                const modal = res.renderNovaHtml('ajax.report.publisher.tpl', { handle: body.handle || 'post', id: body.id || '', categories: [] });
                return res.json({ modal });
            }

            case 'delete': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                const id = String(body.id || '');
                if (body.handle === 'post' && isOid(id)) await Post.deleteOne({ _id: id, authorId: viewer._id });
                else if (body.handle === 'comment' && isOid(id)) await Comment.deleteOne({ _id: id, authorId: viewer._id });
                return res.json({ ok: true });
            }

            case 'reset': {
                if (viewer && body.reset === 'notifications') {
                    await Notification.updateMany({ recipientId: viewer._id, isRead: false }, { $set: { isRead: true } });
                }
                return res.json({ ok: true });
            }

            default:
                return res.json({ ok: true });
        }
    } catch (err) {
        return res.json({ error: true, message: err.message || 'Data action failed.' });
    }
}

module.exports = { handleDataAjax };
