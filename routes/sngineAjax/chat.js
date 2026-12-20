'use strict';

const { Conversation, Message, User, Page, UserSocialMeta, Reaction } = require('../../models');
const { CHANNELS, triggerEvent } = require('../../config/pusher');
const { translateBiDirectional, heuristicDetectLang, shouldShowMessageTranslator } = require('../../services/translationService');
const { isOid, toSngineUser, getViewerRelations } = require('../../services/sngineCoreService');
const {
    decodeStickersInHtml,
    isStickerOnlyText,
    isEmojiOnlyText,
    formatStickerPreviewText,
    getStickers,
} = require('../../services/stickerService');

function formatMessage(m, viewerId, viewerLang = 'en', stickers = null) {
    const sender = m.senderId && typeof m.senderId === 'object' ? m.senderId : {};
    const senderId = String(sender._id || m.senderId || '');
    const bodyText = m.body || m.text || '';

    const fullName = sender.firstName
        ? `${sender.firstName} ${sender.lastName || ''}`.trim()
        : (sender.username || 'Member');
    const isMine = Boolean(viewerId && senderId === String(viewerId));
    const mediaUrl = String(m.mediaUrl || '').trim();
    const isVideo = Boolean(mediaUrl && /\.(mp4|webm|mov|m4v)(\?|$)/i.test(mediaUrl));
    const isAudio = Boolean(mediaUrl && /\.(mp3|ogg|wav|m4a|opus|aac)(\?|$)/i.test(mediaUrl));
    const renderedHtml = bodyText ? decodeStickersInHtml(bodyText, { stickers }) : '';
    const stickerOnly = Boolean(bodyText && isStickerOnlyText(bodyText));
    const emojiOnly = Boolean(!stickerOnly && bodyText && isEmojiOnlyText(bodyText));
    const canTranslate = Boolean(!stickerOnly && !emojiOnly && bodyText && shouldShowMessageTranslator(m, bodyText, viewerLang));

    return {
        message_id: String(m._id),
        conversation_id: String(m.conversationId),
        user_id: senderId,
        user_name: sender.username || 'member',
        user_fullname: fullName,
        user_picture: sender.avatarUrl || '/images/avatar/placeholder.jpg',
        message: renderedHtml,
        message_orginal: formatStickerPreviewText(bodyText),
        message_orginal_decoded: bodyText,
        message_sticker_only: stickerOnly,
        message_emoji_only: emojiOnly,
        can_translate: canTranslate,
        detected_lang: m.detectedLang || '',
        image: (!isVideo && !isAudio && mediaUrl) ? mediaUrl : '',
        video: isVideo ? mediaUrl : '',
        voice_note: isAudio ? mediaUrl : '',
        gif: '',
        media: (mediaUrl && !isAudio)
            ? {
                items: [{
                    media_id: String(m._id),
                    type: isVideo ? 'video' : 'image',
                    media_type: isVideo ? 'video' : 'image',
                    source: mediaUrl,
                    url: mediaUrl,
                }],
            }
            : null,
        time: m.createdAt ? new Date(m.createdAt).toISOString() : new Date().toISOString(),
        is_mine: isMine,
        seen: Array.isArray(m.readBy) && m.readBy.length > 1,
        reactions_total_count: 0,
        reactions_total_count_formatted: '0',
        reactions: {},
        i_react: false,
        i_reaction: '',
    };
}

