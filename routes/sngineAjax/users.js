'use strict';

const bcrypt = require('bcryptjs');
const {
    User,
    Follow,
    Connection,
    Notification,
    SessionActivity,
    PayoutRequest,
    MarketProduct,
    Gift,
    Merit,
    SpamControl,
    UserSocialMeta,
    Page,
    Group,
    GroupMember,
    Event,
    EventRsvp,
    CelebrationWish,
    SystemCatalog,
} = require('../../models');
const { isOid, toSngineUser, getViewerRelations } = require('../../services/sngineCoreService');
const { hasMinRole } = require('../../config/permissions');

const USER_SETTINGS_SEARCH_INDEX = [
    { title: 'Account Settings', url: '/settings/account', keywords: 'username email password' },
    { title: 'Edit Profile', url: '/settings/profile', keywords: 'name bio work education location social' },
    { title: 'Security & Password', url: '/settings/security/password', keywords: '2fa sessions password' },
    { title: 'Privacy', url: '/settings/privacy', keywords: 'lock profile birthday search indexing' },
    { title: 'Notifications', url: '/settings/notifications', keywords: 'alerts email sound push' },
    { title: 'Blocking', url: '/settings/blocking', keywords: 'blocked users unblock' },
    { title: 'Membership & Pro', url: '/settings/membership', keywords: 'pro verified package' },
    { title: 'Monetization', url: '/settings/monetization', keywords: 'subscriptions plans earnings' },
    { title: 'Wallet & Payouts', url: '/wallet', keywords: 'paystack balance withdraw' },
    { title: 'Verification Badge', url: '/settings/verification', keywords: 'blue tick verified' },
    { title: 'Affiliates', url: '/settings/affiliates', keywords: 'referral link earn' },
    { title: 'Points', url: '/settings/points', keywords: 'rewards points' },
    { title: 'Addresses', url: '/settings/addresses', keywords: 'shipping address' },
    { title: 'Invitations', url: '/settings/invitations', keywords: 'invite code' },
    { title: 'Your Information', url: '/settings/information', keywords: 'download export data' },
    { title: 'Delete Account', url: '/settings/delete', keywords: 'close delete account' },
];

/**
 * Handles all 34 Sngine includes/ajax/users/*.php actions:
 * connect, settings, settings_search_index, image_change, image_crop, image_delete,
 * image_position, popover, autocomplete, mentions, tagify, search, notifications,
 * mutual_friends, birthdays, gifts, merits, addresses, invitations, orders, shopping,
 * shortcuts, session, switch, login_as, verify, withdraw, information, delete,
 * location, photos, push_notifications, spam_appeal, started.
 */
