'use strict';

const {
    Page,
    Group,
    GroupMember,
    Event,
    EventRsvp,
    Review,
    Post,
    UserSocialMeta,
    SystemCatalog,
} = require('../../models');
const {
    isOid,
    toSngineUser,
    getCachedCoreData,
    formatCategory,
    formatCountry,
} = require('../../services/sngineCoreService');

function slugify(str) {
    return `${String(str || 'item').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'item'}-${Date.now().toString(36).slice(-4)}`;
}

async function resolveCategoryName(catVal, domain, fallback = 'General') {
    const raw = String(catVal || '').trim();
    if (!raw || raw.toLowerCase() === 'select category') return fallback;
    if (isOid(raw)) {
        const doc = await SystemCatalog.findById(raw).select('name').lean();
        if (doc && doc.name) return doc.name;
    }
    return raw;
}

async function resolveCountryName(countryVal) {
    const val = Array.isArray(countryVal) ? countryVal[0] : countryVal;
    const raw = String(val || '').trim();
    if (!raw) return 'Nigeria';
    if (isOid(raw)) {
        const doc = await SystemCatalog.findById(raw).select('name').lean();
        if (doc && doc.name) return doc.name;
    }
    return raw;
}

async function resolveLanguageName(langVal) {
    const raw = String(langVal || '').trim();
    if (!raw || raw === 'none') return 'English';
    if (isOid(raw)) {
        const doc = await SystemCatalog.findById(raw).select('name').lean();
        if (doc && doc.name) return doc.name;
    }
    return raw;
}

/**
 * Handles all 8 Sngine includes/ajax/modules/*.php actions:
 * add, create, delete, invites, review, share, who_interested, who_members.
 */