function formatConversation(conv, viewerId, messagesList = null, opts = {}) {
    const rawParts = Array.isArray(conv.participants) ? conv.participants : [];
    const participants = rawParts.map((p) => (p && p.userId && typeof p.userId === 'object' ? p.userId : null)).filter(Boolean);
    const others = participants.filter((p) => String(p._id) !== String(viewerId));
    const primary = others[0] || participants[0] || {};
    const pageDoc = conv.pageId && typeof conv.pageId === 'object' && conv.pageId._id ? conv.pageId : null;
    const primaryName = [primary.firstName, primary.lastName].filter(Boolean).join(' ') || primary.username || 'Member';
    const pageName = pageDoc ? (pageDoc.displayName || pageDoc.pageName || pageDoc.slug || 'Page') : '';
    const nameList = pageDoc
        ? pageName
        : (others.map((p) => [p.firstName, p.lastName].filter(Boolean).join(' ') || p.username).filter(Boolean).join(', ') || primaryName);
    const customName = (!pageDoc && conv.title) ? String(conv.title).trim() : '';
    const name = pageDoc ? pageName : (customName || nameList || primaryName);
    const isOnline = Boolean(!pageDoc && primary.lastActiveAt && (Date.now() - new Date(primary.lastActiveAt).getTime()) < 600000);
    const lastSeenDt = primary.lastActiveAt ? new Date(primary.lastActiveAt) : null;
    const lastSeen = (lastSeenDt && !Number.isNaN(lastSeenDt.getTime())) ? lastSeenDt.toISOString() : '';
    const link = pageDoc ? `pages/${pageDoc.slug}` : (primary.username || '');
    const formattedMsgs = Array.isArray(messagesList) ? messagesList : [];
    const lastSeenMsg = formattedMsgs.slice().reverse().find((m) => m.is_mine && m.seen);
    const lastMsgItem = formattedMsgs.length ? formattedMsgs[formattedMsgs.length - 1] : null;
    const fallbackDt = conv.lastMessageAt ? new Date(conv.lastMessageAt) : (conv.updatedAt ? new Date(conv.updatedAt) : (conv.createdAt ? new Date(conv.createdAt) : new Date()));
    const safeFallbackIso = !Number.isNaN(fallbackDt.getTime()) ? fallbackDt.toISOString() : new Date().toISOString();
    const lastTime = (lastMsgItem && lastMsgItem.time) || safeFallbackIso;
    const lastPreviewText = formatStickerPreviewText(conv.lastMessageText || (lastMsgItem ? lastMsgItem.message_orginal_decoded : ''));
    const lastMessageObj = lastMsgItem || {
        message_id: '',
        user_id: conv.lastSenderId ? String(conv.lastSenderId) : '',
        message: lastPreviewText,
        message_orginal: lastPreviewText,
        message_orginal_decoded: lastPreviewText,
        image: '',
        video: '',
        voice_note: '',
        gif: '',
        media: null,
        time: lastTime,
    };
    const isGroup = !pageDoc && (conv.type === 'group' || others.length > 1);
    const isUnread = Boolean(opts.unread);
    const avatarPic = pageDoc
        ? (pageDoc.avatarUrl || '/nova/images/blank/blank_page.png')
        : (isGroup ? '' : (primary.avatarUrl || '/images/avatar/placeholder.jpg'));

    return {
        conversation_id: String(conv._id),
        user_id: primary._id ? String(primary._id) : '',
        page_id: pageDoc ? String(pageDoc._id) : (conv.pageId ? String(conv.pageId) : ''),
        is_page: Boolean(pageDoc),
        type: isGroup ? 'group' : 'direct',
        link,
        name,
        custom_name: customName,
        name_html: link ? `<a href="/${link}">${name}</a>` : name,
        name_list: nameList,
        multiple_recipients: isGroup,
        picture: avatarPic,
        picture_left: others[0]?.avatarUrl || '/images/avatar/placeholder.jpg',
        picture_right: others[1]?.avatarUrl || primary.avatarUrl || '/images/avatar/placeholder.jpg',
        user_online: isOnline,
        user_is_online: isOnline,
        user_last_seen: lastSeen,
        last_message_id: lastMessageObj.message_id || '',
        last_message: lastMessageObj,
        last_message_text: lastPreviewText,
        message: lastPreviewText,
        time: lastTime,
        seen: !isUnread,
        color: conv.color || '#0f6fec',
        pinned_message: opts.pinnedMessage || null,
        last_seen_message_id: lastSeenMsg ? lastSeenMsg.message_id : null,
        seen_name_list: others.map((u) => u.firstName || u.username).join(', '),
        messages: formattedMsgs,
        total_messages: formattedMsgs.length,
        recipients: others.map((u) => ({
            user_id: String(u._id),
            user_name: u.username || '',
            user_firstname: u.firstName || u.username || '',
            user_lastname: u.lastName || '',
            user_fullname: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username || 'Member',
            user_picture: u.avatarUrl || '/images/avatar/placeholder.jpg',
        })),
    };
}

function buildConversationProfile(fmtConv, fmtMsgs, primaryUser, rels = {}) {
    const sharedPhotos = (Array.isArray(fmtMsgs) ? fmtMsgs : [])
        .filter((m) => m && m.image)
        .slice(-9)
        .reverse()
        .map((m) => ({ image: m.image, message_id: m.message_id }));
    if (fmtConv && fmtConv.multiple_recipients) {
        return {
            is_group: true,
            members_count: (fmtConv.recipients ? fmtConv.recipients.length : 0) + 1,
            photos: sharedPhotos.length ? sharedPhotos : null,
            photos_count: sharedPhotos.length,
        };
    }
    if (!primaryUser) return null;
    const mapped = toSngineUser(primaryUser, rels);
    return {
        ...mapped,
        is_group: false,
        photos: sharedPhotos.length ? sharedPhotos : null,
        photos_count: sharedPhotos.length,
    };
}

async function getUnreadConversationSet(convIds, viewerId) {
    if (!viewerId || !Array.isArray(convIds) || !convIds.length) return new Set();
    const unreadIds = await Message.distinct('conversationId', {
        conversationId: { $in: convIds },
        senderId: { $ne: viewerId },
        readBy: { $ne: viewerId },
    }).catch(() => []);
    return new Set(unreadIds.map((id) => String(id)));
}

function parseRecipientIds(raw, fallbackUid) {
    let list = [];
    if (Array.isArray(raw)) {
        list = raw;
    } else if (typeof raw === 'string' && raw.trim()) {
        try {
            const parsed = JSON.parse(raw);
            list = Array.isArray(parsed) ? parsed : [parsed];
        } catch {
            list = raw.split(',');
        }
    }
    if (fallbackUid) list.push(fallbackUid);
    return [...new Set(list.map((x) => (typeof x === 'object' && x ? String(x.id || x.user_id || '') : String(x || '').trim())).filter(isOid))];
}

/**
 * Handles all 9 Sngine includes/ajax/chat/*.php actions:
 * post, messages, conversation, live, actions, call, search, publisher, product.
 */