async function handleUsersAjax(req, res) {
    const action = String(req.params.action || '').replace(/\.php$/i, '');
    const body = { ...(req.query || {}), ...(req.body || {}) };
    const viewer = req.user || null;

    try {
        switch (action) {
            case 'connect': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                const doAct = String(body.do || '');
                const id = String(body.id || body.uid || '');
                if (!isOid(id)) return res.json({ error: true, message: 'Invalid target ID.' });

                if (doAct === 'follow') {
                    if (String(viewer._id) !== id) {
                        const existing = await Follow.findOne({ followerId: viewer._id, targetType: 'user', targetId: id });
                        if (!existing) {
                            await Follow.create({ followerId: viewer._id, targetType: 'user', targetId: id });
                            await User.updateOne({ _id: viewer._id }, { $inc: { followingCount: 1 } });
                            await User.updateOne({ _id: id }, { $inc: { followersCount: 1 } });
                            await Notification.create({
                                recipientId: id,
                                latestActorId: viewer._id,
                                actorIds: [viewer._id],
                                type: 'follow',
                                message: `${viewer.firstName} started following you`,
                                actionUrl: `/${viewer.username}`,
                            }).catch(() => {});
                        }
                    }
                    return res.json({ ok: true, following: true });
                }

                if (doAct === 'unfollow') {
                    const targetUser = await User.findById(id).select('role isFounder').lean();
                    const allowUnfollowAdmin = Boolean(req.platformConfig && req.platformConfig.allowUnfollowAdmin);
                    if (targetUser && (targetUser.isFounder || targetUser.role === 'super_admin' || targetUser.role === 'admin') && !allowUnfollowAdmin) {
                        return res.json({
                            error: true,
                            message: 'Following the Grovia Founder/Admin cannot be removed.',
                            callback: 'modal("#modal-message", { title: "Notice", message: "Following the Grovia Founder/Admin cannot be removed." });',
                        });
                    }
                    const deleted = await Follow.deleteOne({ followerId: viewer._id, targetType: 'user', targetId: id });
                    if (deleted.deletedCount > 0) {
                        await User.updateOne({ _id: viewer._id, followingCount: { $gt: 0 } }, { $inc: { followingCount: -1 } });
                        await User.updateOne({ _id: id, followersCount: { $gt: 0 } }, { $inc: { followersCount: -1 } });
                    }
                    return res.json({ ok: true, following: false });
                }

                if (doAct === 'friend-add') {
                    if (String(viewer._id) === id) return res.json({ ok: true });
                    const existingConn = await Connection.findOne({
                        $or: [
                            { requesterId: viewer._id, recipientId: id },
                            { requesterId: id, recipientId: viewer._id },
                        ],
                    });
                    if (!existingConn) {
                        await Connection.create({ requesterId: viewer._id, recipientId: id, status: 'pending' });
                        await Notification.create({
                            recipientId: id,
                            latestActorId: viewer._id,
                            actorIds: [viewer._id],
                            type: 'friend_request',
                            message: `${viewer.firstName || viewer.username} sent you a friend request`,
                            actionUrl: '/people/friend_requests',
                        }).catch(() => {});
                    }
                    // Auto-follow when adding friend (Sngine parity)
                    const hasFollow = await Follow.findOne({ followerId: viewer._id, targetType: 'user', targetId: id });
                    if (!hasFollow) {
                        await Follow.create({ followerId: viewer._id, targetType: 'user', targetId: id }).catch(() => {});
                        await User.updateOne({ _id: viewer._id }, { $inc: { followingCount: 1 } }).catch(() => {});
                        await User.updateOne({ _id: id }, { $inc: { followersCount: 1 } }).catch(() => {});
                    }
                    return res.json({ ok: true, status: 'pending' });
                }
                if (doAct === 'friend-accept') {
                    const updated = await Connection.findOneAndUpdate(
                        { requesterId: id, recipientId: viewer._id, status: 'pending' },
                        { $set: { status: 'accepted' } },
                        { new: true }
                    );
                    if (updated) {
                        await User.updateMany({ _id: { $in: [viewer._id, id] } }, { $inc: { connectionsCount: 1 } }).catch(() => {});
                        // Mutual follow
                        const hasFollow = await Follow.findOne({ followerId: viewer._id, targetType: 'user', targetId: id });
                        if (!hasFollow) {
                            await Follow.create({ followerId: viewer._id, targetType: 'user', targetId: id }).catch(() => {});
                            await User.updateOne({ _id: viewer._id }, { $inc: { followingCount: 1 } }).catch(() => {});
                            await User.updateOne({ _id: id }, { $inc: { followersCount: 1 } }).catch(() => {});
                        }
                        await Notification.create({
                            recipientId: id,
                            latestActorId: viewer._id,
                            actorIds: [viewer._id],
                            type: 'friend_accept',
                            message: `${viewer.firstName || viewer.username} accepted your friend request`,
                            actionUrl: `/${viewer.username}`,
                        }).catch(() => {});
                    }
                    return res.json({ ok: true, status: 'accepted' });
                }
                if (doAct === 'friend-decline' || doAct === 'friend-cancel' || doAct === 'friend-remove') {
                    const existingAccepted = await Connection.findOne({
                        $or: [
                            { requesterId: viewer._id, recipientId: id, status: 'accepted' },
                            { requesterId: id, recipientId: viewer._id, status: 'accepted' },
                        ],
                    }).lean();
                    await Connection.deleteMany({ $or: [{ requesterId: viewer._id, recipientId: id }, { requesterId: id, recipientId: viewer._id }] });
                    if (existingAccepted) {
                        await User.updateMany({ _id: { $in: [viewer._id, id] }, connectionsCount: { $gt: 0 } }, { $inc: { connectionsCount: -1 } }).catch(() => {});
                    }
                    return res.json({ ok: true });
                }

                if (doAct === 'block') {
                    await User.updateOne({ _id: viewer._id }, { $addToSet: { blockedUserIds: id } });
                    await Follow.deleteMany({ $or: [{ followerId: viewer._id, targetId: id }, { followerId: id, targetId: viewer._id }] });
                    return res.json({ callback: 'window.location.href = "/";' });
                }
                if (doAct === 'unblock') {
                    await User.updateOne({ _id: viewer._id }, { $pull: { blockedUserIds: id } });
                    return res.json({ callback: 'window.location.reload();' });
                }

                if (doAct === 'poke') {
                    await UserSocialMeta.create({ metaType: 'poke', userId: viewer._id, targetUserId: id });
                    await Notification.create({ recipientId: id, latestActorId: viewer._id, actorIds: [viewer._id], type: 'celebration', message: `${viewer.firstName} poked you`, actionUrl: `/${viewer.username}` }).catch(() => {});
                    return res.json({ ok: true });
                }

                // Page / Group / Event quick membership toggles
                if (doAct === 'page-like' || doAct === 'page-unlike') {
                    if (doAct === 'page-like') {
                        await UserSocialMeta.updateOne({ metaType: 'page_like', userId: viewer._id, nodeId: id }, { $setOnInsert: { metaType: 'page_like', userId: viewer._id, nodeId: id } }, { upsert: true });
                        await Page.updateOne({ _id: id }, { $inc: { followersCount: 1 } });
                    } else {
                        await UserSocialMeta.deleteOne({ metaType: 'page_like', userId: viewer._id, nodeId: id });
                        await Page.updateOne({ _id: id, followersCount: { $gt: 0 } }, { $inc: { followersCount: -1 } });
                    }
                    return res.json({ ok: true });
                }
                if (doAct === 'group-join' || doAct === 'group-leave') {
                    if (doAct === 'group-join') {
                        await GroupMember.updateOne({ groupId: id, userId: viewer._id }, { $setOnInsert: { groupId: id, userId: viewer._id, role: 'member', status: 'active' } }, { upsert: true });
                        await Group.updateOne({ _id: id }, { $inc: { membersCount: 1 } });
                    } else {
                        await GroupMember.deleteOne({ groupId: id, userId: viewer._id });
                        await Group.updateOne({ _id: id, membersCount: { $gt: 0 } }, { $inc: { membersCount: -1 } });
                    }
                    return res.json({ ok: true });
                }
                if (doAct === 'event-go' || doAct === 'event-ungo' || doAct === 'event-interest' || doAct === 'event-uninterest') {
                    const status = doAct.includes('go') ? 'going' : 'interested';
                    if (doAct.includes('-un')) {
                        await EventRsvp.deleteOne({ eventId: id, userId: viewer._id });
                    } else {
                        await EventRsvp.findOneAndUpdate({ eventId: id, userId: viewer._id }, { $set: { status } }, { upsert: true });
                    }
                    const goingCount = await EventRsvp.countDocuments({ eventId: id, status: 'going' });
                    const interestedCount = await EventRsvp.countDocuments({ eventId: id, status: 'interested' });
                    await Event.updateOne({ _id: id }, { $set: { goingCount, interestedCount } });
                    return res.json({ ok: true });
                }

                return res.json({ ok: true });
            }

            case 'settings': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                const edit = String(body.edit || '');
                const u = await User.findById(viewer._id).select('+passwordHash');
                if (!u) return res.json({ error: true, message: 'User not found.' });

                if (edit === 'username' && body.username) {
                    u.username = String(body.username).toLowerCase().replace(/[^a-z0-9._-]/g, '');
                } else if (edit === 'email' && body.email) {
                    u.email = String(body.email).toLowerCase().trim();
                } else if (edit === 'password') {
                    const cur = String(body.current || '');
                    const nextPw = String(body.new || '');
                    if (!nextPw || nextPw.length < 8) return res.json({ error: true, message: 'New password must be at least 8 characters.' });
                    if (cur && !(await bcrypt.compare(cur, u.passwordHash))) {
                        return res.json({ error: true, message: 'Current password is incorrect.' });
                    }
                    u.passwordHash = await bcrypt.hash(nextPw, 10);
                } else if (edit === 'basic') {
                    const fn = body.firstname !== undefined ? body.firstname : body.first_name;
                    const ln = body.lastname !== undefined ? body.lastname : body.last_name;
                    if (fn !== undefined && String(fn).trim()) u.firstName = String(fn).trim();
                    if (ln !== undefined) u.lastName = String(ln).trim();
                    if (body.gender !== undefined) {
                        let gVal = String(body.gender || '').trim();
                        if (isOid(gVal)) {
                            const gDoc = await SystemCatalog.findById(gVal).select('name').lean();
                            if (gDoc && gDoc.name) gVal = gDoc.name;
                        }
                        if (gVal && gVal !== 'none') u.gender = gVal;
                    }
                    if (body.country !== undefined) {
                        let cVal = String(body.country || '').trim();
                        if (isOid(cVal)) {
                            const cDoc = await SystemCatalog.findById(cVal).select('name').lean();
                            if (cDoc && cDoc.name) cVal = cDoc.name;
                        }
                        if (cVal && cVal !== 'none') {
                            u.country = cVal;
                            u.geo = { ...(u.geo || {}), country: cVal };
                        }
                    }
                    if (body.relationship !== undefined) u.relationshipStatus = String(body.relationship);
                    if (body.biography !== undefined) u.bio = String(body.biography);
                    if (body.website !== undefined) {
                        const w = String(body.website).trim();
                        if (w && !/^https?:\/\//i.test(w)) {
                            return res.json({ error: true, message: 'Website link must start with http:// or https://' });
                        }
                        u.website = w;
                    }
                    if (body.birth_year && body.birth_year !== 'none' && body.birth_month && body.birth_month !== 'none' && body.birth_day && body.birth_day !== 'none') {
                        u.birthday = new Date(`${body.birth_year}-${String(body.birth_month).padStart(2, '0')}-${String(body.birth_day).padStart(2, '0')}`);
                    }
                } else if (edit === 'work') {
                    u.designation = String(body.work_title || '');
                    const workUrl = String(body.work_url || '').trim();
                    if (workUrl && !/^https?:\/\//i.test(workUrl)) {
                        return res.json({ error: true, message: 'Website link must start with http:// or https://' });
                    }
                    if (body.work_place !== undefined || body.work_title !== undefined || body.work_url !== undefined) {
                        u.workplaces = [{
                            company: String(body.work_place || ''),
                            title: String(body.work_title || ''),
                            url: workUrl,
                            isCurrent: true,
                        }];
                    }
                } else if (edit === 'location') {
                    u.location = String(body.city || '');
                    u.hometown = String(body.hometown || '');
                } else if (edit === 'education') {
                    if (body.edu_school !== undefined) {
                        u.educations = body.edu_school
                            ? [{ school: String(body.edu_school), degree: String(body.edu_major || ''), endYear: String(body.edu_class || '') }]
                            : [];
                    }
                } else if (edit === 'social') {
                    const { resolveSocialLinksConfig } = require('../../middleware/sngineContext');
                    const { invalidateAuthCache } = require('../../middleware/auth');
                    const { social_links_enabled } = resolveSocialLinksConfig(req.platformConfig?.sngineOptions);
                    const rawSocial = (body.social && typeof body.social === 'object') ? body.social : {};
                    const mergedPayload = { ...rawSocial };
                    for (const [k, v] of Object.entries(body)) {
                        if (k === 'edit' || k === '_csrf' || k === 'social') continue;
                        const m = k.match(/^social\[([^\]]+)\]$/);
                        if (m) mergedPayload[m[1]] = v;
                        else if (social_links_enabled[k] || k === 'twitter') mergedPayload[k === 'twitter' ? 'x' : k] = v;
                    }
                    const nextLinks = { ...(u.socialLinks || {}) };
                    for (const [linkId, linkMeta] of Object.entries(social_links_enabled)) {
                        if (!(linkId in mergedPayload)) continue;
                        let urlVal = String(mergedPayload[linkId] ?? '').trim();
                        if (!urlVal) {
                            nextLinks[linkId] = '';
                            if (linkId === 'x') nextLinks.twitter = '';
                            continue;
                        }
                        if (!/^https?:\/\//i.test(urlVal) && /^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(urlVal)) {
                            urlVal = `https://${urlVal}`;
                        }
                        let valid = false;
                        try {
                            const parsed = new URL(urlVal);
                            valid = (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname.includes('.');
                        } catch {
                            valid = false;
                        }
                        if (!valid) {
                            return res.json({ error: true, message: `Please enter a valid ${linkMeta.title} URL` });
                        }
                        nextLinks[linkId] = urlVal;
                        if (linkId === 'x') nextLinks.twitter = urlVal;
                    }
                    u.socialLinks = nextLinks;
                    u.markModified('socialLinks');
                    await u.save();
                    invalidateAuthCache(u._id);
                    return res.json({ success: true, message: 'Your profile info have been updated' });
                } else if (edit === 'design') {
                    if (body.user_profile_background !== undefined) {
                        u.profileBackground = String(body.user_profile_background || '').trim();
                    }
                } else if (edit === 'privacy') {
                    u.isProfileLocked = body.user_privacy_basic === 'me';
                    if (body.hide_birthday !== undefined) u.privacyPrefs.hideBirthday = body.hide_birthday === 'on';
                } else if (edit === 'profile_lock') {
                    u.isProfileLocked = body.locked === '1' || body.locked === 1 || body.locked === true;
                    await u.save();
                    return res.json({ callback: 'window.location.reload();' });
                } else if (edit === 'monetization') {
                    u.monetizationEnabled = body.user_monetization_enabled === 'on' || body.user_monetization_enabled === 'true';
                    u.monetizationChatPrice = Number(body.user_monetization_chat_price || 0);
                    u.monetizationCallPrice = Number(body.user_monetization_call_price || 0);
                } else if (edit === 'notifications') {
                    u.notificationPrefs.emailEnabled = body.email_post_likes === 'on' || body.email_enabled === 'on';
                }
                await u.save();
                const { invalidateAuthCache } = require('../../middleware/auth');
                invalidateAuthCache(u._id);
                return res.json({ success: true, message: 'Your settings have been saved.' });
            }

            case 'settings_search_index':
                return res.json({ items: USER_SETTINGS_SEARCH_INDEX });

            case 'image_change':
            case 'image_crop':
            case 'image_position': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                const img = String(body.image || body.source || '').trim();
                const handle = String(body.handle || 'picture-user');
                if (img) {
                    const { invalidateAuthCache } = require('../../middleware/auth');
                    if (handle.includes('cover')) await User.updateOne({ _id: viewer._id }, { $set: { coverUrl: img } });
                    else await User.updateOne({ _id: viewer._id }, { $set: { avatarUrl: img } });
                    invalidateAuthCache(viewer._id);
                }
                return res.json({ ok: true, image: img, callback: 'window.location.reload();' });
            }

            case 'image_delete': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                const { invalidateAuthCache } = require('../../middleware/auth');
                const handle = String(body.handle || 'picture-user');
                if (handle.includes('cover')) await User.updateOne({ _id: viewer._id }, { $set: { coverUrl: '' } });
                else await User.updateOne({ _id: viewer._id }, { $set: { avatarUrl: '/images/avatar/placeholder.jpg' } });
                invalidateAuthCache(viewer._id);
                return res.json({ ok: true, callback: 'window.location.reload();' });
            }

            case 'popover': {
                const uid = String(body.uid || body.id || '');
                const target = isOid(uid) ? await User.findById(uid).lean() : null;
                if (!target) return res.json({ popover: '' });
                const rels = await getViewerRelations(viewer ? String(viewer._id) : null);
                const html = res.renderNovaHtml('ajax.popover.tpl', { type: 'user', profile: toSngineUser(target, rels) });
                return res.json({ popover: html });
            }

            case 'autocomplete':
            case 'mentions':
            case 'tagify':
            case 'search': {
                const q = String(body.query || body.term || '').trim();
                const re = q ? new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;
                let skippedIds = [];
                if (body.skipped_ids) {
                    if (Array.isArray(body.skipped_ids)) {
                        skippedIds = body.skipped_ids.map((x) => String(x || '').trim()).filter(isOid);
                    } else {
                        const rawSkipped = String(body.skipped_ids).trim();
                        try {
                            const parsed = JSON.parse(rawSkipped);
                            skippedIds = (Array.isArray(parsed) ? parsed : [parsed]).map((x) => String(x || '').trim()).filter(isOid);
                        } catch {
                            skippedIds = rawSkipped.split(',').map((x) => x.trim()).filter(isOid);
                        }
                    }
                }
                if (viewer && body.type === 'tags' && !skippedIds.includes(String(viewer._id))) {
                    skippedIds.push(String(viewer._id));
                }
                const filter = {};
                if (re) filter.$or = [{ firstName: re }, { lastName: re }, { username: re }];
                if (skippedIds.length) filter._id = { $nin: skippedIds };
                const list = await User.find(filter).limit(12).lean();
                const users = list.map((u) => ({
                    id: String(u._id),
                    user_id: String(u._id),
                    user_name: u.username,
                    username: u.username,
                    user_firstname: u.firstName || '',
                    user_lastname: u.lastName || '',
                    user_picture: u.avatarUrl || '/images/avatar/placeholder.jpg',
                    value: `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.username,
                    name: `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.username,
                    avatar: u.avatarUrl || '/images/avatar/placeholder.jpg',
                }));
                if (action === 'autocomplete') {
                    const html = users.length
                        ? res.renderNovaHtml('ajax.autocomplete.tpl', { users, type: body.type || 'single' })
                        : '';
                    return res.json({ autocomplete: html, data: users, users });
                }
                if (action === 'tagify') {
                    // user.js line 1089 runs JSON.parse(response.list)!
                    return res.json({ list: JSON.stringify(users) });
                }
                if (action === 'mentions') {
                    return res.json({ list: users, users });
                }
                return res.json({ data: users, users });
            }

            case 'notifications': {
                if (!viewer) return res.json({ ok: true });
                await Notification.updateMany({ recipientId: viewer._id, isRead: false }, { $set: { isRead: true } });
                return res.json({ ok: true });
            }

            case 'login_as': {
                if (!viewer || !hasMinRole(viewer, 'admin')) return res.status(403).json({ error: true, message: 'Admin required.' });
                const targetId = String(body.user_id || body.id || '');
                if (isOid(targetId)) {
                    req.session.impersonatorId = String(viewer._id);
                    req.session.userId = targetId;
                }
                return res.json({ callback: 'window.location.href = "/";' });
            }

            case 'switch': {
                if (req.session.impersonatorId) {
                    req.session.userId = req.session.impersonatorId;
                    delete req.session.impersonatorId;
                }
                return res.json({ callback: 'window.location.href = "/admincp/users";' });
            }

            case 'session': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                if (body.handle === 'all') await SessionActivity.deleteMany({ userId: viewer._id });
                else if (isOid(body.id)) await SessionActivity.deleteOne({ _id: body.id, userId: viewer._id });
                return res.json({ callback: 'window.location.reload();' });
            }

            case 'verify': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                await UserSocialMeta.create({
                    metaType: 'verification_request',
                    userId: viewer._id,
                    nodeId: viewer._id,
                    nodeType: body.node || 'user',
                    photoUrl: body.photo || '',
                    passportUrl: body.passport || '',
                    message: String(body.message || ''),
                    status: 'pending',
                });
                return res.json({ success: true, message: 'Verification request submitted for admin review!' });
            }

            case 'withdraw': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                const amount = Number(body.amount || 0);
                if (amount <= 0) return res.json({ error: true, message: 'Enter a valid withdrawal amount.' });
                const source = String(body.type || 'wallet');
                const balFieldMap = {
                    wallet: 'walletBalance',
                    affiliates: 'affiliateBalance',
                    funding: 'fundingBalance',
                    market: 'marketBalance',
                    monetization: 'monetizationBalance',
                };
                const balField = balFieldMap[source] || 'walletBalance';
                const u = await User.findById(viewer._id);
                if (!u || Number(u[balField] || 0) < amount) {
                    return res.json({ error: true, message: 'Insufficient balance for this withdrawal request.' });
                }
                u[balField] = Number(u[balField] || 0) - amount;
                await u.save();
                await PayoutRequest.create({
                    userId: viewer._id,
                    source,
                    amount,
                    method: body.method || 'bank',
                    methodValue: String(body.method_value || ''),
                    status: 'pending',
                });
                return res.json({ success: true, message: 'Withdrawal request submitted!' });
            }

            case 'addresses': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                const doAct = String(body.do || 'add');
                if (doAct === 'add') {
                    return res.json({ modal: res.renderNovaHtml('ajax.addresses.add.tpl', {}) });
                }
                if (doAct === 'edit') {
                    const addrId = String(body.id || body.address_id || '');
                    const doc = isOid(addrId)
                        ? await UserSocialMeta.findOne({ _id: addrId, userId: viewer._id, metaType: 'user_address' }).lean()
                        : null;
                    if (!doc) return res.json({ error: true, message: 'Address not found.' });
                    const d = doc.data || {};
                    const address = {
                        address_id: String(doc._id),
                        address_title: doc.title || 'Address',
                        address_details: d.address || d.details || '',
                        address_country: d.country || '',
                        address_city: d.city || '',
                        address_zip_code: d.zip_code || d.zip || '',
                        address_phone: d.phone || '',
                    };
                    return res.json({ modal: res.renderNovaHtml('ajax.addresses.edit.tpl', { address }) });
                }
                if (doAct === 'insert') {
                    const title = String(body.title || '').trim();
                    const addressText = String(body.address || '').trim();
                    const country = String(body.country || '').trim();
                    const city = String(body.city || '').trim();
                    const zipCode = String(body.zip_code || body.zip || '').trim();
                    const phone = String(body.phone || '').trim();
                    if (!title || !addressText || !country || !city || !phone) {
                        return res.json({ error: true, message: 'Please fill in title, address, country, city, and phone.' });
                    }
                    await UserSocialMeta.create({
                        metaType: 'user_address',
                        userId: viewer._id,
                        title,
                        data: { country, city, zip: zipCode, zip_code: zipCode, phone, address: addressText },
                    });
                    return res.json({ callback: 'window.location.reload();' });
                }
                if (doAct === 'update') {
                    const addrId = String(body.address_id || body.id || '');
                    if (!isOid(addrId)) return res.json({ error: true, message: 'Invalid address ID.' });
                    const title = String(body.title || '').trim();
                    const addressText = String(body.address || '').trim();
                    const country = String(body.country || '').trim();
                    const city = String(body.city || '').trim();
                    const zipCode = String(body.zip_code || body.zip || '').trim();
                    const phone = String(body.phone || '').trim();
                    if (!title || !addressText || !country || !city || !phone) {
                        return res.json({ error: true, message: 'Please fill in title, address, country, city, and phone.' });
                    }
                    await UserSocialMeta.updateOne(
                        { _id: addrId, userId: viewer._id, metaType: 'user_address' },
                        {
                            $set: {
                                title,
                                data: { country, city, zip: zipCode, zip_code: zipCode, phone, address: addressText },
                            },
                        }
                    );
                    return res.json({ callback: 'window.location.reload();' });
                }
                if (doAct === 'delete' && isOid(body.id)) {
                    await UserSocialMeta.deleteOne({ _id: body.id, userId: viewer._id, metaType: 'user_address' });
                    return res.json({ callback: 'window.location.reload();' });
                }
                return res.json({ modal: res.renderNovaHtml('ajax.addresses.add.tpl', {}) });
            }

            case 'shopping': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                const pid = String(body.product_id || body.id || '');
                if (body.do === 'add' && isOid(pid)) {
                    const prod = await MarketProduct.findById(pid);
                    if (!prod) return res.json({ error: true, message: 'Product not found.' });
                    const existing = prod.cartItems.find((c) => String(c.userId) === String(viewer._id));
                    if (existing) {
                        existing.quantity = Math.min(Math.max(1, prod.quantity || 10), (existing.quantity || 1) + 1);
                    } else {
                        prod.cartItems.push({ userId: viewer._id, quantity: 1 });
                    }
                    await prod.save();
                    return res.json({ ok: true, message: 'Added to cart!' });
                }
                if (body.do === 'update' && isOid(pid)) {
                    const qty = Math.max(1, Math.min(99, parseInt(body.quantity, 10) || 1));
                    const prod = await MarketProduct.findById(pid);
                    if (prod) {
                        const existing = prod.cartItems.find((c) => String(c.userId) === String(viewer._id));
                        if (existing) {
                            existing.quantity = Math.min(Math.max(1, prod.quantity || 99), qty);
                            await prod.save();
                        }
                    }
                    return res.json({ callback: 'window.location.reload();' });
                }
                if (body.do === 'remove' && isOid(pid)) {
                    await MarketProduct.updateOne({ _id: pid }, { $pull: { cartItems: { userId: viewer._id } } });
                    return res.json({ callback: 'window.location.reload();' });
                }
                if (body.do === 'checkout') {
                    const prods = await MarketProduct.find({ 'cartItems.userId': viewer._id });
                    if (!prods.length) {
                        return res.json({ error: true, message: 'Your shopping cart is empty.' });
                    }
                    const shippingId = String(body.shipping_address || '').trim();
                    let addressObj = { title: 'Default', address: shippingId || 'Lagos, Nigeria', city: 'Lagos', country: 'Nigeria', zip_code: '', phone: viewer.phone || '' };
                    if (isOid(shippingId)) {
                        const addrDoc = await UserSocialMeta.findOne({ _id: shippingId, userId: viewer._id, metaType: 'user_address' }).lean();
                        if (addrDoc) {
                            const d = addrDoc.data || {};
                            addressObj = {
                                title: addrDoc.title || 'Shipping Address',
                                address: d.address || d.details || '',
                                city: d.city || '',
                                country: d.country || '',
                                zip_code: d.zip_code || d.zip || '',
                                phone: d.phone || '',
                            };
                        }
                    }
                    const items = [];
                    let subTotal = 0;
                    for (const p of prods) {
                        const myItem = p.cartItems.find((c) => String(c.userId) === String(viewer._id));
                        const qty = Math.max(1, Number(myItem ? myItem.quantity : 1));
                        const lineTotal = Number((Number(p.price || 0) * qty).toFixed(2));
                        subTotal += lineTotal;
                        items.push({ productId: String(p._id), name: p.name, quantity: qty, unitPrice: Number(p.price || 0), lineTotal });
                    }
                    const sngOpts = req.platformConfig?.sngineOptions || {};
                    const vatPct = sngOpts.payment_vat_enabled ? Number(sngOpts.payment_vat_percentage || 0) : 0;
                    const feePct = sngOpts.payment_fees_enabled ? Number(sngOpts.payment_fees_percentage || 0) : 0;
                    const vat = Number(((subTotal * vatPct) / 100).toFixed(2));
                    const fees = Number(((subTotal * feePct) / 100).toFixed(2));
                    const total = Number((subTotal + vat + fees).toFixed(2));
                    const sym = (req.viewerCurrency === 'USD' || sngOpts.system_currency === 'USD') ? '$' : '₦';
                    const checkoutMeta = await UserSocialMeta.create({
                        metaType: 'market_checkout',
                        userId: viewer._id,
                        title: `Marketplace Checkout (${items.length} item${items.length === 1 ? '' : 's'})`,
                        status: 'pending',
                        data: { items, subTotal, vat, fees, total, address: addressObj },
                    });
                    if (total <= 0) {
                        const { fulfillMarketplaceCheckout } = require('./payments');
                        await fulfillMarketplaceCheckout(viewer._id, checkoutMeta._id, 'free');
                        return res.json({ callback: 'window.location.href = "/market/orders";' });
                    }
                    const modalOpts = {
                        handle: 'marketplace',
                        id: String(checkoutMeta._id),
                        name: `Marketplace Order (${items.length} item${items.length === 1 ? '' : 's'})`,
                        price: subTotal,
                        vat,
                        fees,
                        total,
                        total_printed: `${sym}${total.toLocaleString()}`,
                    };
                    return res.json({
                        callback: `modal('#payment', ${JSON.stringify(modalOpts)});`,
                    });
                }
                return res.json({ ok: true });
            }

            case 'merits': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                if (body.do === 'publish') {
                    const catDocs = await SystemCatalog.find({ catalogType: 'category', domain: 'merits' }).sort({ order: 1, name: 1 }).lean();
                    const merits_categories = catDocs.map((c) => ({
                        category_id: String(c._id),
                        category_name: c.name,
                        category_description: c.description || '',
                    }));
                    const modal = res.renderNovaHtml('ajax.merits.publisher.tpl', {
                        merits_categories,
                        category_id: body.category_id || '',
                    });
                    return res.json({ modal });
                }
                if (body.do === 'send') {
                    const rawRecip = body.recepients || body.recipients || body.recipient_id || [];
                    let recipients = [];
                    const lookupTerms = [];
                    const collectEntry = (entry) => {
                        if (!entry) return;
                        if (typeof entry === 'object') {
                            const cand = String(entry.id || entry.user_id || '').trim();
                            if (isOid(cand)) { recipients.push(cand); return; }
                            const val = String(entry.value || entry.username || entry.name || '').trim();
                            if (val) lookupTerms.push(val);
                            return;
                        }
                        const s = String(entry).trim();
                        if (isOid(s)) recipients.push(s);
                        else if (s) lookupTerms.push(s);
                    };
                    if (Array.isArray(rawRecip)) {
                        rawRecip.forEach(collectEntry);
                    } else if (typeof rawRecip === 'string' && rawRecip.trim()) {
                        try {
                            const parsed = JSON.parse(rawRecip);
                            if (Array.isArray(parsed)) parsed.forEach(collectEntry);
                            else collectEntry(parsed);
                        } catch {
                            rawRecip.split(',').forEach(collectEntry);
                        }
                    }
                    if (!recipients.length && lookupTerms.length) {
                        for (const term of lookupTerms) {
                            const clean = term.replace(/^@/, '').trim();
                            if (!clean) continue;
                            const parts = clean.split(/\s+/);
                            const re = new RegExp(`^${clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
                            const found = await User.findOne({
                                $or: [
                                    { username: re },
                                    ...(parts.length >= 2 ? [{ firstName: new RegExp(parts[0], 'i'), lastName: new RegExp(parts.slice(1).join(' '), 'i') }] : [{ firstName: re }]),
                                ],
                            }).select('_id').lean();
                            if (found) recipients.push(String(found._id));
                        }
                    }
                    recipients = [...new Set(recipients.filter((r) => isOid(r) && r !== String(viewer._id)))];
                    if (!recipients.length) {
                        return res.json({ error: true, message: 'Please select at least one member to send a merit to.' });
                    }
                    // Verify monthly merit balance
                    const startOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
                    const maxPerCycle = Number(req.platformConfig?.sngineOptions?.merits_peroid_max || 5);
                    const sentThisMonth = await Merit.countDocuments({ senderId: viewer._id, createdAt: { $gte: startOfMonth } });
                    if (sentThisMonth >= maxPerCycle) {
                        return res.json({ error: true, message: `You have used all ${maxPerCycle} merits for this cycle.` });
                    }
                    let catName = String(body.category || '').trim();
                    if (!catName) {
                        return res.json({ error: true, message: 'Please select a merit category.' });
                    }
                    if (isOid(catName)) {
                        const cDoc = await SystemCatalog.findById(catName).select('name').lean();
                        if (cDoc && cDoc.name) catName = cDoc.name;
                    }
                    await Merit.create({
                        senderId: viewer._id,
                        recipientIds: recipients,
                        category: catName,
                        message: String(body.message || '').trim(),
                        imageUrl: String(body.image || ''),
                    });
                    for (const rid of recipients) {
                        await Notification.create({
                            recipientId: rid,
                            latestActorId: viewer._id,
                            actorIds: [viewer._id],
                            type: 'celebration',
                            message: `${viewer.firstName || viewer.username} sent you a "${catName}" merit!`,
                            actionUrl: '/merits',
                        }).catch(() => {});
                    }
                    return res.json({ success: true, message: 'Merit sent successfully!', callback: 'window.location.reload();' });
                }
                return res.json({ ok: true });
            }

            case 'gifts': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                const giftId = String(body.gift || body.gift_id || '');
                const targetUid = String(body.uid || body.user_id || '');
                if (body.do === 'send') {
                    if (!isOid(giftId)) return res.json({ error: true, message: 'You have to select a gift to send.' });
                    if (!isOid(targetUid)) return res.json({ error: true, message: 'Recipient not found.' });
                    if (String(targetUid) === String(viewer._id)) {
                        return res.json({ error: true, message: 'You cannot send a gift to yourself.' });
                    }
                    const [gift, recipient] = await Promise.all([
                        Gift.findById(giftId),
                        User.findById(targetUid).select('username firstName lastName').lean(),
                    ]);
                    if (!gift) return res.json({ error: true, message: 'Gift not found.' });
                    if (!recipient) return res.json({ error: true, message: 'Recipient not found.' });

                    // Deduct points atomically if gifts_points_enabled is active and gift has a cost
                    const giftsPointsEnabled = Boolean(req.platformConfig?.sngineOptions?.gifts_points_enabled);
                    const cost = Math.max(0, Number(gift.price || 0));
                    if (giftsPointsEnabled && cost > 0) {
                        const debited = await User.findOneAndUpdate(
                            { _id: viewer._id, pointsBalance: { $gte: cost } },
                            { $inc: { pointsBalance: -cost } },
                            { returnDocument: 'after' }
                        );
                        if (!debited) {
                            return res.json({ error: true, message: `Insufficient points balance. This gift costs ${cost} points.` });
                        }
                    }

                    gift.sentRecords.push({ fromUserId: viewer._id, toUserId: targetUid, sentAt: new Date() });
                    await gift.save();

                    await Notification.create({
                        recipientId: targetUid,
                        latestActorId: viewer._id,
                        actorIds: [viewer._id],
                        type: 'celebration',
                        message: `${viewer.firstName || viewer.username} sent you a gift: ${gift.title || 'Gift'}!`,
                        actionUrl: `/${recipient.username}?gift=${gift._id}&from=${viewer._id}`,
                    }).catch(() => {});

                    return res.json({
                        success: true,
                        message: 'Your gift has been sent successfully!',
                        title: 'Success',
                        modal: 'SUCCESS',
                        gift: {
                            gift_id: String(gift._id),
                            title: gift.title || 'Gift',
                            image: gift.image,
                            points: cost,
                        },
                    });
                }
                const gifts = await Gift.find().sort({ createdAt: 1 }).lean();
                return res.json({
                    gifts: gifts.map((g) => ({
                        gift_id: String(g._id),
                        title: g.title || 'Gift',
                        image: g.image,
                        points: Number(g.price || 0),
                    })),
                });
            }

            case 'birthdays': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                if (isOid(body.uid)) {
                    await CelebrationWish.create({
                        senderId: viewer._id,
                        recipientId: body.uid,
                        occasionType: 'birthday',
                        message: String(body.message || 'Happy Birthday!'),
                    }).catch(() => {});
                }
                return res.json({ success: true, message: 'Birthday wish sent!' });
            }

            case 'invitations': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                const doAct = String(body.do || 'generate');
                if (doAct === 'send') {
                    const method = String(body.send_method || 'email');
                    const email = String(body.email || '').trim();
                    const phone = String(body.phone || '').trim();
                    const code = String(body.code || '').trim();
                    if (!code) return res.json({ error: true, message: 'Invitation code is missing.' });
                    if (method === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                        return res.json({ error: true, message: 'Please enter a valid recipient email address.' });
                    }
                    if (method === 'sms' && phone.length < 7) {
                        return res.json({ error: true, message: 'Please enter a valid recipient phone number.' });
                    }
                    await UserSocialMeta.updateOne(
                        { metaType: 'invitation_code', userId: viewer._id, code },
                        { $set: { 'data.sharedTo': method === 'sms' ? phone : email, 'data.sharedVia': method, 'data.sharedAt': new Date() } }
                    ).catch(() => {});
                    return res.json({ success: true, message: `Invitation code ${code} has been queued for ${method === 'sms' ? phone : email}!` });
                }
                let code = String(body.code || '').trim();
                if (doAct === 'generate' || !code) {
                    code = `GRV-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
                    await UserSocialMeta.create({ metaType: 'invitation_code', userId: viewer._id, code, status: 'unused' });
                }
                const modal = res.renderNovaHtml('ajax.invitations.tpl', { code });
                return res.json({ modal, template: modal, code, success: true });
            }

            case 'location': {
                if (viewer && body.lat && body.lng) {
                    await User.updateOne({ _id: viewer._id }, {
                        $set: {
                            'geo.lat': Number(body.lat),
                            'geo.lng': Number(body.lng),
                            'geo.city': String(body.city || ''),
                            'geo.country': String(body.country || ''),
                            'geo.updatedAt': new Date(),
                        },
                    });
                }
                return res.json({ ok: true });
            }

            case 'spam_appeal': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                if (req.method === 'GET' && !body.message) {
                    const modal = `<div class="modal__header mb-4 flex-row items-center gap-3">
  <span class="modal__icon size-9 rounded-lg bg-base-200 text-base-content" aria-hidden="true"><span class="icon-[tabler--shield-check] size-5"></span></span>
  <div class="min-w-0 flex-1"><h6 class="modal__heading">Submit Account Appeal</h6></div>
  <button type="button" class="btn btn-text btn-circle btn-sm" data-overlay="#modal" aria-label="Close"><span class="icon-[tabler--x] size-5"></span></button>
</div>
<form class="js_ajax-forms" data-url="users/spam_appeal.php">
  <div class="modal__body flex flex-col gap-4">
    <p class="text-sm text-base-content/70">Explain why you believe this restriction was applied in error. Our moderation team will review your appeal.</p>
    <textarea class="textarea w-full [--border:1px]" name="message" rows="4" required placeholder="Write your appeal details..."></textarea>
    <div class="alert alert-soft alert-error alert-danger hidden"></div>
    <div class="alert alert-soft alert-success hidden"></div>
  </div>
  <div class="modal__footer justify-end gap-2">
    <button type="button" class="button button--tertiary" data-overlay="#modal">Cancel</button>
    <button type="submit" class="button button--primary">Submit Appeal</button>
  </div>
</form>`;
                    return res.json({ modal });
                }
                const msg = String(body.message || '').trim();
                if (!msg) return res.json({ error: true, message: 'Please describe your appeal.' });
                await SpamControl.create({ recordType: 'appeal', userId: viewer._id, message: msg, status: 'pending' });
                return res.json({ success: true, message: 'Appeal submitted for review.' });
            }

            case 'delete': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                if (viewer.isFounder) return res.json({ error: true, message: 'Founder account cannot be self-deleted.' });
                await User.updateOne({ _id: viewer._id }, { $set: { status: 'deactivated' } });
                req.session.destroy(() => {});
                return res.json({ callback: 'window.location.href = "/signin";' });
            }

            case 'mutual_friends': {
                const targetUid = String(body.uid || body.id || '');
                if (!viewer || !isOid(targetUid)) {
                    const modal = res.renderNovaHtml('ajax.mutual_friends.tpl', { mutual_friends: null, total_mutual_friends: 0, uid: targetUid });
                    return res.json({ modal, ok: true, users: [] });
                }
                const [myFollows, theirFollows] = await Promise.all([
                    Follow.find({ followerId: viewer._id, targetType: 'user' }).select('targetId').lean(),
                    Follow.find({ followerId: targetUid, targetType: 'user' }).select('targetId').lean(),
                ]);
                const mySet = new Set(myFollows.map((f) => String(f.targetId)));
                const mutualIds = theirFollows.map((f) => String(f.targetId)).filter((id) => mySet.has(id));
                const users = mutualIds.length ? await User.find({ _id: { $in: mutualIds } }).limit(50).lean() : [];
                const rels = await getViewerRelations(String(viewer._id));
                const mapped = users.map((u) => toSngineUser(u, rels));
                const modal = res.renderNovaHtml('ajax.mutual_friends.tpl', {
                    mutual_friends: mapped.length ? mapped : null,
                    total_mutual_friends: mutualIds.length,
                    uid: targetUid,
                });
                return res.json({ modal, ok: true, users: mapped });
            }

            case 'shortcuts': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                const doAct = String(body.do || '');
                if (doAct === 'save' || req.method === 'POST') {
                    await UserSocialMeta.findOneAndUpdate(
                        { metaType: 'user_shortcuts', userId: viewer._id },
                        { $set: { data: { ...body } } },
                        { upsert: true }
                    ).catch(() => {});
                    return res.json({ ok: true, success: true, callback: 'window.location.reload();' });
                }
                const q = String(body.query || '').trim().toLowerCase();
                const [savedMeta, myPages, myGroups, myEvents] = await Promise.all([
                    UserSocialMeta.findOne({ metaType: 'user_shortcuts', userId: viewer._id }).lean(),
                    Page.find({ creatorId: viewer._id }).limit(15).lean(),
                    GroupMember.find({ userId: viewer._id }).populate('groupId').limit(15).lean(),
                    Event.find({ organizerId: viewer._id }).limit(10).lean(),
                ]);
                const states = (savedMeta && savedMeta.data) || {};
                const list = [];
                for (const p of myPages) {
                    const key = `shortcut_page_${p._id}`;
                    list.push({ node_type: 'page', node_id: String(p._id), title: p.displayName || p.slug, picture: p.avatarUrl || '/images/avatar/placeholder.jpg', state: states[key] || 'auto' });
                }
                for (const gm of myGroups) {
                    const g = gm.groupId;
                    if (!g || !g._id) continue;
                    const key = `shortcut_group_${g._id}`;
                    list.push({ node_type: 'group', node_id: String(g._id), title: g.name || g.slug, picture: g.avatarUrl || '/images/avatar/placeholder.jpg', state: states[key] || 'auto' });
                }
                for (const ev of myEvents) {
                    const key = `shortcut_event_${ev._id}`;
                    list.push({ node_type: 'event', node_id: String(ev._id), title: ev.title || 'Event', picture: ev.coverUrl || '/images/avatar/placeholder.jpg', state: states[key] || 'auto' });
                }
                const filtered = q ? list.filter((s) => String(s.title || '').toLowerCase().includes(q)) : list;
                if (doAct === 'search') {
                    const html = res.renderNovaHtml('ajax.shortcuts.list.tpl', { shortcuts: filtered.length ? filtered : null, query: q });
                    return res.json({ html });
                }
                const modal = res.renderNovaHtml('ajax.shortcuts.tpl', { shortcuts: filtered.length ? filtered : null, query: '' });
                return res.json({ modal });
            }

            case 'orders': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                const doAct = String(body.do || '');
                const oid = String(body.order_id || body.id || '');
                if (!isOid(oid)) return res.json({ error: true, message: 'Order not found.' });
                const prod = await MarketProduct.findOne({ 'orders._id': oid })
                    .populate('sellerId', 'firstName lastName username avatarUrl')
                    .populate('orders.buyerId', 'firstName lastName username avatarUrl');
                if (!prod) return res.json({ error: true, message: 'Order not found.' });
                const ord = prod.orders.id(oid);
                if (!ord) return res.json({ error: true, message: 'Order not found.' });
                const sellerId = String(prod.sellerId?._id || prod.sellerId);
                const buyerId = String(ord.buyerId?._id || ord.buyerId);
                const isSeller = sellerId === String(viewer._id);
                const isBuyer = buyerId === String(viewer._id);
                if (!isSeller && !isBuyer && !hasMinRole(viewer, 'admin')) {
                    return res.status(403).json({ error: true, message: 'Not authorized to manage this order.' });
                }
                if (doAct === 'edit') {
                    const orderObj = {
                        order_id: String(ord._id),
                        order_hash: ord.orderHash || String(ord._id).slice(-8).toUpperCase(),
                        seller_id: sellerId,
                        buyer_id: buyerId,
                        status: ord.status || 'placed',
                        tracking_link: ord.trackingLink || '',
                        tracking_number: ord.trackingNumber || '',
                    };
                    return res.json({ modal: res.renderNovaHtml('ajax.orders.edit.tpl', { order: orderObj }) });
                }
                if (doAct === 'update') {
                    const nextStatus = String(body.status || ord.status || 'placed');
                    const allowed = ['placed', 'canceled', 'cancelled', 'accepted', 'packed', 'shipped', 'delivered'];
                    if (allowed.includes(nextStatus)) ord.status = nextStatus;
                    if (isSeller || hasMinRole(viewer, 'admin')) {
                        if (body.tracking_link !== undefined) ord.trackingLink = String(body.tracking_link).trim();
                        if (body.tracking_number !== undefined) ord.trackingNumber = String(body.tracking_number).trim();
                    }
                    await prod.save();
                    return res.json({ callback: 'window.location.reload();' });
                }
                if (doAct === 'invoice') {
                    const hash = ord.orderHash || String(ord._id).slice(-8).toUpperCase();
                    const buyerName = ord.buyerId ? ([ord.buyerId.firstName, ord.buyerId.lastName].filter(Boolean).join(' ') || ord.buyerId.username) : 'Customer';
                    const sellerName = prod.sellerId ? ([prod.sellerId.firstName, prod.sellerId.lastName].filter(Boolean).join(' ') || prod.sellerId.username) : 'Seller';
                    const sym = prod.currency === 'USD' ? '$' : '₦';
                    const invoice = `<div id="invoice-wrapper-${oid}" style="position:fixed;left:-9999px;top:0;width:720px;background:#ffffff;color:#111827;padding:32px;font-family:Arial,sans-serif;">
  <div id="invoice-${hash}">
    <h2 style="margin:0 0 8px 0;font-size:22px;">Grovia Marketplace Invoice</h2>
    <p style="margin:0 0 16px 0;color:#6b7280;font-size:13px;">Order #${hash} · Date: ${new Date(ord.createdAt || Date.now()).toLocaleDateString()} · Status: ${ord.status}</p>
    <hr style="border:none;border-top:1px solid #e5e7eb;margin:16px 0;">
    <p style="margin:4px 0;font-size:14px;"><strong>Seller:</strong> ${sellerName}</p>
    <p style="margin:4px 0;font-size:14px;"><strong>Buyer:</strong> ${buyerName}</p>
    <p style="margin:4px 0 16px 0;font-size:14px;"><strong>Shipping Address:</strong> ${ord.shippingAddress || 'Digital / Standard Delivery'}</p>
    <table style="width:100%;border-collapse:collapse;font-size:14px;">
      <thead><tr style="border-bottom:2px solid #e5e7eb;text-align:left;"><th style="padding:8px 0;">Item</th><th style="padding:8px 0;">Qty</th><th style="padding:8px 0;text-align:right;">Total</th></tr></thead>
      <tbody><tr style="border-bottom:1px solid #f3f4f6;"><td style="padding:10px 0;">${prod.name}</td><td style="padding:10px 0;">${ord.quantity || 1}</td><td style="padding:10px 0;text-align:right;">${sym}${Number(ord.total || 0).toLocaleString()}</td></tr></tbody>
    </table>
    <p style="margin-top:20px;text-align:right;font-size:16px;"><strong>Total Paid: ${sym}${Number(ord.total || 0).toLocaleString()}</strong></p>
  </div>
</div>`;
                    return res.json({ invoice });
                }
                return res.json({ ok: true });
            }
            case 'information':
            case 'photos':
            case 'push_notifications':
            case 'started': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                const doAct = String(body.do || '').toLowerCase();
                const u = await User.findById(viewer._id);
                if (!u) return res.json({ error: true, message: 'User not found.' });
                const sng = (req.platformConfig && req.platformConfig.sngineOptions) || {};

                if (doAct === 'update') {
                    let countryName = u.country || u.geo?.country || 'Nigeria';
                    if (body.country && String(body.country).trim() !== 'none') {
                        let cVal = String(body.country).trim();
                        if (isOid(cVal)) {
                            const cDoc = await SystemCatalog.findById(cVal).select('name').lean().catch(() => null);
                            if (cDoc && cDoc.name) cVal = cDoc.name;
                        }
                        if (cVal) countryName = cVal;
                    } else if (sng.getting_started_location_required) {
                        return res.json({ error: true, message: 'Please select your country.' });
                    }
                    u.country = countryName;
                    u.geo = { ...(u.geo || {}), country: countryName };

                    if (body.city !== undefined) u.location = String(body.city || '').trim();
                    if (body.hometown !== undefined) u.hometown = String(body.hometown || '').trim();

                    let workUrl = String(body.work_url || '').trim();
                    if (workUrl) {
                        if (!/^https?:\/\//i.test(workUrl)) workUrl = `https://${workUrl}`;
                        try {
                            new URL(workUrl);
                        } catch {
                            return res.json({ error: true, message: 'Please enter a valid work website.' });
                        }
                    }
                    const workTitle = String(body.work_title || '').trim();
                    const workPlace = String(body.work_place || '').trim();
                    if (workTitle) u.designation = workTitle;
                    if (workPlace || workTitle || workUrl) {
                        u.workplaces = [{
                            company: workPlace || u.workplaces?.[0]?.company || 'Independent',
                            title: workTitle || u.designation || '',
                            url: workUrl,
                            isCurrent: true,
                        }];
                    }

                    const eduMajor = String(body.edu_major || '').trim();
                    const eduSchool = String(body.edu_school || '').trim();
                    const eduClass = String(body.edu_class || '').trim();
                    if (eduSchool || eduMajor || eduClass) {
                        u.educations = [{
                            school: eduSchool || u.educations?.[0]?.school || 'University',
                            degree: eduMajor,
                            endYear: eduClass,
                        }];
                    }
                    await u.save();
                    return res.json({
                        ok: true,
                        success: true,
                        callback: '$(".js_wizard-steps li:eq(2) a").removeClass("disabled").trigger("click");',
                    });
                }

                if (doAct === 'finish') {
                    if (sng.getting_started_profile_image_required && (!u.avatarUrl || u.avatarUrl.includes('placeholder'))) {
                        return res.json({ error: true, message: 'You must upload your profile image.' });
                    }
                    if (sng.getting_started_location_required && (!u.country || !u.location || !u.hometown)) {
                        return res.json({ error: true, message: 'You must enter your location info.' });
                    }
                    if (sng.getting_started_work_required && (!u.designation || !(u.workplaces && u.workplaces[0]?.company))) {
                        return res.json({ error: true, message: 'You must enter your work info.' });
                    }
                    if (sng.getting_started_education_required && (!(u.educations && u.educations[0]?.school) || !(u.educations && u.educations[0]?.degree))) {
                        return res.json({ error: true, message: 'You must enter your education info.' });
                    }
                    u.userStarted = true;
                    await u.save();
                    // Auto-follow founder on onboarding completion (Grovia & PHP auto_follow parity)
                    const founder = await User.findOne({ isFounder: true }).select('_id').lean().catch(() => null);
                    if (founder && String(founder._id) !== String(u._id)) {
                        const existingFollow = await Follow.findOne({ followerId: u._id, targetType: 'user', targetId: founder._id }).lean().catch(() => null);
                        if (!existingFollow) {
                            await Follow.create({ followerId: u._id, targetType: 'user', targetId: founder._id }).catch(() => {});
                            await User.updateOne({ _id: u._id }, { $inc: { followingCount: 1 } }).catch(() => {});
                            await User.updateOne({ _id: founder._id }, { $inc: { followersCount: 1 } }).catch(() => {});
                        }
                    }
                    return res.json({ ok: true, success: true, callback: 'window.location.href = "/";' });
                }

                return res.json({ ok: true, success: true });
            }

            default:
                return res.json({ ok: true });
        }
    } catch (err) {
        return res.json({ error: true, message: err.message || 'User action failed.' });
    }
}

module.exports = { handleUsersAjax };