async function handleModulesAjax(req, res) {
    const action = String(req.params.action || '').replace(/\.php$/i, '');
    const body = { ...(req.query || {}), ...(req.body || {}) };
    const viewer = req.user || null;

    try {
        switch (action) {
            case 'add': {
                const type = String(body.type || 'page');
                const tplMap = { page: 'ajax.page.publisher.tpl', group: 'ajax.group.publisher.tpl', event: 'ajax.event.publisher.tpl' };
                const domainMap = { page: 'pages', group: 'groups', event: 'events' };
                const domainKey = domainMap[type] || 'pages';
                const [categories, countries, languages] = await Promise.all([
                    getCachedCoreData(`mod_cat:${domainKey}`, 300000, async () => {
                        const docs = await SystemCatalog.find({ catalogType: 'category', domain: domainKey }).sort({ order: 1, name: 1 }).lean();
                        return docs.map((c) => formatCategory(c));
                    }),
                    getCachedCoreData('mod_countries', 300000, async () => {
                        const docs = await SystemCatalog.find({ catalogType: 'country', enabled: true }).sort({ order: 1, name: 1 }).lean();
                        return docs.map((c) => formatCountry(c));
                    }),
                    getCachedCoreData('mod_languages', 300000, async () => {
                        const docs = await SystemCatalog.find({ catalogType: 'language', enabled: true }).sort({ order: 1, name: 1 }).lean();
                        return docs.map((l) => ({ language_id: String(l._id), code: l.code, title: l.name }));
                    }),
                ]);
                const ngCountry = countries.find((c) => c.country_code === 'NG');
                const enLang = languages.find((l) => l.code === 'en_us' || l.title === 'English');
                const modal = res.renderNovaHtml(tplMap[type] || 'ajax.page.publisher.tpl', {
                    categories,
                    countries,
                    languages,
                    country_fallback_value: ngCountry ? ngCountry.country_id : '',
                    language_fallback_value: enLang ? enLang.language_id : '',
                    page_id: body.page_id || '',
                    group_id: body.group_id || '',
                });
                return res.json({ modal });
            }

            case 'create': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                const type = String(body.type || 'page');
                const doAct = String(body.do || 'create');

                // Edit existing Page / Group / Event from settings page
                if (doAct === 'edit' && isOid(body.id)) {
                    const isStaff = ['admin', 'super_admin', 'moderator'].includes(viewer.role);
                    if (type === 'page') {
                        const page = await Page.findById(body.id);
                        if (!page || (!isStaff && String(page.ownerId) !== String(viewer._id))) {
                            return res.json({ error: true, message: 'Not authorized to edit this page.' });
                        }
                        if (body.title) { page.pageName = String(body.title).trim(); page.displayName = page.pageName; }
                        if (body.username) page.slug = String(body.username).toLowerCase().replace(/[^a-z0-9._-]/g, '') || page.slug;
                        if (body.category) page.category = await resolveCategoryName(body.category, 'pages', page.category);
                        if (body.description !== undefined) page.about = String(body.description).trim();
                        if (body.website !== undefined) page.websiteUrl = String(body.website).trim();
                        if (body.phone !== undefined) page.phone = String(body.phone).trim();
                        if (body.location !== undefined) page.location = String(body.location).trim();
                        if (body.country || body['country[]']) page.country = await resolveCountryName(body.country || body['country[]']);
                        if (body.language) page.locale = await resolveLanguageName(body.language);
                        if (body.social && typeof body.social === 'object') {
                            const nextSocial = { ...(page.socialLinks || {}) };
                            for (const [k, v] of Object.entries(body.social)) {
                                const val = String(v ?? '').trim();
                                nextSocial[k] = (!val || /^https?:\/\//i.test(val)) ? val : `https://${val}`;
                            }
                            page.socialLinks = nextSocial;
                            page.markModified('socialLinks');
                        }
                        await page.save();
                        return res.json({ success: true, message: 'Page settings updated successfully!' });
                    }
                    if (type === 'group') {
                        const group = await Group.findById(body.id);
                        if (!group || (!isStaff && String(group.creatorId) !== String(viewer._id))) {
                            return res.json({ error: true, message: 'Not authorized to edit this group.' });
                        }
                        if (body.title) group.name = String(body.title).trim();
                        if (body.username) group.slug = String(body.username).toLowerCase().replace(/[^a-z0-9._-]/g, '') || group.slug;
                        if (body.category) group.category = await resolveCategoryName(body.category, 'groups', group.category);
                        if (body.description !== undefined) group.description = String(body.description).trim();
                        if (['public', 'closed', 'secret', 'private'].includes(body.privacy)) group.privacy = body.privacy;
                        if (body.country || body['country[]']) group.country = await resolveCountryName(body.country || body['country[]']);
                        if (body.language) group.locale = await resolveLanguageName(body.language);
                        if (body.chatbox_enabled !== undefined) {
                            group.chatboxEnabled = body.chatbox_enabled === 'on' || body.chatbox_enabled === '1' || body.chatbox_enabled === true;
                        }
                        await group.save();
                        return res.json({ success: true, message: 'Group settings updated successfully!' });
                    }
                    if (type === 'event') {
                        const event = await Event.findById(body.id);
                        if (!event || (!isStaff && String(event.creatorId) !== String(viewer._id))) {
                            return res.json({ error: true, message: 'Not authorized to edit this event.' });
                        }
                        if (body.title) event.title = String(body.title).trim();
                        if (body.category) event.category = await resolveCategoryName(body.category, 'events', event.category);
                        if (body.description !== undefined) event.description = String(body.description).trim();
                        if (body.location !== undefined) event.location = String(body.location).trim();
                        if (body.start_date) {
                            event.startDate = String(body.start_date).slice(0, 10);
                            event.startAt = new Date(body.start_date);
                        }
                        if (body.end_date) {
                            event.endDate = String(body.end_date).slice(0, 10);
                            event.endAt = new Date(body.end_date);
                        }
                        if (body.is_online !== undefined) event.isOnline = body.is_online === '1' || body.is_online === 'true';
                        await event.save();
                        return res.json({ success: true, message: 'Event settings updated successfully!' });
                    }
                }

                // Create new Page
                if (type === 'page') {
                    const title = String(body.title || '').trim();
                    if (!title) return res.json({ error: true, message: 'Please enter a name for your page.' });
                    const rawSlug = body.username ? String(body.username).toLowerCase().replace(/[^a-z0-9._-]/g, '') : '';
                    const slug = rawSlug || slugify(title);
                    const [category, country, language] = await Promise.all([
                        resolveCategoryName(body.category, 'pages', 'Technology'),
                        resolveCountryName(body.country || body['country[]']),
                        resolveLanguageName(body.language),
                    ]);
                    const p = await Page.create({
                        ownerId: viewer._id,
                        pageName: title,
                        displayName: title,
                        slug,
                        email: viewer.email || `${slug}@mygrovia.com`,
                        category,
                        country,
                        locale: language,
                        about: String(body.description || '').trim(),
                        location: String(body.location || viewer.location || `${country}`).trim(),
                        avatarUrl: '',
                        coverUrl: '',
                        followersCount: 1,
                    });
                    await UserSocialMeta.updateOne(
                        { metaType: 'page_like', userId: viewer._id, nodeId: p._id },
                        { $setOnInsert: { metaType: 'page_like', userId: viewer._id, nodeId: p._id } },
                        { upsert: true }
                    ).catch(() => {});
                    return res.json({ path: `/pages/${p.slug}`, callback: `window.location.href = "/pages/${p.slug}";`, page_id: String(p._id) });
                }

                // Create new Group (chatbox enabled by default!)
                if (type === 'group') {
                    const title = String(body.title || '').trim();
                    if (!title) return res.json({ error: true, message: 'Please enter a name for your group.' });
                    const rawSlug = body.username ? String(body.username).toLowerCase().replace(/[^a-z0-9._-]/g, '') : '';
                    const slug = rawSlug || slugify(title);
                    const [category, country, language] = await Promise.all([
                        resolveCategoryName(body.category, 'groups', 'Community'),
                        resolveCountryName(body.country || body['country[]']),
                        resolveLanguageName(body.language),
                    ]);
                    const privacy = ['public', 'closed', 'secret'].includes(body.privacy) ? body.privacy : 'public';
                    const g = await Group.create({
                        creatorId: viewer._id,
                        name: title,
                        slug,
                        category,
                        country,
                        locale: language,
                        description: String(body.description || '').trim(),
                        privacy,
                        chatboxEnabled: true,
                        avatarUrl: '',
                        coverUrl: '',
                        membersCount: 1,
                    });
                    await GroupMember.create({ groupId: g._id, userId: viewer._id, role: 'admin', status: 'active' }).catch(() => {});
                    if (body.create_post === 'on' && privacy !== 'secret') {
                        await Post.create({
                            authorId: viewer._id,
                            groupId: g._id,
                            type: 'text',
                            content: `Created a new group: ${g.name}`,
                            audience: 'public',
                        }).catch(() => {});
                    }
                    return res.json({ path: `/groups/${g.slug}`, callback: `window.location.href = "/groups/${g.slug}";`, group_id: String(g._id) });
                }

                // Create new Event
                if (type === 'event') {
                    const title = String(body.title || '').trim();
                    if (!title) return res.json({ error: true, message: 'Please enter a name for your event.' });
                    const [category, country] = await Promise.all([
                        resolveCategoryName(body.category, 'events', 'Community'),
                        resolveCountryName(body.country || body['country[]']),
                    ]);
                    const startDateObj = body.start_date ? new Date(body.start_date) : new Date(Date.now() + 86400000);
                    const endDateObj = body.end_date ? new Date(body.end_date) : new Date(startDateObj.getTime() + 7200000);
                    const isOnline = body.is_online === '1' || body.is_online === 'true';
                    const e = await Event.create({
                        creatorId: viewer._id,
                        title,
                        slug: slugify(title),
                        description: String(body.description || '').trim(),
                        category,
                        isOnline,
                        location: isOnline ? 'Online Event' : String(body.location || viewer.location || `${country}`).trim(),
                        geo: body.latitude && body.longitude ? { lat: Number(body.latitude), lng: Number(body.longitude) } : undefined,
                        startDate: startDateObj.toISOString().slice(0, 10),
                        startTime: startDateObj.toTimeString().slice(0, 5),
                        startAt: startDateObj,
                        endDate: endDateObj.toISOString().slice(0, 10),
                        endAt: endDateObj,
                        coverUrl: body.cover || '/images/events/01.jpg',
                        goingCount: 1,
                    });
                    await EventRsvp.create({ eventId: e._id, userId: viewer._id, status: 'going' }).catch(() => {});
                    if (body.create_post === 'on') {
                        await Post.create({
                            authorId: viewer._id,
                            eventId: e._id,
                            type: 'text',
                            content: `Hosting a new event: ${e.title} on ${e.startDate}`,
                            audience: 'public',
                        }).catch(() => {});
                    }
                    return res.json({ path: `/events/${e._id}`, callback: `window.location.href = "/events/${e._id}";`, event_id: String(e._id) });
                }

                return res.json({ ok: true });
            }

            case 'delete': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                const id = String(body.id || '');
                const handle = String(body.handle || body.type || '');
                const isStaff = ['admin', 'super_admin', 'moderator'].includes(viewer.role);
                if (isOid(id)) {
                    if (handle === 'page') {
                        const del = await Page.deleteOne(isStaff ? { _id: id } : { _id: id, ownerId: viewer._id });
                        if (del.deletedCount) {
                            await Post.deleteMany({ pageId: id }).catch(() => {});
                            await UserSocialMeta.deleteMany({ metaType: 'page_like', nodeId: id }).catch(() => {});
                        }
                        return res.json({ callback: 'window.location.href = "/pages/manage";', deleted: true });
                    }
                    if (handle === 'group') {
                        const del = await Group.deleteOne(isStaff ? { _id: id } : { _id: id, creatorId: viewer._id });
                        if (del.deletedCount) {
                            await GroupMember.deleteMany({ groupId: id }).catch(() => {});
                            await Post.deleteMany({ groupId: id }).catch(() => {});
                        }
                        return res.json({ callback: 'window.location.href = "/groups/manage";', deleted: true });
                    }
                    if (handle === 'event') {
                        const del = await Event.deleteOne(isStaff ? { _id: id } : { _id: id, creatorId: viewer._id });
                        if (del.deletedCount) {
                            await EventRsvp.deleteMany({ eventId: id }).catch(() => {});
                            await Post.deleteMany({ eventId: id }).catch(() => {});
                        }
                        return res.json({ callback: 'window.location.href = "/events/manage";', deleted: true });
                    }
                }
                return res.json({ callback: 'window.location.href = "/";' });
            }

            case 'review': {
                if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
                if (body.do === 'publish' && isOid(body.id)) {
                    await Review.create({
                        nodeId: body.id,
                        nodeType: body.type || 'page',
                        userId: viewer._id,
                        rate: Math.min(5, Math.max(1, Number(body.rating || 5))),
                        review: String(body.review || ''),
                    });
                    return res.json({ success: true, message: 'Review published!' });
                }
                return res.json({ modal: res.renderNovaHtml('ajax.review.publisher.tpl', { node_id: body.id || '', node_type: body.type || 'page' }) });
            }

            case 'invites': {
                if (viewer && isOid(body.id) && isOid(body.uid)) {
                    await UserSocialMeta.create({
                        metaType: body.handle === 'group' ? 'group_invite' : 'page_invite',
                        userId: viewer._id,
                        targetUserId: body.uid,
                        nodeId: body.id,
                        nodeType: body.handle || 'page',
                    }).catch(() => {});
                }
                return res.json({ ok: true });
            }

            case 'who_interested': {
                const eid = String(body.id || '');
                if (!isOid(eid)) return res.json({ ok: true, users: [] });
                const rsvps = await EventRsvp.find({ eventId: eid }).populate('userId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').limit(50).lean();
                const users = rsvps.filter((r) => r.userId).map((r) => toSngineUser(r.userId));
                return res.json({ ok: true, users });
            }

            case 'who_members': {
                const gid = String(body.id || '');
                if (!isOid(gid)) return res.json({ ok: true, users: [] });
                const members = await GroupMember.find({ groupId: gid }).populate('userId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').limit(50).lean();
                const users = members.filter((m) => m.userId).map((m) => toSngineUser(m.userId));
                return res.json({ ok: true, users });
            }

            case 'share': {
                const nodeType = String(body.node_type || 'user').toLowerCase();
                const nodeUsername = String(body.node_username || body.id || '').trim();
                const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
                const host = req.headers['x-forwarded-host'] || req.get('host');
                const baseOrigin = `${proto}://${host}`;
                let shareLink = `${baseOrigin}/${encodeURIComponent(nodeUsername)}`;
                if (nodeType === 'page') shareLink = `${baseOrigin}/pages/${encodeURIComponent(nodeUsername)}`;
                else if (nodeType === 'group') shareLink = `${baseOrigin}/groups/${encodeURIComponent(nodeUsername)}`;
                else if (nodeType === 'event') shareLink = `${baseOrigin}/events/${encodeURIComponent(nodeUsername)}`;
                const shareHtml = res.renderNovaHtml('ajax.share.tpl', { share_link: shareLink });
                return res.json({
                    share: shareHtml,
                    modal: shareHtml,
                    callback: 'modal_content(response.share, true);',
                });
            }

            default:
                return res.json({ ok: true });
        }
    } catch (err) {
        return res.json({ error: true, message: err.message || 'Community action failed.' });
    }
}

module.exports = { handleModulesAjax };