async function handleChatAjax(req, res) {
    const action = String(req.params.action || '').replace(/\.php$/i, '');
    const body = { ...(req.query || {}), ...(req.body || {}) };
    const viewer = req.user || null;
    if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });

    try {
        switch (action) {
            case 'post': {
                let cid = String(body.conversation_id || '');
                const pageId = String(body.page_id || '');
                const recipients = parseRecipientIds(body.recipients, body.user_id || body.uid);

                let conv = isOid(cid) ? await Conversation.findById(cid) : null;
                if (!conv && isOid(pageId)) {
                    const targetPage = await Page.findById(pageId).select('ownerId displayName pageName slug avatarUrl').lean();
                    if (targetPage && targetPage.ownerId) {
                        const allIds = [...new Set([String(viewer._id), String(targetPage.ownerId)])];
                        conv = await Conversation.findOne({ pageId: targetPage._id, 'participants.userId': { $all: allIds } });
                        if (!conv) {
                            conv = await Conversation.create({
                                type: 'direct',
                                pageId: targetPage._id,
                                title: targetPage.displayName || targetPage.pageName || 'Page Chat',
                                participants: allIds.map((uid) => ({ userId: uid, role: uid === String(targetPage.ownerId) ? 'admin' : 'member' })),
                            });
                        }
                        cid = String(conv._id);
                    }
                }
                if (!conv && recipients.length) {
                    const allIds = [...new Set([String(viewer._id), ...recipients])];
                    if (allIds.length > 2) {
                        conv = await Conversation.create({
                            type: 'group',
                            title: String(body.title || body.name || '').trim().slice(0, 128),
                            participants: allIds.map((uid) => ({ userId: uid, role: uid === String(viewer._id) ? 'admin' : 'member' })),
                        });
                    } else {
                        conv = await Conversation.findOne({ pageId: null, type: 'direct', 'participants.userId': { $all: allIds }, participants: { $size: allIds.length } });
                        if (!conv) {
                            conv = await Conversation.create({
                                type: 'direct',
                                participants: allIds.map((uid) => ({ userId: uid, role: uid === String(viewer._id) ? 'admin' : 'member' })),
                            });
                        }
                    }
                    cid = String(conv._id);
                }
                if (!conv) return res.json({ error: true, message: 'Select a recipient to start a conversation.' });

                const text = String(body.message || '').trim();
                const photoObj = typeof body.photo === 'string' && body.photo.trim()
                    ? (() => { try { return JSON.parse(body.photo); } catch { return { source: body.photo }; } })()
                    : body.photo;
                const photosObj = typeof body.photos === 'string' && body.photos.trim()
                    ? (() => { try { return JSON.parse(body.photos); } catch { return null; } })()
                    : body.photos;
                let mediaUrl = photoObj && photoObj.source ? photoObj.source : '';
                if (!mediaUrl && photosObj && typeof photosObj === 'object') {
                    const first = Object.values(photosObj)[0];
                    mediaUrl = typeof first === 'string' ? first : (first && first.source ? first.source : '');
                }
                if (!text && !mediaUrl) return res.json({ error: true, message: 'Message cannot be empty.' });

                const fallbackLang = text ? (heuristicDetectLang(text) || 'en') : 'en';
                const tr = text ? await translateBiDirectional(text).catch(() => ({ detectedLang: fallbackLang, translations: {} })) : { detectedLang: 'en', translations: {} };
                const msg = await Message.create({
                    conversationId: conv._id,
                    senderId: viewer._id,
                    body: text,
                    mediaUrl,
                    detectedLang: tr.detectedLang || 'en',
                    translations: tr.translations || {},
                    readBy: [viewer._id],
                });

                conv.lastMessageText = formatStickerPreviewText(text) || '[Attachment]';
                conv.lastMessageAt = new Date();
                conv.lastSenderId = viewer._id;
                await conv.save();

                // Broadcast over Pusher Channels for real-time delivery
                const payload = {
                    conversationId: cid,
                    messageId: String(msg._id),
                    senderId: String(viewer._id),
                    senderName: `${viewer.firstName || ''} ${viewer.lastName || ''}`.trim() || viewer.username,
                    senderAvatar: viewer.avatarUrl || '/images/avatar/placeholder.jpg',
                    body: text,
                    mediaUrl,
                    createdAt: msg.createdAt.toISOString(),
                };
                if (typeof triggerEvent === 'function') {
                    await triggerEvent(CHANNELS.conversation(cid), 'message:new', payload).catch(() => {});
                    for (const p of conv.participants || []) {
                        const pid = String(p.userId || p);
                        if (pid !== String(viewer._id)) {
                            await triggerEvent(CHANNELS.user(pid), 'message:notify', payload).catch(() => {});
                        }
                    }
                }

                const [populatedConv, populatedMsg, stickers] = await Promise.all([
                    Conversation.findById(conv._id)
                        .populate('participants.userId', 'firstName lastName username avatarUrl lastActiveAt')
                        .populate('pageId', 'displayName pageName slug avatarUrl')
                        .lean(),
                    Message.findById(msg._id).populate('senderId', 'firstName lastName username avatarUrl').lean(),
                    getStickers(),
                ]);
                const fmtMsg = formatMessage(populatedMsg, viewer._id, req.viewerLang || 'en', stickers);
                const fmtConv = formatConversation(populatedConv, viewer._id, [fmtMsg]);
                const msgHtml = res.renderNovaHtml('__feeds_message.tpl', { message: fmtMsg, conversation: fmtConv, is_me: true });

                return res.json({
                    conversation_id: cid,
                    conversation: fmtConv,
                    user_id: fmtConv.user_id,
                    page_id: fmtConv.page_id || '',
                    name: fmtConv.name,
                    name_list: fmtConv.name_list,
                    multiple_recipients: fmtConv.multiple_recipients,
                    link: fmtConv.link,
                    picture: fmtConv.picture,
                    picture_left: fmtConv.multiple_recipients ? fmtConv.picture_left : '',
                    picture_right: fmtConv.multiple_recipients ? fmtConv.picture_right : '',
                    last_message_id: String(msg._id),
                    last_message_html: msgHtml,
                    last_message: fmtMsg,
                    message: fmtMsg,
                });
            }

            case 'messages': {
                let cid = String(body.conversation_id || body.id || '');
                const targetUid = String(body.user_id || body.uid || '');
                const targetPageId = String(body.page_id || '');
                let conv = isOid(cid)
                    ? await Conversation.findById(cid)
                        .populate('participants.userId', 'firstName lastName username avatarUrl lastActiveAt')
                        .populate('pageId', 'displayName pageName slug avatarUrl')
                        .lean()
                    : null;

                if (!conv && isOid(targetPageId)) {
                    conv = await Conversation.findOne({ pageId: targetPageId, 'participants.userId': viewer._id })
                        .populate('participants.userId', 'firstName lastName username avatarUrl lastActiveAt')
                        .populate('pageId', 'displayName pageName slug avatarUrl')
                        .lean();
                    if (conv) cid = String(conv._id);
                }

                if (!conv && isOid(targetUid)) {
                    const allIds = [...new Set([String(viewer._id), targetUid])];
                    conv = await Conversation.findOne({ pageId: null, 'participants.userId': { $all: allIds }, participants: { $size: allIds.length } })
                        .populate('participants.userId', 'firstName lastName username avatarUrl lastActiveAt')
                        .populate('pageId', 'displayName pageName slug avatarUrl')
                        .lean();
                    if (conv) cid = String(conv._id);
                }

                if (!conv) {
                    const emptyHtml = '<ul class="m-0 flex list-none flex-col gap-3 p-0"></ul>';
                    if (isOid(targetPageId)) {
                        const targetPage = await Page.findById(targetPageId).select('displayName pageName slug avatarUrl').lean();
                        return res.json({
                            conversation_id: '',
                            page_id: targetPageId,
                            messages: emptyHtml,
                            color: '#0f6fec',
                            user_online: false,
                            picture: targetPage?.avatarUrl || '/nova/images/blank/blank_page.png',
                        });
                    }
                    const targetUser = isOid(targetUid) ? await User.findById(targetUid).select('firstName lastName username avatarUrl lastActiveAt').lean() : null;
                    return res.json({
                        conversation_id: '',
                        messages: emptyHtml,
                        color: '#0f6fec',
                        user_online: Boolean(targetUser?.lastActiveAt && (Date.now() - new Date(targetUser.lastActiveAt).getTime()) < 600000),
                        picture: targetUser?.avatarUrl || '/images/avatar/placeholder.jpg',
                    });
                }

                const msgs = await Message.find({ conversationId: conv._id })
                    .populate('senderId', 'firstName lastName username avatarUrl')
                    .sort({ createdAt: 1 })
                    .limit(80)
                    .lean();
                await Message.updateMany({ conversationId: conv._id, readBy: { $ne: viewer._id } }, { $addToSet: { readBy: viewer._id } }).catch(() => {});
                const stickers = await getStickers();
                const fmtMsgs = msgs.map((m) => formatMessage(m, viewer._id, req.viewerLang || 'en', stickers));
                const fmtConv = formatConversation(conv, viewer._id, fmtMsgs);
                const messagesHtml = res.renderNovaHtml('ajax.chat.conversation.messages.tpl', { conversation: fmtConv });

                return res.json({
                    conversation_id: String(conv._id),
                    conversation: fmtConv,
                    messages: messagesHtml,
                    color: fmtConv.color,
                    user_online: fmtConv.user_is_online,
                    picture: fmtConv.picture,
                    picture_left: fmtConv.multiple_recipients ? fmtConv.picture_left : '',
                    picture_right: fmtConv.multiple_recipients ? fmtConv.picture_right : '',
                });
            }

            case 'conversation': {
                const doAct = String(body.do || 'get');
                if (doAct === 'check') {
                    const pageId = String(body.page_id || '');
                    if (isOid(pageId)) {
                        const existing = await Conversation.findOne({ pageId, 'participants.userId': viewer._id }).select('_id').lean();
                        return res.json({ conversation_id: existing ? String(existing._id) : '' });
                    }
                    const uid = String(body.uid || body.user_id || '');
                    if (isOid(uid)) {
                        const allIds = [...new Set([String(viewer._id), uid])];
                        const existing = await Conversation.findOne({ pageId: null, type: 'direct', 'participants.userId': { $all: allIds }, participants: { $size: allIds.length } }).select('_id').lean();
                        return res.json({ conversation_id: existing ? String(existing._id) : '' });
                    }
                    return res.json({ conversation_id: '' });
                }

                const cid = String(body.conversation_id || body.id || '');
                if (!isOid(cid)) return res.json({ conversation: null, conversation_html: '', messages: [] });
                const conv = await Conversation.findById(cid)
                    .populate('participants.userId', 'firstName lastName username avatarUrl lastActiveAt')
                    .populate('pageId', 'displayName pageName slug avatarUrl')
                    .populate({ path: 'pinnedMessageId', populate: { path: 'senderId', select: 'firstName lastName username avatarUrl' } })
                    .lean();
                if (!conv) return res.json({ conversation: null, conversation_html: '', messages: [] });

                if (doAct === 'group') {
                    const isMember = (conv.participants || []).some((p) => String(p.userId?._id || p.userId) === String(viewer._id));
                    if (!isMember) return res.json({ error: true, message: 'You are not a member of this group conversation.' });
                    const fmtConv = formatConversation(conv, viewer._id);
                    const template = res.renderNovaHtml('ajax.chat.group.tpl', { conversation: fmtConv });
                    return res.json({
                        template,
                        modal: template,
                        callback: 'modal_content(response.template, true);',
                    });
                }

                const msgs = await Message.find({ conversationId: cid })
                    .populate('senderId', 'firstName lastName username avatarUrl')
                    .sort({ createdAt: 1 })
                    .limit(80)
                    .lean();
                await Message.updateMany({ conversationId: cid, readBy: { $ne: viewer._id } }, { $addToSet: { readBy: viewer._id } }).catch(() => {});
                const stickers = await getStickers();
                const fmtMsgs = msgs.map((m) => formatMessage(m, viewer._id, req.viewerLang || 'en', stickers));
                const pinnedFmt = conv.pinnedMessageId && conv.pinnedMessageId._id
                    ? formatMessage(conv.pinnedMessageId, viewer._id, req.viewerLang || 'en', stickers)
                    : null;
                const fmtConv = formatConversation(conv, viewer._id, fmtMsgs, { pinnedMessage: pinnedFmt });
                const primaryUser = fmtConv.user_id && isOid(fmtConv.user_id)
                    ? await User.findById(fmtConv.user_id).lean()
                    : null;
                const rels = await getViewerRelations(String(viewer._id));
                const conversation_profile = buildConversationProfile(fmtConv, fmtMsgs, primaryUser, rels);
                const conversation_html = res.renderNovaHtml('ajax.chat.conversation.tpl', {
                    conversation: fmtConv,
                    conversation_profile,
                });

                return res.json({
                    conversation: fmtConv,
                    conversation_html,
                    messages: fmtMsgs,
                });
            }

            case 'live': {
                const cid = String(body.conversation_id || '');
                if (body.typing && isOid(cid) && typeof triggerEvent === 'function') {
                    await triggerEvent(CHANNELS.conversation(cid), 'typing', {
                        userId: String(viewer._id),
                        name: viewer.firstName,
                        isTyping: body.typing === 'true' || body.typing === '1',
                    }).catch(() => {});
                }
                const [convs, contacts] = await Promise.all([
                    Conversation.find({ 'participants.userId': viewer._id })
                        .populate('participants.userId', 'firstName lastName username avatarUrl lastActiveAt')
                        .populate('pageId', 'displayName pageName slug avatarUrl')
                        .sort({ lastMessageAt: -1 })
                        .limit(20)
                        .lean(),
                    User.find({ _id: { $ne: viewer._id }, status: 'active' })
                        .sort({ lastActiveAt: -1 })
                        .limit(20)
                        .lean(),
                ]);
                const sidebar_friends = contacts.map((u) => toSngineUser(u));
                const sidebarHtml = res.renderNovaHtml('ajax.chat.master.sidebar.tpl', { sidebar_friends });
                // Check for incoming ringing calls in the last 45 seconds
                let incomingCall = null;
                const ringingSince = new Date(Date.now() - 45000);
                const ringingDoc = await UserSocialMeta.findOne({
                    metaType: 'call_log',
                    targetUserId: viewer._id,
                    status: 'ringing',
                    createdAt: { $gte: ringingSince },
                }).sort({ createdAt: -1 }).lean().catch(() => null);
                if (ringingDoc) {
                    const callerDoc = await User.findById(ringingDoc.userId).select('firstName lastName username avatarUrl').lean().catch(() => null);
                    incomingCall = {
                        call_id: String(ringingDoc._id),
                        room: ringingDoc.code || '',
                        type: ringingDoc.title === 'audio' ? 'audio' : 'video',
                        is_video_call: ringingDoc.title === 'audio' ? '0' : '1',
                        is_audio_call: ringingDoc.title === 'audio' ? '1' : '0',
                        from_user_id: String(ringingDoc.userId),
                        to_user_id: String(viewer._id),
                        caller_name: callerDoc ? ([callerDoc.firstName, callerDoc.lastName].filter(Boolean).join(' ') || callerDoc.username) : 'Grovia Member',
                        caller_picture: callerDoc?.avatarUrl || '/images/avatar/placeholder.jpg',
                    };
                }
                return res.json({
                    master: {
                        chat_enabled: '1',
                        sidebar: sidebarHtml,
                    },
                    conversations: convs.map((c) => formatConversation(c, viewer._id)),
                    call: incomingCall,
                });
            }

            case 'actions': {
                const doAct = String(body.do || '');
                const cid = String(body.conversation_id || body.id || '');
                const loadPopulatedConv = async (convId) => {
                    if (!isOid(convId)) return null;
                    return Conversation.findById(convId)
                        .populate('participants.userId', 'firstName lastName username avatarUrl lastActiveAt')
                        .populate('pageId', 'displayName pageName slug avatarUrl')
                        .populate({ path: 'pinnedMessageId', populate: { path: 'senderId', select: 'firstName lastName username avatarUrl' } })
                        .lean();
                };

                if (doAct === 'rename' && isOid(cid)) {
                    const convDoc = await Conversation.findOne({ _id: cid, 'participants.userId': viewer._id });
                    if (!convDoc) return res.json({ error: true, message: 'Conversation not found.' });
                    convDoc.title = String(body.name || '').trim().slice(0, 128);
                    await convDoc.save();
                    const pop = await loadPopulatedConv(cid);
                    return res.json({ ok: true, conversation_id: cid, conversation: pop ? formatConversation(pop, viewer._id) : null });
                }

                if (doAct === 'add' && isOid(cid) && isOid(body.user_id)) {
                    const targetUid = String(body.user_id);
                    const convDoc = await Conversation.findOne({ _id: cid, 'participants.userId': viewer._id });
                    if (!convDoc) return res.json({ error: true, message: 'Conversation not found.' });
                    const alreadyIn = (convDoc.participants || []).some((p) => String(p.userId) === targetUid);
                    if (!alreadyIn) {
                        convDoc.participants.push({ userId: targetUid, role: 'member' });
                        if (convDoc.participants.length > 2) convDoc.type = 'group';
                        await convDoc.save();
                    }
                    const pop = await loadPopulatedConv(cid);
                    return res.json({
                        ok: true,
                        conversation_id: cid,
                        added_user_id: targetUid,
                        conversation: pop ? formatConversation(pop, viewer._id) : null,
                    });
                }

                if ((doAct === 'remove' || doAct === 'leave') && isOid(cid)) {
                    const targetUid = doAct === 'leave' ? String(viewer._id) : String(body.user_id || viewer._id);
                    if (!isOid(targetUid)) return res.json({ error: true, message: 'Invalid member ID.' });
                    const convDoc = await Conversation.findOne({ _id: cid, 'participants.userId': viewer._id });
                    if (!convDoc) return res.json({ error: true, message: 'Conversation not found.' });
                    convDoc.participants = (convDoc.participants || []).filter((p) => String(p.userId) !== targetUid);
                    if (convDoc.participants.length === 0) {
                        await Conversation.deleteOne({ _id: cid });
                        return res.json({ ok: true, conversation_id: cid, removed_user_id: targetUid, conversation: null });
                    }
                    if (convDoc.participants.length <= 2) {
                        convDoc.type = 'direct';
                    }
                    await convDoc.save();
                    const pop = await loadPopulatedConv(cid);
                    return res.json({
                        ok: true,
                        conversation_id: cid,
                        removed_user_id: targetUid,
                        conversation: pop ? formatConversation(pop, viewer._id) : null,
                    });
                }

                if (doAct === 'pin' && isOid(body.message_id || body.id)) {
                    const mid = String(body.message_id || body.id);
                    const msgDoc = await Message.findById(mid).populate('senderId', 'firstName lastName username avatarUrl').lean();
                    if (!msgDoc) return res.json({ error: true, message: 'Message not found.' });
                    await Conversation.updateOne({ _id: msgDoc.conversationId, 'participants.userId': viewer._id }, { $set: { pinnedMessageId: msgDoc._id } });
                    const pop = await loadPopulatedConv(msgDoc.conversationId);
                    const stickers = await getStickers();
                    const pinnedFmt = formatMessage(msgDoc, viewer._id, req.viewerLang || 'en', stickers);
                    const fmtConv = pop ? formatConversation(pop, viewer._id, null, { pinnedMessage: pinnedFmt }) : null;
                    const pin_html = fmtConv ? res.renderNovaHtml('__chat_pin.tpl', { conversation: fmtConv }) : '';
                    return res.json({ ok: true, conversation: fmtConv, pin_html });
                }

                if (doAct === 'unpin' && isOid(cid)) {
                    await Conversation.updateOne({ _id: cid, 'participants.userId': viewer._id }, { $set: { pinnedMessageId: null } });
                    const pop = await loadPopulatedConv(cid);
                    const fmtConv = pop ? formatConversation(pop, viewer._id) : null;
                    return res.json({ ok: true, conversation: fmtConv, pin_html: '' });
                }

                if (doAct === 'seen') {
                    const idsRaw = Array.isArray(body.ids) ? body.ids : String(body.ids || '').split(',');
                    const validIds = idsRaw.map((x) => String(x || '').trim()).filter(isOid);
                    if (validIds.length) {
                        await Message.updateMany({ conversationId: { $in: validIds }, readBy: { $ne: viewer._id } }, { $addToSet: { readBy: viewer._id } }).catch(() => {});
                    }
                    return res.json({ ok: true });
                }

                if (doAct === 'typing' && isOid(cid)) {
                    if (typeof triggerEvent === 'function') {
                        await triggerEvent(CHANNELS.conversation(cid), 'typing', {
                            userId: String(viewer._id),
                            name: viewer.firstName || viewer.username,
                            isTyping: body.is_typing === 'true' || body.is_typing === '1' || body.is_typing === true,
                        }).catch(() => {});
                    }
                    return res.json({ ok: true });
                }

                if (doAct === 'color' && isOid(cid) && body.color) {
                    await Conversation.updateOne({ _id: cid, 'participants.userId': viewer._id }, { $set: { color: String(body.color) } }).catch(() => {});
                    return res.json({ ok: true });
                }
                if (doAct === 'delete_message' && isOid(body.id || body.message_id)) {
                    const mid = String(body.id || body.message_id);
                    await Message.deleteOne({ _id: mid, senderId: viewer._id });
                    return res.json({ ok: true, message_id: mid });
                }
                if ((doAct === 'react_message' || doAct === 'unreact_message') && isOid(body.id || body.message_id)) {
                    const mid = String(body.id || body.message_id);
                    const rx = String(body.reaction || 'like');
                    if (doAct === 'unreact_message') {
                        await Reaction.deleteOne({ userId: viewer._id, targetType: 'message', targetId: mid });
                    } else {
                        await Reaction.findOneAndUpdate(
                            { userId: viewer._id, targetType: 'message', targetId: mid },
                            { $set: { type: ['like', 'love', 'haha', 'yay', 'wow', 'sad', 'angry'].includes(rx) ? rx : 'like' } },
                            { upsert: true }
                        );
                    }
                    const rxDocs = await Reaction.find({ targetType: 'message', targetId: mid }).select('type').lean();
                    const reactions = {};
                    for (const r of rxDocs) reactions[r.type] = (reactions[r.type] || 0) + 1;
                    return res.json({ ok: true, reactions, reactions_total_count: rxDocs.length });
                }
                if (isOid(cid)) {
                    if (doAct === 'delete') {
                        await Conversation.updateOne({ _id: cid, 'participants.userId': viewer._id }, { $set: { 'participants.$.isDeletedForUser': true } });
                    } else if (doAct === 'mute') {
                        await Conversation.updateOne({ _id: cid, 'participants.userId': viewer._id }, { $set: { 'participants.$.isMuted': true } });
                    } else if (doAct === 'archive') {
                        await Conversation.updateOne({ _id: cid, 'participants.userId': viewer._id }, { $set: { 'participants.$.isArchived': true } });
                    }
                }
                return res.json({ ok: true });
            }

            case 'call': {
                const doAct = String(body.do || '');
                const callType = String(body.type || 'video') === 'audio' ? 'audio' : 'video';
                const targetId = String(body.id || body.user_id || body.conversation_id || '');
                const callerName = `${viewer.firstName || ''} ${viewer.lastName || ''}`.trim() || viewer.username || 'Grovia Member';
                const callerAvatar = viewer.avatarUrl || '/images/avatar/placeholder.jpg';

                const serializeCall = (doc) => ({
                    call_id: String(doc._id),
                    room: doc.code || `grovia-call-${String(doc._id)}`,
                    type: doc.title === 'audio' ? 'audio' : 'video',
                    is_video_call: doc.title === 'audio' ? '0' : '1',
                    is_audio_call: doc.title === 'audio' ? '1' : '0',
                    from_user_id: String(doc.userId),
                    to_user_id: doc.targetUserId ? String(doc.targetUserId) : '',
                    from_user_token: doc.code || String(doc._id),
                    to_user_token: doc.code || String(doc._id),
                    status: doc.status || 'ringing',
                });

                if (doAct === 'create_call' && isOid(targetId)) {
                    const roomId = `grovia-call-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
                    const doc = await UserSocialMeta.create({
                        metaType: 'call_log',
                        userId: viewer._id,
                        targetUserId: targetId,
                        title: callType,
                        code: roomId,
                        status: 'ringing',
                        meta: { signals: [], updatedAt: new Date().toISOString() },
                    });
                    const payload = serializeCall(doc);
                    if (typeof triggerEvent === 'function') {
                        await triggerEvent(CHANNELS.user(targetId), 'call:incoming', {
                            ...payload,
                            roomId,
                            callType,
                            callerId: String(viewer._id),
                            callerName,
                            callerAvatar,
                        }).catch(() => {});
                    }
                    return res.json({ ok: true, call: payload, call_id: payload.call_id, room: roomId, type: callType });
                }

                if (doAct === 'check_calling_response' && isOid(targetId)) {
                    const doc = await UserSocialMeta.findById(targetId).lean();
                    if (!doc) return res.json({ call: 'declined' });
                    if (doc.status === 'answered') {
                        return res.json({ call: serializeCall(doc) });
                    }
                    if (['declined', 'canceled', 'ended'].includes(doc.status)) {
                        return res.json({ call: 'declined' });
                    }
                    return res.json({ call: 'no_answer' });
                }

                if (doAct === 'answer_call' && isOid(targetId)) {
                    const doc = await UserSocialMeta.findByIdAndUpdate(
                        targetId,
                        { $set: { status: 'answered', 'meta.answeredAt': new Date().toISOString() } },
                        { new: true }
                    ).lean();
                    if (!doc) return res.json({ error: true, message: 'Call not found.' });
                    const payload = serializeCall(doc);
                    if (typeof triggerEvent === 'function' && doc.userId) {
                        await triggerEvent(CHANNELS.user(String(doc.userId)), 'call:answered', payload).catch(() => {});
                    }
                    return res.json({ ok: true, call: payload });
                }

                if (doAct === 'update_call' && isOid(targetId)) {
                    const doc = await UserSocialMeta.findById(targetId).lean();
                    if (!doc || ['declined', 'canceled', 'ended'].includes(doc.status)) {
                        return res.json({ ok: true, ended: true });
                    }
                    await UserSocialMeta.updateOne({ _id: targetId }, { $set: { 'meta.updatedAt': new Date().toISOString() } }).catch(() => {});
                    return res.json({ ok: true, status: doc.status });
                }

                if (doAct === 'signal' && isOid(targetId)) {
                    const doc = await UserSocialMeta.findById(targetId).lean();
                    if (!doc) return res.json({ ok: false });
                    const peerId = String(doc.userId) === String(viewer._id)
                        ? String(doc.targetUserId || '')
                        : String(doc.userId || '');
                    const signalEntry = {
                        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                        from: String(viewer._id),
                        kind: String(body.kind || 'ice'),
                        data: body.data || '',
                        at: Date.now(),
                    };
                    await UserSocialMeta.updateOne(
                        { _id: targetId },
                        { $push: { 'meta.signals': { $each: [signalEntry], $slice: -60 } } }
                    ).catch(() => {});
                    if (typeof triggerEvent === 'function' && isOid(peerId)) {
                        await triggerEvent(CHANNELS.user(peerId), 'call:signal', {
                            call_id: String(doc._id),
                            ...signalEntry,
                        }).catch(() => {});
                    }
                    return res.json({ ok: true });
                }

                if (doAct === 'poll_signals' && isOid(targetId)) {
                    const doc = await UserSocialMeta.findById(targetId).lean();
                    if (!doc) return res.json({ ok: true, ended: true, signals: [] });
                    const since = Number(body.since || 0);
                    const allSignals = Array.isArray(doc.meta?.signals) ? doc.meta.signals : [];
                    const signals = allSignals.filter((s) => String(s.from) !== String(viewer._id) && Number(s.at || 0) > since);
                    return res.json({
                        ok: true,
                        ended: ['declined', 'canceled', 'ended'].includes(doc.status),
                        signals,
                    });
                }

                if (['cancel_call', 'decline_call', 'end_call'].includes(doAct)) {
                    const nextStatus = doAct === 'decline_call' ? 'declined' : (doAct === 'cancel_call' ? 'canceled' : 'ended');
                    let doc = null;
                    if (isOid(targetId)) {
                        doc = await UserSocialMeta.findByIdAndUpdate(
                            targetId,
                            { $set: { status: nextStatus, 'meta.endedAt': new Date().toISOString() } },
                            { new: true }
                        ).lean().catch(() => null);
                    }
                    const peerId = doc
                        ? (String(doc.userId) === String(viewer._id) ? String(doc.targetUserId || '') : String(doc.userId || ''))
                        : (isOid(targetId) ? targetId : '');
                    if (typeof triggerEvent === 'function' && isOid(peerId)) {
                        await triggerEvent(CHANNELS.user(peerId), 'call:ended', {
                            by: String(viewer._id),
                            call_id: doc ? String(doc._id) : targetId,
                            status: nextStatus,
                        }).catch(() => {});
                    }
                    return res.json({ ok: true, ended: true });
                }
                return res.json({ ok: true });
            }

            case 'search': {
                const q = String(body.query || '').trim();
                const filterMode = String(body.filter || 'all').toLowerCase();
                const re = q ? new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;
                const convDocs = await Conversation.find({
                    'participants.userId': viewer._id,
                    'participants': { $elemMatch: { userId: viewer._id, isDeletedForUser: { $ne: true } } },
                })
                    .populate('participants.userId', 'firstName lastName username avatarUrl lastActiveAt')
                    .sort({ lastMessageAt: -1 })
                    .limit(50)
                    .lean();
                const unreadSet = await getUnreadConversationSet(convDocs.map((c) => c._id), viewer._id);
                const conversations = convDocs
                    .map((c) => formatConversation(c, viewer._id, null, { unread: unreadSet.has(String(c._id)) }))
                    .filter((c) => {
                        if (filterMode === 'unread' && c.seen) return false;
                        if (filterMode === 'groups' && !c.multiple_recipients) return false;
                        if (re && !re.test(c.name) && !re.test(c.last_message_text || '')) return false;
                        return true;
                    });
                const html = res.renderNovaHtml('ajax.chat.search.tpl', {
                    conversations: conversations.length ? conversations : null,
                    query: q,
                    filter: filterMode,
                    active_cid: body.active_cid || '',
                    has_more: false,
                });
                return res.json({ html, conversations });
            }

            case 'publisher':
            case 'product':
                return res.json({ ok: true });

            default:
                return res.json({ ok: true });
        }
    } catch (err) {
        return res.json({ error: true, message: err.message || 'Chat action failed.' });
    }
}

module.exports = { handleChatAjax, formatConversation, formatMessage, buildConversationProfile, getUnreadConversationSet };
