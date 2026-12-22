'use strict';

const express = require('express');
const { requireAuth } = require('../middleware/auth');
const {
    User,
    Post,
    Comment,
    Page,
    Group,
    GroupMember,
    Event,
    EventRsvp,
    Conversation,
    Message,
    Notification,
    BlogPost,
    AdCampaign,
    WalletTransaction,
    PayoutRequest,
    ProPackage,
    MonetizationPlan,
    MarketProduct,
    JobListing,
    CourseListing,
    FundingCampaign,
    OfferListing,
    Forum,
    Movie,
    Game,
    DatingProfile,
    Merit,
    SupportTicket,
    DeveloperApp,
    StaticPage,
    SystemCatalog,
    UserSocialMeta,
    Follow,
    Connection,
    SessionActivity,
    LiveStream,
} = require('../models');
const {
    isOid,
    fmtNumShort,
    formatCountry,
    formatGender,
    formatCategory,
    toSngineUser,
    toSngineComment,
    toSnginePost,
    formatBlogAsSnginePost,
    formatJobAsSnginePost,
    formatCourseAsSnginePost,
    formatFundingAsSnginePost,
    formatOfferAsSnginePost,
    formatProductAsSnginePost,
    getCachedCoreData,
    getViewerRelations,
    getActiveStories,
    getNewsfeedPosts,
    getNewsfeedSidebarContext,
} = require('../services/sngineCoreService');
const { formatConversation, formatMessage, buildConversationProfile, getUnreadConversationSet } = require('./sngineAjax/chat');
const { fulfillMarketplaceCheckout } = require('./sngineAjax/payments');
const { getPaystackSettings, verifyPaystackTransaction } = require('../services/paystackService');

const router = express.Router();

async function loadCountriesAndGenders() {
    return getCachedCoreData('catalog:countries_genders', 120000, async () => {
        const [countryDocs, genderDocs] = await Promise.all([
            SystemCatalog.find({ catalogType: 'country', enabled: { $ne: false } }).sort({ order: 1, name: 1 }).lean(),
            SystemCatalog.find({ catalogType: 'gender', enabled: { $ne: false } }).sort({ order: 1 }).lean(),
        ]);
        return {
            countries: countryDocs.map(formatCountry),
            genders: genderDocs.map(formatGender),
        };
    });
}

async function loadDomainCategories(domain) {
    return getCachedCoreData(`catalog:domain:${domain}`, 120000, async () => {
        const docs = await SystemCatalog.find({ catalogType: 'category', domain }).sort({ order: 1, name: 1 }).lean();
        return docs.map(formatCategory);
    });
}

function mapPageDoc(p, likedSet, viewerId) {
    const title = p.displayName || p.pageName || p.name || 'Page';
    const pid = String(p._id);
    const pic = p.avatarUrl || '/nova/images/blank/blank_page.png';
    const cov = p.coverUrl || '';
    const isAdmin = Boolean(viewerId && p.ownerId && String(p.ownerId) === String(viewerId));
    return {
        page_id: pid,
        page_name: p.slug || pid,
        page_title: title,
        page_description: p.about || p.description || '',
        page_picture: pic,
        page_picture_full: pic,
        page_picture_id: pid,
        page_picture_default: pic.includes('blank_page'),
        page_cover: cov,
        page_cover_full: cov,
        page_cover_id: pid,
        page_cover_position: '50% 50%',
        page_likes: Number(p.followersCount || 0),
        page_verified: Boolean(p.isVerified),
        page_category_name: p.category || 'General',
        page_company: p.displayName || p.pageName || '',
        page_location: p.location || 'Lagos, Nigeria',
        page_country: p.country || 'Nigeria',
        page_website: p.websiteUrl || '',
        page_phone: p.phone || '',
        social_links: (() => {
            try {
                const { formatEntitySocialLinks } = require('../middleware/sngineContext');
                return formatEntitySocialLinks(p.socialLinks);
            } catch {
                return null;
            }
        })(),
        page_admin: p.ownerId ? String(p.ownerId) : '',
        page_admins_count: 1,
        page_messages_enabled: true,
        can_receive_messages: true,
        can_receive_tips: true,
        page_tips_enabled: true,
        i_admin: isAdmin,
        i_like: Boolean(likedSet && likedSet.has(pid)),
    };
}

function mapGroupDoc(g, joinedSet, viewerId) {
    const gid = String(g._id);
    const pic = g.avatarUrl || '/nova/images/blank/blank_group.png';
    const cov = g.coverUrl || '';
    const isAdmin = Boolean(viewerId && g.creatorId && String(g.creatorId) === String(viewerId));
    const isMember = isAdmin || Boolean(joinedSet && joinedSet.has(gid));
    return {
        group_id: gid,
        group_name: g.slug || gid,
        group_title: g.name || 'Group',
        group_description: g.description || '',
        group_picture: pic,
        group_picture_full: pic,
        group_picture_id: gid,
        group_picture_default: pic.includes('blank_group'),
        group_cover: cov,
        group_cover_full: cov,
        group_cover_id: gid,
        group_cover_position: '50% 50%',
        group_members: Number(g.membersCount || 1),
        group_privacy: g.privacy === 'private' ? 'closed' : (g.privacy || 'public'),
        group_category_name: g.category || 'General',
        group_country: g.country || 'Nigeria',
        group_admin: g.creatorId ? String(g.creatorId) : '',
        group_admins_count: 1,
        group_publish_enabled: true,
        group_chatbox_enabled: g.chatboxEnabled !== false,
        chatbox_enabled: g.chatboxEnabled !== false,
        i_admin: isAdmin,
        i_joined: isMember ? 'approved' : false,
    };
}

function mapEventDoc(e, rsvpMap, viewerId) {
    const eid = String(e._id);
    const cov = e.coverUrl || '/images/events/01.jpg';
    const myStatus = rsvpMap ? rsvpMap.get(eid) : null;
    return {
        event_id: eid,
        event_title: e.title || 'Event',
        event_description: e.description || '',
        event_picture: cov,
        event_cover: cov,
        event_cover_full: cov,
        event_cover_id: eid,
        event_cover_position: '50% 50%',
        event_location: e.location || 'Lagos, Nigeria',
        event_is_online: Boolean(e.isOnline || /online/i.test(String(e.location || ''))),
        event_start_date: e.startAt ? new Date(e.startAt).toISOString() : (e.startDate || new Date().toISOString()),
        event_end_date: e.endDate || e.startDate || new Date().toISOString(),
        event_going: Number(e.goingCount || 0),
        event_interested: Number(e.interestedCount || 0),
        event_privacy: 'public',
        event_category_name: e.category || 'Technology',
        event_publish_enabled: true,
        chatbox_enabled: true,
        i_admin: Boolean(viewerId && e.creatorId && String(e.creatorId) === String(viewerId)),
        i_joined: myStatus ? { is_going: myStatus === 'going', is_interested: myStatus === 'interested' } : false,
    };
}

// =========================================================================
// 1. NEWSFEED & DISCOVERY (/, /popular, /discover, /saved, /scheduled, /memories, /boosted/*, /stories/archive)
// =========================================================================
async function renderNewsfeedView(req, res, next, viewName = '') {
    try {
        const cfg = req.platformConfig || {};
        const validLandings = ['nova', 'aurora', 'caelus', 'liquid', 'minimal', 'orbit', 'retro', 'studio', 'summit', 'terminal', 'vega'];
        const previewLanding = req.query && typeof req.query.landing === 'string' && validLandings.includes(req.query.landing.toLowerCase())
            ? req.query.landing.toLowerCase()
            : '';
        const shouldShowLanding = Boolean(!viewName && req.path === '/' && previewLanding);
        if (shouldShowLanding) {
            const landingSlug = previewLanding || (validLandings.includes(String(cfg.sngineOptions?.landing || '').toLowerCase()) ? String(cfg.sngineOptions.landing).toLowerCase() : 'nova');
            const { countries, genders } = await loadCountriesAndGenders();
            return res.renderNova(`index.landing.${landingSlug}.tpl`, {
                page: 'index',
                view: '',
                countries,
                genders,
                page_title: 'Grovia — Pan-African Student & Professional Network',
            });
        }
        const { countries } = await loadCountriesAndGenders();
        const countryParam = String(req.query.country || '').trim();
        const selectedCountry = (countryParam && countryParam !== 'all' && countryParam !== 'none')
            ? (countries.find((c) => c.country_id === countryParam || c.country_name.toLowerCase() === countryParam.toLowerCase() || c.country_name_native.toLowerCase() === countryParam.toLowerCase()) || null)
            : null;
        const [posts, sidebar] = await Promise.all([
            getNewsfeedPosts(req, {
                view: viewName || 'newsfeed',
                country: selectedCountry ? selectedCountry.country_name : '',
                limit: 12,
                offset: 0,
            }),
            getNewsfeedSidebarContext(req),
        ]);

        let archive = null;
        if (viewName === 'stories_archive' && req.user) {
            const { Story } = require('../models');
            const myStories = await Story.find({ authorId: req.user._id }).sort({ updatedAt: -1 }).limit(30).lean();
            const items = myStories.flatMap((s) => (s.items || []).map((it) => ({
                story_id: String(s._id),
                item_id: String(it._id),
                type: it.type || 'photo',
                preview: it.previewUrl || (it.type === 'photo' ? it.url : ''),
                background: it.background || 'aurora',
                time: it.createdAt ? new Date(it.createdAt).toISOString() : '',
            })));
            archive = { stories: items.length ? items : null };
        }

        return res.renderNova('index.tpl', {
            ...sidebar,
            page: 'index',
            view: viewName,
            countries,
            selected_country: selectedCountry,
            posts: posts.length ? posts : null,
            archive,
            page_title: viewName ? `${viewName.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())} — Grovia` : 'Grovia',
        });
    } catch (err) {
        return next(err);
    }
}

router.get('/', (req, res, next) => renderNewsfeedView(req, res, next, ''));
router.get('/recent', (req, res, next) => renderNewsfeedView(req, res, next, ''));
router.get('/popular', (req, res, next) => renderNewsfeedView(req, res, next, 'popular'));
router.get('/discover', (req, res, next) => renderNewsfeedView(req, res, next, 'discover'));
router.get('/saved', requireAuth, (req, res, next) => renderNewsfeedView(req, res, next, 'saved'));
router.get('/scheduled', requireAuth, (req, res, next) => renderNewsfeedView(req, res, next, 'scheduled'));
router.get('/memories', requireAuth, (req, res, next) => renderNewsfeedView(req, res, next, 'memories'));
router.get('/stories/archive', requireAuth, (req, res, next) => renderNewsfeedView(req, res, next, 'stories_archive'));
router.get('/boosted/posts', requireAuth, (req, res, next) => renderNewsfeedView(req, res, next, 'boosted_posts'));
router.get('/boosted/pages', requireAuth, (req, res, next) => renderNewsfeedView(req, res, next, 'boosted_pages'));
router.get('/boosted/groups', requireAuth, (req, res, next) => renderNewsfeedView(req, res, next, 'boosted_groups'));
router.get('/boosted/events', requireAuth, (req, res, next) => renderNewsfeedView(req, res, next, 'boosted_events'));

// =========================================================================
// 2. AUTHENTICATION (/signin, /signup, /signout, /reset, /activation, /started)
// =========================================================================
router.get(['/signin', '/sign-in'], async (req, res) => {
    if (req.user) return res.redirect('/');
    const { countries, genders } = await loadCountriesAndGenders();
    return res.renderNova('sign.tpl', { page: 'sign', do: 'in', countries, genders, page_title: 'Sign In — Grovia' });
});
router.get(['/signup', '/sign-up'], async (req, res) => {
    if (req.user) return res.redirect('/');
    const { countries, genders } = await loadCountriesAndGenders();
    return res.renderNova('sign.tpl', { page: 'sign', do: 'up', countries, genders, page_title: 'Create Account — Grovia' });
});
router.get(['/reset', '/forgot-password'], (req, res) => {
    return res.renderNova('reset.tpl', { page: 'reset', page_title: 'Reset Password — Grovia' });
});
router.get(['/activation', '/activation/:code'], requireAuth, (req, res) => {
    return res.renderNova('activation.tpl', { page: 'activation', page_title: 'Account Activation — Grovia' });
});
router.get(['/started', '/started/finished'], requireAuth, async (req, res, next) => {
    try {
        if (req.path === '/started/finished') {
            await User.updateOne({ _id: req.user._id }, { $set: { userStarted: true } }).catch(() => {});
            return res.redirect('/');
        }
        if (req.user.userStarted && req.query.preview !== '1') {
            return res.redirect('/');
        }
        const viewerId = String(req.user._id);
        const [{ countries, genders }, rels, suggestions, pageDocs, groupDocs] = await Promise.all([
            loadCountriesAndGenders(),
            getViewerRelations(viewerId),
            User.find({ _id: { $ne: req.user._id }, status: 'active' }).sort({ followersCount: -1, createdAt: -1 }).limit(4).lean(),
            Page.find().sort({ followersCount: -1 }).limit(4).lean(),
            Group.find().sort({ membersCount: -1 }).limit(4).lean(),
        ]);
        const newPeople = suggestions.map((u) => toSngineUser(u, rels));
        const mappedPages = pageDocs.map((p) => mapPageDoc(p, new Set(), viewerId));
        const mappedGroups = groupDocs.map((g) => mapGroupDoc(g, new Set(), viewerId));
        return res.renderNova('started.tpl', {
            page: 'started',
            countries,
            genders,
            new_people: newPeople.length ? newPeople.slice(0, 4) : null,
            friends: newPeople.length ? newPeople.slice(0, 4) : null,
            followers: null,
            pages: mappedPages.length ? mappedPages : null,
            groups: mappedGroups.length ? mappedGroups : null,
            page_title: 'Get Started — Grovia',
        });
    } catch (err) {
        return next(err);
    }
});
router.get('/signout', (req, res) => {
    req.session.destroy(() => {
        res.clearCookie('social.sid');
        res.clearCookie('grovia.sid');
        return res.redirect('/signin');
    });
});

// =========================================================================
// 3. MESSAGING (/messages, /messages/new, /messages/:cid, /messaging alias)
// =========================================================================
async function renderMessagesPage(req, res, next, forceNew = false) {
    try {
        const convs = await Conversation.find({
            'participants.userId': req.user._id,
            participants: { $elemMatch: { userId: req.user._id, isDeletedForUser: { $ne: true } } },
        })
            .populate('participants.userId', 'firstName lastName username avatarUrl lastActiveAt')
            .populate('pageId', 'displayName pageName slug avatarUrl')
            .sort({ lastMessageAt: -1 })
            .limit(40)
            .lean();
        const unreadSet = await getUnreadConversationSet(convs.map((c) => c._id), req.user._id);
        const formattedConvs = convs.map((c) => formatConversation(c, req.user._id, null, { unread: unreadSet.has(String(c._id)) }));
        const queryPageId = String(req.query.page_id || '').trim();
        const queryUid = String(req.query.uid || '').trim();
        let recipientPage = null;
        let recipientUser = null;
        let isNew = forceNew || req.params.cid === 'new' || Boolean(queryPageId) || Boolean(queryUid);
        let explicitCid = !isNew && req.params.cid && isOid(req.params.cid) ? req.params.cid : '';

        if (isOid(queryPageId)) {
            const existingPageConv = formattedConvs.find((c) => c.page_id === queryPageId);
            if (existingPageConv) {
                explicitCid = existingPageConv.conversation_id;
                isNew = false;
            } else {
                const pDoc = await Page.findById(queryPageId).lean();
                if (pDoc) recipientPage = mapPageDoc(pDoc, new Set(), String(req.user._id));
            }
        } else if (isOid(queryUid)) {
            const existingUserConv = formattedConvs.find((c) => !c.page_id && !c.multiple_recipients && c.user_id === queryUid);
            if (existingUserConv) {
                explicitCid = existingUserConv.conversation_id;
                isNew = false;
            } else {
                const uDoc = await User.findById(queryUid).lean();
                if (uDoc) recipientUser = toSngineUser(uDoc);
            }
        }

        const activeCid = explicitCid || (!isNew ? (formattedConvs[0]?.conversation_id || '') : '');
        const activeConv = formattedConvs.find((c) => c.conversation_id === activeCid) || null;
        let messages = [];
        let conversationProfile = null;
        if (activeCid && isOid(activeCid)) {
            if (explicitCid) {
                await Message.updateMany(
                    { conversationId: activeCid, readBy: { $ne: req.user._id } },
                    { $addToSet: { readBy: req.user._id } }
                ).catch(() => {});
                if (activeConv) activeConv.seen = true;
            }
            const rawMsgs = await Message.find({ conversationId: activeCid })
                .populate('senderId', 'firstName lastName username avatarUrl')
                .sort({ createdAt: 1 })
                .limit(80)
                .lean();
            messages = rawMsgs.map((m) => formatMessage(m, req.user._id, req.viewerLang || 'en', req.sngineStickers));
            if (activeConv) {
                activeConv.messages = messages;
                activeConv.total_messages = messages.length;
                const [pDoc, rels] = await Promise.all([
                    (activeConv.user_id && isOid(activeConv.user_id)) ? User.findById(activeConv.user_id).lean() : Promise.resolve(null),
                    getViewerRelations(String(req.user._id)),
                ]);
                conversationProfile = buildConversationProfile(activeConv, messages, pDoc, rels);
            }
        }
        return res.renderNova('messages.tpl', {
            page: 'messages',
            view: isNew ? 'new' : 'message',
            sub_view: (!isNew && !explicitCid) ? 'all' : '',
            conversations: formattedConvs,
            conversation: activeConv,
            conversation_profile: conversationProfile,
            recipient_page: recipientPage,
            recipient: recipientUser,
            messages,
            page_title: 'Messages — Grovia',
        });
    } catch (err) {
        return next(err);
    }
}
router.get('/messages/new', requireAuth, (req, res, next) => renderMessagesPage(req, res, next, true));
router.get(['/messages', '/messages/:cid', '/messaging'], requireAuth, (req, res, next) => renderMessagesPage(req, res, next, false));

// =========================================================================
// 4. PEOPLE, CONNECTIONS, SEARCH, NOTIFICATIONS, BIRTHDAYS
// =========================================================================
router.get(['/people', '/people/:view', '/connections'], async (req, res, next) => {
    try {
        const view = req.params.view || '';
        const viewerId = req.user ? String(req.user._id) : null;
        const [{ countries, genders }, rels, { storyUserSet, unviewedStorySet }] = await Promise.all([
            loadCountriesAndGenders(),
            getViewerRelations(viewerId),
            getActiveStories(viewerId),
        ]);

        const qText = String(req.query.query || '').trim();
        const city = String(req.query.city || '').trim();
        const countryParam = String(req.query.country || 'none').trim();
        const genderParam = String(req.query.gender || 'any').trim();
        const relationship = String(req.query.relationship || 'any').trim();
        const onlineStatus = String(req.query.online_status || 'any').trim();
        const verifiedStatus = String(req.query.verified_status || 'any').trim();

        const filter = viewerId ? { _id: { $ne: viewerId }, status: 'active' } : { status: 'active' };
        if (view === 'friends' && viewerId) filter._id = { $in: [...rels.friendsSet].filter(isOid) };
        else if (view === 'friend_requests' && viewerId) filter._id = { $in: [...rels.recvReqSet].filter(isOid) };
        else if (view === 'sent_requests' && viewerId) filter._id = { $in: [...rels.sentReqSet].filter(isOid) };
        else if (view === 'followers' && viewerId) filter._id = { $in: [...rels.followersSet].filter(isOid) };
        else if (view === 'followings' && viewerId) filter._id = { $in: [...rels.followingSet].filter(isOid) };

        if (qText) {
            const re = new RegExp(qText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.$or = [{ firstName: re }, { lastName: re }, { username: re }, { bio: re }, { designation: re }];
        }
        if (city) {
            filter.location = new RegExp(city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        }
        if (countryParam && countryParam !== 'none' && countryParam !== 'all') {
            const matchedC = countries.find((c) => c.country_id === countryParam || c.country_name.toLowerCase() === countryParam.toLowerCase());
            if (matchedC) {
                const cRe = new RegExp(matchedC.country_name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
                filter.$and = [...(filter.$and || []), { $or: [{ 'geo.country': cRe }, { location: cRe }] }];
            }
        }
        if (genderParam && genderParam !== 'any') {
            const matchedG = genders.find((g) => g.gender_id === genderParam || g.gender_code === genderParam.toLowerCase() || g.gender_name.toLowerCase() === genderParam.toLowerCase());
            if (matchedG) {
                filter.gender = new RegExp(`^${matchedG.gender_name}$`, 'i');
            }
        }
        if (relationship && relationship !== 'any') {
            filter.relationshipStatus = new RegExp(relationship.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        }
        if (onlineStatus === 'online') {
            filter.lastActiveAt = { $gte: new Date(Date.now() - 15 * 60 * 1000) };
        } else if (onlineStatus === 'offline') {
            filter.lastActiveAt = { $lt: new Date(Date.now() - 15 * 60 * 1000) };
        }
        if (verifiedStatus === 'verified') {
            filter.$and = [...(filter.$and || []), { $or: [{ isVerifiedBadge: true }, { planTier: 'pro' }] }];
        } else if (verifiedStatus === 'unverified') {
            filter.isVerifiedBadge = { $ne: true };
            filter.planTier = { $ne: 'pro' };
        }
        const ageFrom = Number(req.query.age_from || 0);
        const ageTo = Number(req.query.age_to || 0);
        if (ageFrom > 0 || ageTo > 0) {
            const now = new Date();
            const bFilter = {};
            if (ageFrom > 0) bFilter.$lte = new Date(now.getFullYear() - ageFrom, now.getMonth(), now.getDate());
            if (ageTo > 0) bFilter.$gte = new Date(now.getFullYear() - ageTo - 1, now.getMonth(), now.getDate());
            filter.birthday = bFilter;
        }

        const docs = await User.find(filter).sort({ followersCount: -1, createdAt: -1 }).limit(60).lean();
        const people = docs.map((u) => toSngineUser(u, { ...rels, storyUserSet, unviewedStorySet }));
        return res.renderNova('people.tpl', {
            page: 'people',
            view: view || (qText || city || genderParam !== 'any' || countryParam !== 'none' || ageFrom > 0 || ageTo > 0 ? 'find' : ''),
            people: people.length ? people : null,
            countries,
            genders,
            query: qText,
            city,
            country: countryParam,
            gender: genderParam,
            relationship,
            online_status: onlineStatus,
            verified_status: verifiedStatus,
            age_from: req.query.age_from || '',
            age_to: req.query.age_to || '',
            distance_value: req.query.distance_value || 5000,
            page_title: 'People — Grovia',
        });
    } catch (err) {
        return next(err);
    }
});

router.get(['/search', '/search/hashtag/:tag', '/search/hashtag/:tag/:tab', '/search/:query', '/search/:query/:tab'], async (req, res, next) => {
    try {
        const rawQuery = String(req.params.tag || req.params.query || req.query.query || req.query.q || '').trim();
        const query = rawQuery.replace(/^#/, '');
        const allowedTabs = ['posts', 'blogs', 'users', 'pages', 'groups', 'events'];
        const rawTab = String(req.params.tab || req.query.tab || 'posts').trim().toLowerCase();
        const tab = allowedTabs.includes(rawTab) ? rawTab : 'posts';
        const isHashtag = Boolean(req.params.tag || rawQuery.startsWith('#'));
        const re = query ? new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;
        const viewerId = req.user ? String(req.user._id) : null;

        const [rels, { storyUserSet, unviewedStorySet }, likedDocs, memDocs, rsvpDocs] = await Promise.all([
            getViewerRelations(viewerId),
            getActiveStories(viewerId),
            viewerId ? UserSocialMeta.find({ metaType: 'page_like', userId: viewerId }).select('nodeId').lean() : Promise.resolve([]),
            viewerId ? GroupMember.find({ userId: viewerId }).select('groupId').lean() : Promise.resolve([]),
            viewerId ? EventRsvp.find({ userId: viewerId }).lean() : Promise.resolve([]),
        ]);
        const likedSet = new Set(likedDocs.map((d) => String(d.nodeId)));
        const joinedSet = new Set(memDocs.map((d) => String(d.groupId)));
        const rsvpMap = new Map(rsvpDocs.map((r) => [String(r.eventId), r.status]));
        const relOpts = { ...rels, storyUserSet, unviewedStorySet };

        let tabResults = [];
        if (query) {
            if (tab === 'posts') {
                let matchedPosts = [];
                if (isHashtag) {
                    matchedPosts = await getNewsfeedPosts(req, { hashtag: query, limit: 30 });
                    if (!matchedPosts.length) {
                        const allRecent = await getNewsfeedPosts(req, { limit: 40 });
                        matchedPosts = allRecent.filter((p) => re && re.test(`${p.text_plain || ''} ${p.text || ''}`));
                    }
                } else {
                    const allRecent = await getNewsfeedPosts(req, { limit: 40 });
                    matchedPosts = allRecent.filter((p) => re && (
                        re.test(p.text_plain || '')
                        || re.test(p.post_author_name || '')
                        || re.test(p.location || '')
                    ));
                }
                tabResults = matchedPosts;
            } else if (tab === 'blogs') {
                const blogs = await BlogPost.find({ $or: [{ title: re }, { excerpt: re }, { bodyHtml: re }, { tags: re }] })
                    .populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier')
                    .sort({ createdAt: -1 })
                    .limit(24)
                    .lean();
                tabResults = blogs.map(formatBlogAsSnginePost);
            } else if (tab === 'users') {
                const users = await User.find({
                    status: 'active',
                    $or: [{ firstName: re }, { lastName: re }, { username: re }, { bio: re }, { designation: re }, { location: re }],
                }).limit(30).lean();
                tabResults = users.map((u) => toSngineUser(u, relOpts));
            } else if (tab === 'pages') {
                const pages = await Page.find({ $or: [{ displayName: re }, { pageName: re }, { about: re }, { category: re }] }).limit(24).lean();
                tabResults = pages.map((p) => mapPageDoc(p, likedSet, viewerId));
            } else if (tab === 'groups') {
                const groups = await Group.find({ $or: [{ name: re }, { description: re }, { category: re }] }).limit(24).lean();
                tabResults = groups.map((g) => mapGroupDoc(g, joinedSet, viewerId));
            } else if (tab === 'events') {
                const events = await Event.find({ $or: [{ title: re }, { description: re }, { location: re }, { category: re }] }).limit(24).lean();
                tabResults = events.map((e) => mapEventDoc(e, rsvpMap, viewerId));
            }
        }

        return res.renderNova('search.tpl', {
            page: 'search',
            tab,
            query,
            hashtag: isHashtag,
            is_hashtag: isHashtag,
            results: tabResults.length ? tabResults : null,
            page_title: query ? `${isHashtag ? '#' : ''}${query} — Search — Grovia` : 'Search — Grovia',
        });
    } catch (err) {
        return next(err);
    }
});

router.get('/notifications', requireAuth, async (req, res, next) => {
    try {
        const docs = await Notification.find({ recipientId: req.user._id }).populate('latestActorId', 'firstName lastName username avatarUrl').sort({ createdAt: -1 }).limit(60).lean();
        const notifications = docs.map((n) => ({
            notification_id: String(n._id),
            seen: Boolean(n.isRead),
            url: n.actionUrl || '/',
            message: n.message || 'Activity',
            time: n.createdAt ? new Date(n.createdAt).toISOString() : '',
            user_fullname: n.latestActorId ? `${n.latestActorId.firstName} ${n.latestActorId.lastName}`.trim() : 'Grovia',
            user_picture: n.latestActorId?.avatarUrl || '/images/avatar/placeholder.jpg',
        }));
        return res.renderNova('notifications.tpl', { page: 'notifications', notifications: notifications.length ? notifications : null, page_title: 'Notifications — Grovia' });
    } catch (err) {
        return next(err);
    }
});

router.get(['/birthdays', '/celebration'], async (req, res, next) => {
    try {
        const users = await User.find({ status: 'active', 'privacyPrefs.hideBirthday': { $ne: true } }).limit(30).lean();
        const list = users.map((u) => toSngineUser(u));
        return res.renderNova('birthdays.tpl', {
            page: 'birthdays',
            birthdays_today: list.slice(0, 5),
            birthdays_upcoming: list.slice(5, 15),
            page_title: 'Birthdays — Grovia',
        });
    } catch (err) {
        return next(err);
    }
});

// =========================================================================
// 5. POSTS (UNIVERSAL RESOLVER: Post + Job + Course + Funding + Offer + Product + Blog), PHOTOS, REELS, WATCH, SHARE, EMBED
// =========================================================================
async function resolveUniversalPost(id, req) {
    if (!isOid(id)) return null;
    const viewerId = req.user ? String(req.user._id) : null;
    const isAdmin = Boolean(req.user && ['admin', 'super_admin', 'moderator'].includes(req.user.role));
    const commentsRaw = await Comment.find({ targetId: id }).populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').sort({ createdAt: -1 }).limit(40).lean();
    const commentsMapped = commentsRaw.map((c) => toSngineComment(c, viewerId));

    const postDoc = await Post.findById(id).populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').lean();
    if (postDoc) {
        if (postDoc.listingRef && postDoc.listingRef.refId) {
            const inner = await resolveUniversalPost(String(postDoc.listingRef.refId), req);
            if (inner) return inner;
        }
        const commentsMap = new Map([[String(id), commentsMapped]]);
        const liveStreamMap = new Map();
        if (postDoc.type === 'live') {
            const ls = await LiveStream.findOne({ postId: postDoc._id }).lean().catch(() => null);
            if (ls) liveStreamMap.set(String(postDoc._id), ls);
        }
        return toSnginePost(postDoc, { viewerId, isAdmin, viewerLang: req.viewerLang || 'en', commentsMap, liveStreamMap });
    }

    const [job, course, fund, offer, prod, blog, liveStream] = await Promise.all([
        JobListing.findById(id).populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').lean(),
        CourseListing.findById(id).populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').lean(),
        FundingCampaign.findById(id).populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').lean(),
        OfferListing.findById(id).populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').lean(),
        MarketProduct.findById(id).populate('sellerId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').lean(),
        BlogPost.findById(id).populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').lean(),
        LiveStream.findById(id).populate('hostId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').lean(),
    ]);

    let formatted = null;
    if (job) formatted = formatJobAsSnginePost(job, viewerId, isAdmin);
    else if (course) formatted = formatCourseAsSnginePost(course, viewerId, isAdmin);
    else if (fund) formatted = formatFundingAsSnginePost(fund, viewerId, isAdmin);
    else if (offer) formatted = formatOfferAsSnginePost(offer, viewerId, isAdmin);
    else if (prod) formatted = formatProductAsSnginePost(prod, viewerId, isAdmin);
    else if (blog) formatted = formatBlogAsSnginePost(blog, viewerId, isAdmin);
    else if (liveStream) {
        if (liveStream.postId && isOid(liveStream.postId)) {
            const linkedPost = await Post.findById(liveStream.postId).populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').lean();
            if (linkedPost) {
                const commentsMap = new Map([[String(linkedPost._id), commentsMapped]]);
                const liveStreamMap = new Map([[String(linkedPost._id), liveStream]]);
                return toSnginePost(linkedPost, { viewerId, isAdmin, viewerLang: req.viewerLang || 'en', commentsMap, liveStreamMap });
            }
        }
        const h = liveStream.hostId && typeof liveStream.hostId === 'object' ? liveStream.hostId : null;
        const hName = h ? ([h.firstName, h.lastName].filter(Boolean).join(' ') || h.username) : 'Grovia Creator';
        const thumb = (liveStream.videoThumbnail && liveStream.videoThumbnail !== 'data:,') ? liveStream.videoThumbnail : '/images/events/01.jpg';
        const catRaw = String(liveStream.categoryId || liveStream.category || '').trim();
        formatted = {
            post_id: String(liveStream.postId || liveStream._id),
            share_link: `/posts/${liveStream.postId || liveStream._id}`,
            post_type: 'live',
            can_get_details: true,
            user_type: 'user',
            user_id: h ? String(h._id) : '',
            post_author_id: h ? String(h._id) : '',
            post_author_name: hName,
            post_author_url: h ? `/${h.username}` : '/',
            post_author_picture: h?.avatarUrl || '/images/avatar/placeholder.jpg',
            post_author_verified: Boolean(h?.isVerifiedBadge || h?.planTier === 'pro'),
            text: liveStream.description || liveStream.title || 'Live on Grovia',
            text_plain: liveStream.description || liveStream.title || 'Live on Grovia',
            time: liveStream.startedAt ? new Date(liveStream.startedAt).toISOString() : (liveStream.createdAt ? new Date(liveStream.createdAt).toISOString() : new Date().toISOString()),
            privacy: 'public',
            reactions: { like: 0, love: 0, haha: 0, yay: 0, wow: 0, sad: 0, angry: 0 },
            reactions_total_count: 0,
            reactions_total_count_formatted: '0',
            shares: 0,
            shares_formatted: '0',
            manage_post: Boolean(viewerId && (String(liveStream.hostId?._id || liveStream.hostId) === viewerId || isAdmin)),
            author_id: h ? String(h._id) : '',
            live: {
                live_id: String(liveStream._id),
                live_title: liveStream.title || 'Live on Grovia',
                video_thumbnail: thumb,
                live_ended: !liveStream.isLive,
                live_recorded: false,
                live_viewers: Math.max(1, (liveStream.viewers || []).length),
                category_name: catRaw && !isOid(catRaw) ? catRaw : '',
            },
        };
    }

    if (formatted) {
        formatted.post_comments = commentsMapped;
        formatted.comments = commentsMapped.length;
        formatted.comments_count = commentsMapped.length;
        formatted.comments_formatted = fmtNumShort(commentsMapped.length);
    }
    return formatted;
}

router.get('/posts/:id', async (req, res, next) => {
    try {
        const post = await resolveUniversalPost(req.params.id, req);
        if (!post) return res.status(404).renderNova('404.tpl', { page: '404', page_title: 'Post Not Found — Grovia' }, 404);
        return res.renderNova('post.tpl', { page: 'post', post, page_title: `${post.post_author_name} on Grovia` });
    } catch (err) {
        return next(err);
    }
});

router.get('/photos/:id', async (req, res, next) => {
    try {
        const pid = String(req.params.id || '').split('_')[0];
        const post = await resolveUniversalPost(pid, req);
        return res.renderNova('photo.tpl', {
            page: 'photo',
            post: post || {},
            photo: (post && post.photos && post.photos[0]) || { photo_id: req.params.id, source: '/images/post/4by3/01.jpg' },
            page_title: 'Photo — Grovia',
        });
    } catch (err) {
        return next(err);
    }
});

router.get(['/reels', '/reels/:id'], async (req, res, next) => {
    try {
        let posts = await getNewsfeedPosts(req, { view: 'reels', limit: 24 });
        if (req.params.id && isOid(req.params.id)) {
            const idx = posts.findIndex((p) => p.post_id === req.params.id);
            if (idx > 0) posts = [posts[idx], ...posts.slice(0, idx), ...posts.slice(idx + 1)];
        }
        // Guarantee every reel post carries reel object even if type was video
        posts = posts.map((p) => {
            if (!p.reel && p.video) {
                return { ...p, post_type: 'reel', reel: { reel_id: p.post_id, source: p.video.source, thumbnail: p.video.thumbnail, views: p.video.views || 0 } };
            }
            return p;
        }).filter((p) => p.reel && p.reel.source);
        return res.renderNova('reels.tpl', {
            page: 'reels',
            view: req.params.id ? 'reel' : '',
            tab: String(req.query.tab || 'for_you'),
            posts: posts.length ? posts : null,
            page_title: 'Reels — Grovia',
        });
    } catch (err) {
        return next(err);
    }
});

router.get(['/watch', '/watch/following', '/watch/manage', '/watch/category/:catId', '/watch/category/:catId/:catSlug', '/videos', '/post-videos'], async (req, res, next) => {
    try {
        const [{ countries }, categories, posts] = await Promise.all([
            loadCountriesAndGenders(),
            loadDomainCategories('videos'),
            getNewsfeedPosts(req, { view: 'watch', limit: 24 }),
        ]);
        const view = req.path.includes('/following') ? 'following'
            : (req.path.includes('/manage') ? 'manage' : (req.params.catId ? 'category' : ''));
        const currentCategory = req.params.catId
            ? categories.find((c) => c.category_id === req.params.catId || c.category_url === req.params.catSlug) || null
            : null;
        return res.renderNova('watch.tpl', {
            page: 'watch',
            view,
            current_category: currentCategory,
            posts: posts.length ? posts : null,
            categories,
            countries,
            page_title: currentCategory ? `${currentCategory.category_name} — Grovia Watch` : 'Watch — Grovia',
        });
    } catch (err) {
        return next(err);
    }
});

router.get('/share', (req, res) => res.renderNova('share.tpl', { page: 'share', url: req.query.url || '', page_title: 'Share on Grovia' }));
router.get('/embed/:id', async (req, res) => {
    const post = await resolveUniversalPost(req.params.id, req);
    return res.renderNova('embed.tpl', { page: 'embed', post: post || {}, page_title: 'Grovia Embed' });
});

// =========================================================================
// 6. COMMUNITIES: PAGES, GROUPS, EVENTS, FORUMS, MERITS
// =========================================================================
async function renderPagesList(req, res, next, view = '') {
    try {
        const viewerId = req.user ? String(req.user._id) : null;
        const [{ countries }, categories, likedDocs] = await Promise.all([
            loadCountriesAndGenders(),
            loadDomainCategories('pages'),
            viewerId ? UserSocialMeta.find({ metaType: 'page_like', userId: viewerId }).select('nodeId').lean() : Promise.resolve([]),
        ]);
        const likedSet = new Set(likedDocs.map((l) => String(l.nodeId)));
        const filter = {};
        let currentCategory = null;
        if (view === 'manage' && viewerId) filter.ownerId = viewerId;
        else if (view === 'liked' && viewerId) filter._id = { $in: [...likedSet].filter(isOid) };
        else if (view === 'category' && req.params.catId) {
            currentCategory = categories.find((c) => c.category_id === req.params.catId || c.category_url === req.params.catSlug) || null;
            if (currentCategory) filter.category = new RegExp(`^${currentCategory.category_name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
        }
        const q = String(req.query.query || '').trim();
        const countryParam = String(req.query.country || '').trim();
        const langParam = String(req.query.language || '').trim();
        const enabledLangs = req.sngineEnabledLanguages || [];
        const selectedCountry = (countryParam && countryParam !== 'all' && countryParam !== 'none')
            ? (countries.find((c) => c.country_id === countryParam || c.country_name.toLowerCase() === countryParam.toLowerCase() || c.country_name_native.toLowerCase() === countryParam.toLowerCase()) || null)
            : null;
        const selectedLanguage = (langParam && langParam !== 'all' && langParam !== 'none')
            ? (enabledLangs.find((l) => l.code === langParam || l.short === langParam.toLowerCase()) || null)
            : null;
        if (q) {
            const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.$or = [{ displayName: re }, { pageName: re }, { about: re }];
        }
        if (selectedCountry) {
            const cRe = new RegExp(selectedCountry.country_name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.$and = [...(filter.$and || []), { $or: [{ country: cRe }, { location: cRe }, { about: cRe }] }];
        }
        if (selectedLanguage && selectedLanguage.short !== 'en') {
            const lRe = new RegExp(selectedLanguage.code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.language = lRe;
        }
        const docs = await Page.find(filter).sort({ followersCount: -1, createdAt: -1 }).limit(60).lean();
        const pages = docs.map((p) => mapPageDoc(p, likedSet, viewerId));
        const viewTitleMap = { liked: 'Liked Pages', manage: 'My Pages', category: currentCategory?.category_name || 'Pages', '': 'Discover Pages' };
        return res.renderNova('pages.tpl', {
            page: 'pages',
            view,
            view_title: viewTitleMap[view] || 'Pages',
            total: pages.length,
            pages: pages.length ? pages : null,
            promoted_pages: null,
            categories,
            current_category: currentCategory,
            countries,
            selected_country: selectedCountry,
            selected_language: selectedLanguage,
            languages: enabledLangs,
            get: view === 'liked' ? 'liked_pages' : (view === 'manage' ? 'manage_pages' : 'suggested_pages'),
            page_title: `${viewTitleMap[view] || 'Pages'} — Grovia`,
        });
    } catch (err) { return next(err); }
}

router.get('/pages', (req, res, next) => renderPagesList(req, res, next, ''));
router.get('/pages/liked', requireAuth, (req, res, next) => renderPagesList(req, res, next, 'liked'));
router.get('/pages/manage', requireAuth, (req, res, next) => renderPagesList(req, res, next, 'manage'));
router.get(['/pages/category/:catId', '/pages/category/:catId/:catSlug'], (req, res, next) => renderPagesList(req, res, next, 'category'));

router.get(['/pages/:slug', '/pages/:slug/:view', '/pages/:slug/:view/:sub_view'], async (req, res, next) => {
    try {
        const doc = await Page.findOne({ slug: req.params.slug }).lean() || (isOid(req.params.slug) ? await Page.findById(req.params.slug).lean() : null);
        if (!doc) return res.status(404).renderNova('404.tpl', { page: '404', page_title: 'Page Not Found — Grovia' }, 404);
        const viewerId = req.user ? String(req.user._id) : null;
        const [posts, likedDoc, categories, { countries }] = await Promise.all([
            getNewsfeedPosts(req, { pageId: doc._id, view: 'posts_page' }),
            viewerId ? UserSocialMeta.findOne({ metaType: 'page_like', userId: viewerId, nodeId: doc._id }).lean() : Promise.resolve(null),
            loadDomainCategories('pages'),
            loadCountriesAndGenders(),
        ]);
        const likedSet = likedDoc ? new Set([String(doc._id)]) : new Set();
        const spage = {
            ...mapPageDoc(doc, likedSet, viewerId),
            photos: posts.flatMap((p) => p.photos || []).slice(0, 12),
            albums: [],
            videos: posts.filter((p) => p.video).map((p) => p.video),
            videos_count: posts.filter((p) => p.video).length,
            reels: posts.filter((p) => p.reel).map((p) => p.reel),
            reels_count: posts.filter((p) => p.reel).length,
            reviews: [],
            reviews_count: 0,
            events: [],
            subscribers: [],
            subscribers_count: 0,
        };
        return res.renderNova('page.tpl', {
            page: 'page',
            view: req.params.view || '',
            sub_view: req.params.sub_view || '',
            get: 'posts_page',
            spage,
            posts: posts.length ? posts : null,
            categories,
            countries,
            languages: req.sngineEnabledLanguages || [],
            page_title: `${spage.page_title} — Grovia`,
        });
    } catch (err) { return next(err); }
});

async function renderGroupsList(req, res, next, view = '') {
    try {
        const viewerId = req.user ? String(req.user._id) : null;
        const [{ countries }, categories, memDocs] = await Promise.all([
            loadCountriesAndGenders(),
            loadDomainCategories('groups'),
            viewerId ? GroupMember.find({ userId: viewerId }).select('groupId').lean() : Promise.resolve([]),
        ]);
        const joinedSet = new Set(memDocs.map((m) => String(m.groupId)));
        const filter = {};
        let currentCategory = null;
        if (view === 'manage' && viewerId) filter.creatorId = viewerId;
        else if (view === 'joined' && viewerId) filter._id = { $in: [...joinedSet].filter(isOid) };
        else if (view === 'category' && req.params.catId) {
            currentCategory = categories.find((c) => c.category_id === req.params.catId || c.category_url === req.params.catSlug) || null;
            if (currentCategory) filter.category = new RegExp(`^${currentCategory.category_name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
        }
        const q = String(req.query.query || '').trim();
        const countryParam = String(req.query.country || '').trim();
        const langParam = String(req.query.language || '').trim();
        const privacyParam = String(req.query.privacy || '').trim().toLowerCase();
        const enabledLangs = req.sngineEnabledLanguages || [];
        const selectedCountry = (countryParam && countryParam !== 'all' && countryParam !== 'none')
            ? (countries.find((c) => c.country_id === countryParam || c.country_name.toLowerCase() === countryParam.toLowerCase() || c.country_name_native.toLowerCase() === countryParam.toLowerCase()) || null)
            : null;
        const selectedLanguage = (langParam && langParam !== 'all' && langParam !== 'none')
            ? (enabledLangs.find((l) => l.code === langParam || l.short === langParam.toLowerCase()) || null)
            : null;
        if (q) {
            const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.$or = [{ name: re }, { description: re }, { category: re }];
        }
        if (selectedCountry) {
            const cRe = new RegExp(selectedCountry.country_name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.$and = [...(filter.$and || []), { $or: [{ country: cRe }, { location: cRe }, { description: cRe }] }];
        }
        if (selectedLanguage && selectedLanguage.short !== 'en') {
            filter.language = new RegExp(selectedLanguage.code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        }
        if (['public', 'private', 'closed', 'secret'].includes(privacyParam)) {
            filter.privacy = privacyParam === 'closed' ? 'private' : privacyParam;
        }
        const docs = await Group.find(filter).sort({ membersCount: -1, createdAt: -1 }).limit(60).lean();
        const groups = docs.map((g) => mapGroupDoc(g, joinedSet, viewerId));
        const viewTitleMap = { joined: 'Joined Groups', manage: 'My Groups', category: currentCategory?.category_name || 'Groups', '': 'Discover Groups' };
        return res.renderNova('groups.tpl', {
            page: 'groups',
            view,
            view_title: viewTitleMap[view] || 'Groups',
            total: groups.length,
            groups: groups.length ? groups : null,
            promoted_groups: null,
            categories,
            current_category: currentCategory,
            countries,
            selected_country: selectedCountry,
            selected_language: selectedLanguage,
            languages: enabledLangs,
            get: view === 'joined' ? 'joined_groups' : (view === 'manage' ? 'manage_groups' : 'suggested_groups'),
            page_title: `${viewTitleMap[view] || 'Groups'} — Grovia`,
        });
    } catch (err) { return next(err); }
}

router.get('/groups', (req, res, next) => renderGroupsList(req, res, next, ''));
router.get('/groups/joined', requireAuth, (req, res, next) => renderGroupsList(req, res, next, 'joined'));
router.get('/groups/manage', requireAuth, (req, res, next) => renderGroupsList(req, res, next, 'manage'));
router.get(['/groups/category/:catId', '/groups/category/:catId/:catSlug'], (req, res, next) => renderGroupsList(req, res, next, 'category'));

router.get(['/groups/:slug', '/groups/:slug/:view', '/groups/:slug/:view/:sub_view'], async (req, res, next) => {
    try {
        const doc = await Group.findOne({ slug: req.params.slug }).lean() || (isOid(req.params.slug) ? await Group.findById(req.params.slug).lean() : null);
        if (!doc) return res.status(404).renderNova('404.tpl', { page: '404', page_title: 'Group Not Found — Grovia' }, 404);
        const viewerId = req.user ? String(req.user._id) : null;
        const [posts, members, categories, { countries }] = await Promise.all([
            getNewsfeedPosts(req, { groupId: doc._id, view: 'posts_group' }),
            GroupMember.find({ groupId: doc._id }).populate('userId', 'firstName lastName username avatarUrl isVerifiedBadge').limit(40).lean(),
            loadDomainCategories('groups'),
            loadCountriesAndGenders(),
        ]);
        const isMember = viewerId && members.some((m) => m.userId && String(m.userId._id) === viewerId);
        const joinedSet = isMember ? new Set([String(doc._id)]) : new Set();
        const group = {
            ...mapGroupDoc(doc, joinedSet, viewerId),
            group_members: Math.max(doc.membersCount || 0, members.length),
            members: members.filter((m) => m.userId).map((m) => toSngineUser(m.userId)),
            photos: posts.flatMap((p) => p.photos || []).slice(0, 12),
            albums: [],
            videos: posts.filter((p) => p.video).map((p) => p.video),
            videos_count: posts.filter((p) => p.video).length,
            reels: posts.filter((p) => p.reel).map((p) => p.reel),
            reels_count: posts.filter((p) => p.reel).length,
            reviews: [],
            reviews_count: 0,
            events: [],
            subscribers: [],
            subscribers_count: 0,
        };
        return res.renderNova('group.tpl', {
            page: 'group',
            view: req.params.view || '',
            sub_view: req.params.sub_view || '',
            get: req.query.pending !== undefined ? 'posts_group_pending' : 'posts_group',
            group,
            posts: posts.length ? posts : null,
            categories,
            countries,
            languages: req.sngineEnabledLanguages || [],
            page_title: `${group.group_title} — Grovia`,
        });
    } catch (err) { return next(err); }
});

async function renderEventsList(req, res, next, view = '') {
    try {
        const viewerId = req.user ? String(req.user._id) : null;
        const [{ countries }, categories, rsvpDocs] = await Promise.all([
            loadCountriesAndGenders(),
            loadDomainCategories('events'),
            viewerId ? EventRsvp.find({ userId: viewerId }).lean() : Promise.resolve([]),
        ]);
        const rsvpMap = new Map(rsvpDocs.map((r) => [String(r.eventId), r.status]));
        const filter = {};
        let currentCategory = null;
        if (view === 'manage' && viewerId) filter.creatorId = viewerId;
        else if (view === 'going' && viewerId) filter._id = { $in: rsvpDocs.filter((r) => r.status === 'going').map((r) => r.eventId) };
        else if (view === 'interested' && viewerId) filter._id = { $in: rsvpDocs.filter((r) => r.status === 'interested').map((r) => r.eventId) };
        else if (view === 'category' && req.params.catId) {
            currentCategory = categories.find((c) => c.category_id === req.params.catId || c.category_url === req.params.catSlug) || null;
            if (currentCategory) filter.category = new RegExp(`^${currentCategory.category_name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
        }
        const q = String(req.query.query || '').trim();
        const countryParam = String(req.query.country || '').trim();
        const langParam = String(req.query.language || '').trim();
        const enabledLangs = req.sngineEnabledLanguages || [];
        const selectedCountry = (countryParam && countryParam !== 'all' && countryParam !== 'none')
            ? (countries.find((c) => c.country_id === countryParam || c.country_name.toLowerCase() === countryParam.toLowerCase() || c.country_name_native.toLowerCase() === countryParam.toLowerCase()) || null)
            : null;
        const selectedLanguage = (langParam && langParam !== 'all' && langParam !== 'none')
            ? (enabledLangs.find((l) => l.code === langParam || l.short === langParam.toLowerCase()) || null)
            : null;
        if (q) {
            const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.$or = [{ title: re }, { description: re }, { location: re }];
        }
        if (selectedCountry) {
            const cRe = new RegExp(selectedCountry.country_name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.$and = [...(filter.$and || []), { $or: [{ location: cRe }, { description: cRe }] }];
        }
        const docs = await Event.find(filter).sort({ startAt: 1 }).limit(60).lean();
        const events = docs.map((e) => mapEventDoc(e, rsvpMap, viewerId));
        const viewTitleMap = { going: 'Going Events', interested: 'Interested Events', invited: 'Invited Events', manage: 'My Events', category: currentCategory?.category_name || 'Events', '': 'Discover Events' };
        return res.renderNova('events.tpl', {
            page: 'events',
            view,
            view_title: viewTitleMap[view] || 'Events',
            total: events.length,
            events: events.length ? events : null,
            promoted_events: null,
            categories,
            current_category: currentCategory,
            countries,
            selected_country: selectedCountry,
            selected_language: selectedLanguage,
            languages: enabledLangs,
            page_title: `${viewTitleMap[view] || 'Events'} — Grovia`,
        });
    } catch (err) { return next(err); }
}

router.get('/events', (req, res, next) => renderEventsList(req, res, next, ''));
router.get('/events/going', requireAuth, (req, res, next) => renderEventsList(req, res, next, 'going'));
router.get('/events/interested', requireAuth, (req, res, next) => renderEventsList(req, res, next, 'interested'));
router.get('/events/invited', requireAuth, (req, res, next) => renderEventsList(req, res, next, 'invited'));
router.get('/events/manage', requireAuth, (req, res, next) => renderEventsList(req, res, next, 'manage'));
router.get(['/events/category/:catId', '/events/category/:catId/:catSlug'], (req, res, next) => renderEventsList(req, res, next, 'category'));

router.get(['/events/:id', '/events/:id/:view', '/events/:id/:view/:sub_view'], async (req, res, next) => {
    try {
        const doc = isOid(req.params.id) ? await Event.findById(req.params.id).lean() : await Event.findOne({ slug: req.params.id }).lean();
        if (!doc) return res.status(404).renderNova('404.tpl', { page: '404', page_title: 'Event Not Found — Grovia' }, 404);
        const viewerId = req.user ? String(req.user._id) : null;
        const [posts, rsvps, categories, { countries }] = await Promise.all([
            getNewsfeedPosts(req, { eventId: doc._id, view: 'posts_event' }),
            EventRsvp.find({ eventId: doc._id }).populate('userId', 'firstName lastName username avatarUrl').limit(40).lean(),
            loadDomainCategories('events'),
            loadCountriesAndGenders(),
        ]);
        const myRsvp = viewerId ? rsvps.find((r) => r.userId && String(r.userId._id) === viewerId) : null;
        const rsvpMap = myRsvp ? new Map([[String(doc._id), myRsvp.status]]) : new Map();
        const event = {
            ...mapEventDoc(doc, rsvpMap, viewerId),
            members: rsvps.filter((r) => r.userId).map((r) => toSngineUser(r.userId)),
            photos: posts.flatMap((p) => p.photos || []).slice(0, 12),
            albums: [],
            videos: posts.filter((p) => p.video).map((p) => p.video),
            reels: posts.filter((p) => p.reel).map((p) => p.reel),
            reviews: [],
        };
        return res.renderNova('event.tpl', {
            page: 'event',
            view: req.params.view || '',
            sub_view: req.params.sub_view || '',
            get: 'posts_event',
            event,
            categories,
            countries,
            languages: req.sngineEnabledLanguages || [],
            posts: posts.length ? posts : null,
            page_title: `${event.event_title} — Grovia`,
        });
    } catch (err) { return next(err); }
});

async function renderForumsPage(req, res, next, forcedView = '') {
    try {
        const allForums = await Forum.find()
            .populate('threads.authorId', 'firstName lastName username avatarUrl isVerifiedBadge')
            .populate('threads.replies.authorId', 'firstName lastName username avatarUrl isVerifiedBadge')
            .sort({ order: 1 })
            .lean();
        const viewerId = req.user ? String(req.user._id) : null;
        const mapThread = (t, f) => {
            const auth = t.authorId && typeof t.authorId === 'object' ? t.authorId : null;
            return {
                thread_id: String(t._id),
                forum_id: String(f._id),
                title: t.title,
                title_url: encodeURIComponent(String(t.title || 'thread').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)),
                text: t.text,
                views: t.views || 0,
                replies: (t.replies || []).length,
                thread_replies: (t.replies || []).length,
                is_pinned: Boolean(t.isPinned),
                is_locked: Boolean(t.isLocked),
                time: t.createdAt ? new Date(t.createdAt).toISOString() : '',
                author_id: auth ? String(auth._id) : '',
                author_name: auth ? `${auth.firstName} ${auth.lastName}`.trim() : 'Member',
                author_url: auth ? `/${auth.username}` : '/',
                author_picture: auth?.avatarUrl || '/images/avatar/placeholder.jpg',
                manage_thread: Boolean(viewerId && auth && String(auth._id) === viewerId),
                forum: { forum_id: String(f._id), forum_name: f.name, title_url: f.slug || String(f._id) },
            };
        };

        const mappedForums = allForums.map((f) => ({
            forum_id: String(f._id),
            forum_name: f.name,
            title_url: f.slug || String(f._id),
            forum_description: f.description || '',
            total_threads: (f.threads || []).length,
            total_replies: (f.threads || []).reduce((s, t) => s + (t.replies || []).length, 0),
            childs: [],
            threads: (f.threads || []).map((t) => mapThread(t, f)),
        }));

        const allThreads = mappedForums.flatMap((f) => f.threads);
        const totalReplies = mappedForums.reduce((s, f) => s + f.total_replies, 0);
        const onlineUsersDocs = await User.find({ status: 'active' }).sort({ lastActiveAt: -1 }).limit(12).lean();

        let view = forcedView || '';
        let activeForum = null;
        let activeThread = null;
        let replies = [];
        let threads = allThreads;

        if (view === 'thread' && req.params.id) {
            for (const f of allForums) {
                const rawT = (f.threads || []).find((t) => String(t._id) === String(req.params.id));
                if (rawT) {
                    activeForum = mappedForums.find((mf) => mf.forum_id === String(f._id));
                    activeThread = mapThread(rawT, f);
                    replies = (rawT.replies || []).map((r) => {
                        const ra = r.authorId && typeof r.authorId === 'object' ? r.authorId : null;
                        return {
                            reply_id: String(r._id),
                            text: r.text,
                            time: r.createdAt ? new Date(r.createdAt).toISOString() : '',
                            author_name: ra ? `${ra.firstName} ${ra.lastName}`.trim() : 'Member',
                            author_url: ra ? `/${ra.username}` : '/',
                            author_picture: ra?.avatarUrl || '/images/avatar/placeholder.jpg',
                            manage_reply: Boolean(viewerId && ra && String(ra._id) === viewerId),
                        };
                    });
                    activeThread.replies = replies;
                    activeThread.suggested_threads = allThreads.filter((t) => t.thread_id !== activeThread.thread_id).slice(0, 5);
                    break;
                }
            }
            if (!activeThread) return res.status(404).renderNova('404.tpl', { page: '404', page_title: 'Thread Not Found — Grovia' }, 404);
        } else if (view === 'forum' && req.params.id) {
            activeForum = mappedForums.find((mf) => mf.forum_id === String(req.params.id) || mf.title_url === String(req.params.id)) || mappedForums[0] || null;
            threads = activeForum ? activeForum.threads : [];
        } else if (view === 'my-threads' && viewerId) {
            threads = allThreads.filter((t) => t.author_id === viewerId);
        }

        return res.renderNova('forums.tpl', {
            page: 'forums',
            view,
            forums: mappedForums,
            forum: activeForum,
            thread: activeThread,
            threads: threads.length ? threads : null,
            recent_threads: allThreads.slice(0, 8),
            replies: replies.length ? replies : null,
            insights: { forums: mappedForums.length, threads: allThreads.length, replies: totalReplies },
            online_users: onlineUsersDocs.map((u) => toSngineUser(u)),
            page_title: activeThread ? `${activeThread.title} — Grovia Forums` : (activeForum ? `${activeForum.forum_name} — Grovia Forums` : 'Forums — Grovia'),
        });
    } catch (err) { return next(err); }
}

router.get('/forums', (req, res, next) => renderForumsPage(req, res, next, ''));
router.get('/forums/recent', (req, res, next) => renderForumsPage(req, res, next, 'recent'));
router.get('/forums/my-threads', requireAuth, (req, res, next) => renderForumsPage(req, res, next, 'my-threads'));
router.get('/forums/my-replies', requireAuth, (req, res, next) => renderForumsPage(req, res, next, 'my-replies'));
router.get(['/forums/search', '/forums/search-results'], (req, res, next) => renderForumsPage(req, res, next, 'search'));
router.get(['/forums/new-thread', '/forums/new-thread/:id'], requireAuth, (req, res, next) => renderForumsPage(req, res, next, 'new-thread'));
router.get(['/forums/thread/:id', '/forums/thread/:id/:slug'], (req, res, next) => renderForumsPage(req, res, next, 'thread'));
router.get(['/forums/:id', '/forums/:id/:slug'], (req, res, next) => renderForumsPage(req, res, next, 'forum'));

router.get('/merits', async (req, res, next) => {
    try {
        const meritCats = await loadDomainCategories('merits');
        const catParam = String(req.query.category || '').trim();
        const startParam = String(req.query.start_date || '').trim();
        const endParam = String(req.query.end_date || '').trim();
        const mFilter = {};
        if (catParam && catParam !== 'all') {
            const matchedCat = meritCats.find((c) => c.category_id === catParam || c.category_name.toLowerCase() === catParam.toLowerCase());
            if (matchedCat) mFilter.category = new RegExp(`^${matchedCat.category_name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
            else mFilter.category = new RegExp(catParam.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        }
        if (startParam || endParam) {
            mFilter.createdAt = {};
            if (startParam) {
                const sd = new Date(startParam);
                if (!Number.isNaN(sd.getTime())) mFilter.createdAt.$gte = sd;
            }
            if (endParam) {
                const ed = new Date(`${endParam}T23:59:59.999Z`);
                if (!Number.isNaN(ed.getTime())) mFilter.createdAt.$lte = ed;
            }
            if (!Object.keys(mFilter.createdAt).length) delete mFilter.createdAt;
        }
        const [meritsDocs, usersDocs] = await Promise.all([
            Merit.find(mFilter).populate('senderId', 'firstName lastName username avatarUrl isVerifiedBadge').populate('recipientIds', 'firstName lastName username avatarUrl isVerifiedBadge').sort({ createdAt: -1 }).limit(100).lean(),
            User.find({ status: 'active' }).limit(20).lean(),
        ]);
        const tally = new Map();
        for (const m of meritsDocs) {
            for (const rec of m.recipientIds || []) {
                const uid = String(rec._id || rec);
                const prev = tally.get(uid) || { user: rec, count: 0 };
                prev.count += 1;
                tally.set(uid, prev);
            }
        }
        let ranked = [...tally.values()]
            .filter((x) => x.user && typeof x.user === 'object')
            .sort((a, b) => b.count - a.count)
            .map((x) => ({ ...toSngineUser(x.user), count: x.count }));
        const hasFilter = Boolean((catParam && catParam !== 'all') || startParam || endParam);
        if (!ranked.length && !hasFilter) {
            ranked = usersDocs.slice(0, 5).map((u, idx) => ({ ...toSngineUser(u), count: Math.max(1, 5 - idx) }));
        }
        const now = new Date();
        const cycleStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
        const cycleEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().slice(0, 10);
        return res.renderNova('merits.tpl', {
            page: 'merits',
            merits: meritsDocs,
            merits_categories: meritCats,
            merits_ranking_users: ranked.length ? ranked : null,
            config: hasFilter ? { category: catParam, start_date: startParam, end_date: endParam } : null,
            merits_cycle: { start_date: cycleStart, end_date: cycleEnd },
            page_title: 'Merits — Grovia',
        });
    } catch (err) { return next(err); }
});

// =========================================================================
// 7. COMMERCE, OPPORTUNITIES, ECONOMY (Market, Jobs, Courses, Funding, Offers, Wallet, Ads, Packages)
// =========================================================================
async function renderMarketPage(req, res, next, view = '') {
    try {
        const [{ countries }, categories] = await Promise.all([
            loadCountriesAndGenders(),
            loadDomainCategories('market'),
        ]);
        const viewerId = req.user ? String(req.user._id) : null;
        const filter = {};
        let currentCategory = null;
        if (view === 'manage' && viewerId) filter.sellerId = viewerId;
        else if (view === 'category' && req.params.catId) {
            currentCategory = categories.find((c) => c.category_id === req.params.catId || c.category_url === req.params.catSlug) || null;
            if (currentCategory) filter.category = new RegExp(currentCategory.category_name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        }
        const q = String(req.params.query || req.query.query || '').trim();
        const sortParam = String(req.query.sort || 'latest');
        const countryParam = String(req.query.country || '').trim();
        const selectedCountry = (countryParam && countryParam !== 'all' && countryParam !== 'none')
            ? (countries.find((c) => c.country_id === countryParam || c.country_name.toLowerCase() === countryParam.toLowerCase()) || null)
            : null;
        if (q) {
            const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.$or = [{ name: re }, { description: re }, { location: re }];
        }
        if (selectedCountry) {
            filter.location = new RegExp(selectedCountry.country_name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        }
        const sortSpec = sortParam === 'price-high' ? { price: -1 } : (sortParam === 'price-low' ? { price: 1 } : { createdAt: -1 });
        const isAdmin = Boolean(req.user && ['admin', 'super_admin', 'moderator'].includes(req.user.role));
        const products = await MarketProduct.find(filter).populate('sellerId', 'firstName lastName username avatarUrl isVerifiedBadge').sort(sortSpec).limit(60).lean();
        const rows = products.map((p) => formatProductAsSnginePost(p, viewerId, isAdmin));

        let cart = null;
        let orders = null;
        let addresses = [];
        let monthlySales = 0;
        if (viewerId && (view === 'cart' || view === 'orders' || view === 'sales')) {
            const allProds = await MarketProduct.find()
                .populate('sellerId', 'firstName lastName username avatarUrl isVerifiedBadge')
                .populate('orders.buyerId', 'firstName lastName username avatarUrl')
                .lean();
            if (view === 'cart') {
                const items = [];
                let cartTotal = 0;
                for (const p of allProds) {
                    const ci = (p.cartItems || []).find((c) => String(c.userId) === viewerId);
                    if (ci) {
                        const qty = Math.max(1, Number(ci.quantity || 1));
                        const lineTotal = Number(p.price || 0) * qty;
                        cartTotal += lineTotal;
                        items.push({
                            product_id: String(p._id),
                            product_post_id: String(p._id),
                            quantity: qty,
                            total: lineTotal,
                            post: formatProductAsSnginePost(p, viewerId, isAdmin),
                        });
                    }
                }
                cart = { items: items.length ? items : null, total: cartTotal };
                const addrDocs = await UserSocialMeta.find({ metaType: 'user_address', userId: viewerId }).lean();
                addresses = addrDocs.map((a) => {
                    const d = a.data || {};
                    return {
                        address_id: String(a._id),
                        address_title: a.title || 'Address',
                        address_details: d.address || d.details || '',
                        address_city: d.city || '',
                        address_country: d.country || '',
                        address_zip_code: d.zip_code || d.zip || '',
                        address_phone: d.phone || '',
                    };
                });
            } else {
                const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
                const ordList = allProds.flatMap((p) => (p.orders || [])
                    .filter((o) => (view === 'sales' ? String(p.sellerId?._id || p.sellerId) === viewerId : String(o.buyerId?._id || o.buyerId) === viewerId))
                    .map((o) => {
                        const addr = o.shippingAddressDetails || {};
                        const buyer = o.buyerId && typeof o.buyerId === 'object' ? o.buyerId : null;
                        const buyerName = buyer ? ([buyer.firstName, buyer.lastName].filter(Boolean).join(' ') || buyer.username) : 'Grovia Buyer';
                        const subTotal = Number(o.subTotal ?? o.total ?? 0);
                        const comm = Number(o.commission || 0);
                        const finalPrice = Math.max(0, subTotal - (view === 'sales' ? comm : 0));
                        if (view === 'sales' && o.createdAt && new Date(o.createdAt) >= monthStart) {
                            monthlySales += finalPrice;
                        }
                        return {
                            order_id: String(o._id),
                            order_hash: o.orderHash || String(o._id).slice(-8).toUpperCase(),
                            seller_id: String(p.sellerId?._id || p.sellerId || ''),
                            buyer_fullname: buyerName,
                            status: o.status || 'placed',
                            insert_time: o.createdAt ? new Date(o.createdAt).toISOString() : new Date().toISOString(),
                            is_digital: Boolean(p.isDigital),
                            tracking_number: o.trackingNumber || '',
                            tracking_link: o.trackingLink || '',
                            automatic_delivery_days: 0,
                            address_details: addr.address || o.shippingAddress || '',
                            address_city: addr.city || '',
                            address_country: addr.country || '',
                            address_zip_code: addr.zip_code || addr.zip || '',
                            address_phone: addr.phone || '',
                            sub_total: subTotal,
                            total_commission: comm,
                            final_price: finalPrice,
                            items: [{ quantity: o.quantity || 1, post: formatProductAsSnginePost(p, viewerId, isAdmin) }],
                        };
                    }));
                orders = ordList.length ? ordList : null;
            }
        }
        return res.renderNova('market.tpl', {
            page: 'market',
            view,
            query: q,
            sort: String(req.query.sort || 'latest'),
            current_category: currentCategory,
            rows: rows.length ? rows : null,
            total: rows.length,
            categories,
            countries,
            selected_country: selectedCountry,
            cart,
            orders,
            orders_count: orders ? orders.length : 0,
            monthly_sales: monthlySales,
            addresses: addresses.length ? addresses : null,
            page_title: 'Marketplace — Grovia',
        });
    } catch (err) { return next(err); }
}

router.get('/market', (req, res, next) => renderMarketPage(req, res, next, ''));
router.get('/market/manage', requireAuth, (req, res, next) => renderMarketPage(req, res, next, 'manage'));
router.get('/market/cart', requireAuth, (req, res, next) => renderMarketPage(req, res, next, 'cart'));
router.get('/market/orders', requireAuth, (req, res, next) => renderMarketPage(req, res, next, 'orders'));
router.get('/market/sales', requireAuth, (req, res, next) => renderMarketPage(req, res, next, 'sales'));
router.get(['/market/search', '/market/search/:query'], (req, res, next) => renderMarketPage(req, res, next, 'search'));
router.get(['/market/category/:catId', '/market/category/:catId/:catSlug'], (req, res, next) => renderMarketPage(req, res, next, 'category'));

async function renderJobsPage(req, res, next, view = '') {
    try {
        const [{ countries }, categories] = await Promise.all([
            loadCountriesAndGenders(),
            loadDomainCategories('jobs'),
        ]);
        const filter = { available: true };
        let currentCategory = null;
        if (view === 'manage' && req.user) { delete filter.available; filter.authorId = req.user._id; }
        else if (view === 'category' && req.params.catId) {
            currentCategory = categories.find((c) => c.category_id === req.params.catId || c.category_url === req.params.catSlug) || null;
            if (currentCategory) filter.category = new RegExp(currentCategory.category_name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        }
        const q = String(req.params.query || req.query.query || '').trim();
        const sortParam = String(req.query.sort || 'latest');
        const typeParam = String(req.query.type || '').trim();
        if (q) {
            const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.$or = [{ title: re }, { description: re }, { location: re }];
        }
        if (typeParam && typeParam !== 'all') {
            filter.jobType = typeParam;
        }
        const sortSpec = sortParam === 'salary-high' ? { salaryMaximum: -1 } : (sortParam === 'salary-low' ? { salaryMinimum: 1 } : { createdAt: -1 });
        const viewerId = req.user ? String(req.user._id) : null;
        const isAdmin = Boolean(req.user && ['admin', 'super_admin', 'moderator'].includes(req.user.role));
        const jobs = await JobListing.find(filter).populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge').sort(sortSpec).limit(60).lean();
        const rows = jobs.map((j) => formatJobAsSnginePost(j, viewerId, isAdmin));
        return res.renderNova('jobs.tpl', {
            page: 'jobs',
            view,
            query: q,
            sort: String(req.query.sort || 'latest'),
            current_category: currentCategory,
            rows: rows.length ? rows : null,
            total: rows.length,
            categories,
            countries,
            promoted_jobs: null,
            page_title: 'Jobs & Internships — Grovia',
        });
    } catch (err) { return next(err); }
}
router.get('/jobs', (req, res, next) => renderJobsPage(req, res, next, ''));
router.get('/jobs/manage', requireAuth, (req, res, next) => renderJobsPage(req, res, next, 'manage'));
router.get(['/jobs/search', '/jobs/search/:query'], (req, res, next) => renderJobsPage(req, res, next, 'search'));
router.get(['/jobs/category/:catId', '/jobs/category/:catId/:catSlug'], (req, res, next) => renderJobsPage(req, res, next, 'category'));

async function renderCoursesPage(req, res, next, view = '') {
    try {
        const [{ countries }, categories] = await Promise.all([
            loadCountriesAndGenders(),
            loadDomainCategories('courses'),
        ]);
        const filter = { available: true };
        let currentCategory = null;
        if (view === 'manage' && req.user) { delete filter.available; filter.authorId = req.user._id; }
        else if (view === 'category' && req.params.catId) {
            currentCategory = categories.find((c) => c.category_id === req.params.catId || c.category_url === req.params.catSlug) || null;
            if (currentCategory) filter.category = new RegExp(currentCategory.category_name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        }
        const q = String(req.params.query || req.query.query || '').trim();
        const sortParam = String(req.query.sort || 'latest');
        if (q) {
            const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.$or = [{ title: re }, { description: re }, { location: re }];
        }
        const sortSpec = sortParam === 'fees-high' ? { fees: -1 } : (sortParam === 'fees-low' ? { fees: 1 } : { createdAt: -1 });
        const viewerId = req.user ? String(req.user._id) : null;
        const isAdmin = Boolean(req.user && ['admin', 'super_admin', 'moderator'].includes(req.user.role));
        const courses = await CourseListing.find(filter).populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge').sort(sortSpec).limit(60).lean();
        const rows = courses.map((c) => formatCourseAsSnginePost(c, viewerId, isAdmin));
        return res.renderNova('courses.tpl', {
            page: 'courses',
            view,
            query: q,
            sort: String(req.query.sort || 'latest'),
            current_category: currentCategory,
            rows: rows.length ? rows : null,
            total: rows.length,
            categories,
            countries,
            promoted_courses: null,
            page_title: 'Courses — Grovia',
        });
    } catch (err) { return next(err); }
}
router.get('/courses', (req, res, next) => renderCoursesPage(req, res, next, ''));
router.get('/courses/manage', requireAuth, (req, res, next) => renderCoursesPage(req, res, next, 'manage'));
router.get(['/courses/search', '/courses/search/:query'], (req, res, next) => renderCoursesPage(req, res, next, 'search'));
router.get(['/courses/category/:catId', '/courses/category/:catId/:catSlug'], (req, res, next) => renderCoursesPage(req, res, next, 'category'));

async function renderFundingPage(req, res, next, view = '') {
    try {
        if (req.params.id && isOid(req.params.id)) {
            const post = await resolveUniversalPost(req.params.id, req);
            if (!post) return res.status(404).renderNova('404.tpl', { page: '404', page_title: 'Funding Campaign Not Found — Grovia' }, 404);
            return res.renderNova('post.tpl', { page: 'post', post, page_title: `${post.funding?.title || 'Funding'} — Grovia` });
        }
        const [{ countries }, categories] = await Promise.all([
            loadCountriesAndGenders(),
            loadDomainCategories('funding'),
        ]);
        const filter = {};
        let currentCategory = null;
        if (view === 'manage' && req.user) filter.authorId = req.user._id;
        else if (view === 'category' && req.params.catId) {
            currentCategory = categories.find((c) => c.category_id === req.params.catId || c.category_url === req.params.catSlug) || null;
            if (currentCategory) filter.category = new RegExp(currentCategory.category_name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        }
        const q = String(req.params.query || req.query.query || '').trim();
        if (q) {
            const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.$or = [{ title: re }, { description: re }];
        }
        const viewerId = req.user ? String(req.user._id) : null;
        const isAdmin = Boolean(req.user && ['admin', 'super_admin', 'moderator'].includes(req.user.role));
        const funds = await FundingCampaign.find(filter).populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge').sort({ createdAt: -1 }).limit(40).lean();
        const rows = funds.map((f) => formatFundingAsSnginePost(f, viewerId, isAdmin));
        return res.renderNova('funding.tpl', {
            page: 'funding',
            view,
            query: q,
            sort: String(req.query.sort || 'latest'),
            current_category: currentCategory,
            rows: rows.length ? rows : null,
            total: rows.length,
            categories,
            countries,
            promoted_funding: null,
            page_title: 'Funding — Grovia',
        });
    } catch (err) { return next(err); }
}
router.get('/funding', (req, res, next) => renderFundingPage(req, res, next, ''));
router.get('/funding/manage', requireAuth, (req, res, next) => renderFundingPage(req, res, next, 'manage'));
router.get(['/funding/search', '/funding/search/:query'], (req, res, next) => renderFundingPage(req, res, next, 'search'));
router.get(['/funding/category/:catId', '/funding/category/:catId/:catSlug'], (req, res, next) => renderFundingPage(req, res, next, 'category'));
router.get(['/funding/:id', '/funding/:id/:slug'], (req, res, next) => renderFundingPage(req, res, next, ''));

async function renderOffersPage(req, res, next, view = '') {
    try {
        const [{ countries }, categories] = await Promise.all([
            loadCountriesAndGenders(),
            loadDomainCategories('offers'),
        ]);
        const filter = {};
        let currentCategory = null;
        if (view === 'manage' && req.user) filter.authorId = req.user._id;
        else if (view === 'category' && req.params.catId) {
            currentCategory = categories.find((c) => c.category_id === req.params.catId || c.category_url === req.params.catSlug) || null;
            if (currentCategory) filter.category = new RegExp(currentCategory.category_name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        }
        const q = String(req.params.query || req.query.query || '').trim();
        if (q) {
            const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.$or = [{ title: re }, { description: re }];
        }
        const viewerId = req.user ? String(req.user._id) : null;
        const isAdmin = Boolean(req.user && ['admin', 'super_admin', 'moderator'].includes(req.user.role));
        const offers = await OfferListing.find(filter).populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge').sort({ createdAt: -1 }).limit(40).lean();
        const rows = offers.map((o) => formatOfferAsSnginePost(o, viewerId, isAdmin));
        return res.renderNova('offers.tpl', {
            page: 'offers',
            view,
            query: q,
            sort: String(req.query.sort || 'latest'),
            current_category: currentCategory,
            rows: rows.length ? rows : null,
            total: rows.length,
            categories,
            countries,
            promoted_offers: null,
            page_title: 'Offers — Grovia',
        });
    } catch (err) { return next(err); }
}
router.get('/offers', (req, res, next) => renderOffersPage(req, res, next, ''));
router.get('/offers/manage', requireAuth, (req, res, next) => renderOffersPage(req, res, next, 'manage'));
router.get(['/offers/search', '/offers/search/:query'], (req, res, next) => renderOffersPage(req, res, next, 'search'));
router.get(['/offers/category/:catId', '/offers/category/:catId/:catSlug'], (req, res, next) => renderOffersPage(req, res, next, 'category'));

router.get(['/wallet', '/wallet/:view'], requireAuth, async (req, res, next) => {
    try {
        let wallet_replenish_amount = 0;
        const ref = String(req.query.ref || req.query.reference || '').trim();
        if (ref) {
            const pendingTx = await WalletTransaction.findOne({ reference: ref, userId: req.user._id, status: 'pending', gateway: 'paystack' });
            if (pendingTx) {
                let paidOk = false;
                try {
                    const ps = getPaystackSettings(req.platformConfig);
                    if (ps.secretKey) {
                        const ver = await verifyPaystackTransaction({
                            secretKey: ps.secretKey,
                            reference: ref,
                            expectedAmountMajor: Number(pendingTx.amount || 0),
                        });
                        if (ver && ver.verified) paidOk = true;
                    }
                } catch {
                    // pending verification
                }
                if (paidOk) {
                    // Atomically claim the transaction so concurrent requests cannot double-credit
                    const claimed = await WalletTransaction.findOneAndUpdate(
                        { _id: pendingTx._id, status: 'pending' },
                        { $set: { status: 'completed' } },
                        { returnDocument: 'after' }
                    );
                    if (claimed) {
                        const handle = claimed.meta?.handle || claimed.nodeType || 'recharge';
                        if ((handle === 'packages' || claimed.nodeType === 'package' || claimed.nodeType === 'packages') && isOid(claimed.nodeId)) {
                            const pkg = await ProPackage.findById(claimed.nodeId).lean();
                            if (pkg) {
                                await User.updateOne(
                                    { _id: req.user._id },
                                    {
                                        $set: {
                                            planTier: 'pro',
                                            packageId: pkg._id,
                                            isVerifiedBadge: Boolean(pkg.verificationBadgeEnabled),
                                            packageSubscribedAt: new Date(),
                                        },
                                        $inc: { pointsBalance: Number(pkg.pointsBonus || 0) },
                                    }
                                );
                            }
                        } else if (handle === 'marketplace' || claimed.nodeType === 'marketplace') {
                            const commissionPct = Number(req.platformConfig?.sngineOptions?.market_commission || 5);
                            await fulfillMarketplaceCheckout(req.user._id, claimed.nodeId, 'paystack', commissionPct);
                            return res.redirect('/market/orders');
                        } else if ((handle === 'donate' || claimed.nodeType === 'donate') && isOid(claimed.nodeId)) {
                            await FundingCampaign.updateOne(
                                { _id: claimed.nodeId },
                                { $inc: { raisedAmount: Number(claimed.amount || 0) }, $push: { donors: { userId: req.user._id, amount: Number(claimed.amount || 0) } } }
                            ).catch(() => {});
                        } else if ((handle === 'movies' || claimed.nodeType === 'movie') && isOid(claimed.nodeId)) {
                            await Movie.updateOne(
                                { _id: claimed.nodeId },
                                { $push: { purchasedBy: { userId: req.user._id, purchasedAt: new Date() } } }
                            ).catch(() => {});
                        } else {
                            await User.updateOne({ _id: req.user._id }, { $inc: { walletBalance: Number(claimed.amount || 0) } });
                            req.user.walletBalance = Number(req.user.walletBalance || 0) + Number(claimed.amount || 0);
                        }
                        wallet_replenish_amount = Number(claimed.amount || 0);
                    }
                }
            }
        }

        const txns = await WalletTransaction.find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(50).lean();
        const payouts = await PayoutRequest.find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(30).lean();
        return res.renderNova('wallet.tpl', {
            page: 'wallet',
            view: req.params.view || '',
            wallet_replenish_amount: wallet_replenish_amount || Number(req.query.replenished || 0),
            wallet_transfer_amount: Number(req.query.transferred || 0),
            wallet_package_payment_amount: Number(req.query.pkg_paid || 0),
            transactions: txns.length ? txns.map((t) => ({
                transaction_id: String(t._id),
                node_type: t.nodeType || 'recharge',
                type: t.type || 'in',
                amount: Number(t.amount || 0),
                date: t.createdAt ? new Date(t.createdAt).toISOString() : new Date().toISOString(),
            })) : null,
            payments: payouts.length ? payouts.map((p) => ({
                payment_id: String(p._id),
                amount: p.amount,
                method: p.method,
                method_value: p.methodValue,
                status: p.status === 'paid' ? 1 : (p.status === 'declined' ? -1 : 0),
                time: p.createdAt ? new Date(p.createdAt).toISOString().slice(0, 10) : '',
            })) : null,
            page_title: 'Wallet — Grovia',
        });
    } catch (err) { return next(err); }
});

router.get(['/ads', '/ads/:view', '/ads/:view/:id'], requireAuth, async (req, res, next) => {
    try {
        const view = req.params.view || '';
        const [campaigns, { countries, genders }, myPages, myGroups, myEvents] = await Promise.all([
            AdCampaign.find({ advertiserId: req.user._id }).sort({ createdAt: -1 }).limit(50).lean(),
            loadCountriesAndGenders(),
            Page.find({ ownerId: req.user._id }).limit(20).lean(),
            Group.find({ creatorId: req.user._id }).limit(20).lean(),
            Event.find({ creatorId: req.user._id }).limit(20).lean(),
        ]);
        let editCampaign = null;
        if (view === 'edit' && isOid(req.params.id)) {
            const c = await AdCampaign.findOne({ _id: req.params.id, advertiserId: req.user._id }).lean();
            if (c) {
                editCampaign = {
                    campaign_id: String(c._id),
                    campaign_title: c.title,
                    campaign_start_date: c.createdAt ? new Date(c.createdAt).toISOString().slice(0, 16) : '',
                    campaign_end_date: c.endsAt ? new Date(c.endsAt).toISOString().slice(0, 16) : '',
                    campaign_budget: c.budgetAmount || 500,
                    campaign_bidding: c.biddingType || 'click',
                    ads_title: c.sponsorName || c.title,
                    ads_description: c.content || '',
                    ads_url: c.ctaUrl || '/',
                    ads_image: c.imageUrl || '',
                    ads_type: 'url',
                    ads_placement: 'newsfeed',
                };
            }
        }
        const mappedCampaigns = campaigns.map((c) => {
            const budget = Number(c.budgetAmount || 0);
            const spend = Number(c.spentAmount || 0);
            const views = Number(c.impressions || c.views || 0);
            const clicks = Number(c.clicks || 0);
            const isApproved = c.status === 'approved' || c.status === 'active';
            const isDeclined = c.status === 'rejected' || c.status === 'declined';
            const isActive = isApproved && c.status !== 'paused' && (budget <= 0 || spend < budget);
            return {
                campaign_id: String(c._id),
                campaign_title: c.title,
                campaign_budget: budget,
                campaign_spend: spend,
                campaign_spend_percent: budget > 0 ? Math.min(100, Math.round((spend / budget) * 100)) : 0,
                campaign_bidding: c.biddingType || 'click',
                campaign_start_date: c.startsAt ? new Date(c.startsAt).toISOString().slice(0, 10) : (c.createdAt ? new Date(c.createdAt).toISOString().slice(0, 10) : ''),
                campaign_end_date: c.endsAt ? new Date(c.endsAt).toISOString().slice(0, 10) : '',
                campaign_created_date: c.createdAt ? new Date(c.createdAt).toISOString().slice(0, 10) : '',
                campaign_views: views,
                campaign_clicks: clicks,
                campaign_is_approved: isApproved,
                campaign_is_declined: isDeclined,
                campaign_is_active: isActive,
                ads_type: c.adsType || 'url',
                ads_placement: c.placement || 'newsfeed',
                ads_image: c.imageUrl || '',
            };
        });
        const campaignsStats = {
            total: mappedCampaigns.length,
            active: mappedCampaigns.filter((c) => c.campaign_is_active).length,
            spend: mappedCampaigns.reduce((s, c) => s + c.campaign_spend, 0),
            clicks: mappedCampaigns.reduce((s, c) => s + c.campaign_clicks, 0),
            views: mappedCampaigns.reduce((s, c) => s + c.campaign_views, 0),
        };
        return res.renderNova('ads.tpl', {
            page: 'ads',
            view,
            campaign: editCampaign,
            countries,
            genders,
            pages: myPages.map((p) => ({ page_id: String(p._id), page_title: p.displayName || p.pageName || p.name })),
            groups: myGroups.map((g) => ({ group_id: String(g._id), group_title: g.name })),
            events: myEvents.map((e) => ({ event_id: String(e._id), event_title: e.title })),
            campaigns: mappedCampaigns,
            campaigns_stats: campaignsStats,
            page_title: 'Ads Manager — Grovia',
        });
    } catch (err) { return next(err); }
});

router.get(['/packages', '/upgraded'], async (req, res, next) => {
    try {
        const pkgs = await ProPackage.find({ active: true }).sort({ order: 1 }).lean();
        const formattedPkgs = pkgs.map((p, idx) => ({
            package_id: String(p._id),
            name: p.name,
            price: Number(p.price || 0),
            period_num: p.periodNum || 1,
            period: p.period || 'month',
            color: p.color || '#0f6fec',
            icon: p.icon || '/nova/images/svg/modules/pro.svg',
            package_popular: idx === 1,
            custom_description: p.customDescription || '',
            verification_badge_enabled: Boolean(p.verificationBadgeEnabled),
            free_points: 0,
            boost_posts_enabled: Boolean(p.boostPostsEnabled),
            boost_posts: Number(p.boostPostsLimit || 0),
            boost_pages_enabled: Boolean(p.boostPagesEnabled),
            boost_pages: Number(p.boostPagesLimit || 0),
            boost_groups_enabled: Boolean(p.boostGroupsEnabled),
            boost_groups: Number(p.boostGroupsLimit || 0),
            boost_events_enabled: Boolean(p.boostEventsEnabled),
            boost_events: Number(p.boostEventsLimit || 0),
            pages_permission: true,
            groups_permission: true,
            events_permission: true,
            reels_permission: true,
            watch_permission: true,
            allowed_videos_categories: '0',
            blogs_permission: true,
            blogs_permission_read: true,
            allowed_blogs_categories: '0',
            market_permission: true,
            allowed_products: '0',
            offers_permission: true,
            offers_permission_read: true,
            jobs_permission: true,
            courses_permission: true,
            forums_permission: true,
            movies_permission: true,
            games_permission: true,
            gifts_permission: true,
            stories_permission: true,
            posts_permission: true,
            comments_permission: true,
            schedule_posts_permission: true,
            anonymous_posts_permission: true,
            collaborative_posts_permission: true,
            rich_text_posts_permission: true,
            colored_posts_permission: true,
            activity_posts_permission: true,
            polls_posts_permission: true,
            geolocation_posts_permission: true,
            gif_posts_permission: true,
            ai_posts_permission: true,
            ai_blogs_permission: true,
            ai_images_permission: true,
            audio_call_permission: true,
            video_call_permission: true,
            live_permission: true,
            videos_upload_permission: true,
            audios_upload_permission: true,
            files_upload_permission: true,
            ads_permission: true,
            funding_permission: true,
            monetization_permission: true,
            tips_permission: true,
            ai_permission: true,
        }));
        return res.renderNova('packages.tpl', {
            page: 'packages',
            view: req.path === '/upgraded' ? 'upgraded' : 'packages',
            highlight: Boolean(req.query.highlight),
            packages: formattedPkgs,
            packages_count: formattedPkgs.length,
            page_title: 'Grovia Pro Packages',
        });
    } catch (err) { return next(err); }
});

// =========================================================================
// 8. LIVE, MOVIES (/movie/:id/:slug + /movies), GAMES, DATING, BLOGS, SUPPORT, DEVELOPERS, DIRECTORY, STATIC, CONTACTS, GET-APP
// =========================================================================
async function renderLivePage(req, res, next, view = '') {
    try {
        const [{ countries }, liveCats, streams] = await Promise.all([
            loadCountriesAndGenders(),
            loadDomainCategories('live'),
            LiveStream.find().populate('hostId', 'firstName lastName username avatarUrl isVerifiedBadge').sort({ createdAt: -1 }).limit(30).lean(),
        ]);
        const viewerId = req.user ? String(req.user._id) : null;
        const catById = new Map(liveCats.map((c) => [String(c.category_id), c]));
        const catByName = new Map(liveCats.map((c) => [String(c.category_name).toLowerCase(), c]));
        const currentCategory = req.params.catId
            ? liveCats.find((c) => c.category_id === req.params.catId || c.category_url === req.params.catSlug) || null
            : null;
        const rels = view === 'following' && viewerId ? await getViewerRelations(viewerId) : null;
        const filteredStreams = streams.filter((s) => {
            if (view === 'manage' && viewerId) return String(s.hostId?._id || s.hostId) === viewerId;
            if (view === 'following' && rels) return rels.followingSet.has(String(s.hostId?._id || s.hostId));
            if (view === 'category' && currentCategory) {
                const rawCat = String(s.categoryId || s.category || '').trim();
                return rawCat === currentCategory.category_id || rawCat.toLowerCase() === currentCategory.category_name.toLowerCase();
            }
            return true;
        });
        const mapStream = (s) => {
            const h = s.hostId && typeof s.hostId === 'object' ? s.hostId : null;
            const thumb = (s.videoThumbnail && s.videoThumbnail !== 'data:,') ? s.videoThumbnail : '/images/events/01.jpg';
            const rawCat = String(s.categoryId || s.category || '').trim();
            const matchedCat = catById.get(rawCat) || catByName.get(rawCat.toLowerCase()) || null;
            const resolvedCatName = matchedCat ? matchedCat.category_name : (rawCat && !isOid(rawCat) ? rawCat : '');
            return {
                post_id: String(s.postId || s._id),
                user_type: 'user',
                user_id: h ? String(h._id) : '',
                post_author_name: h ? `${h.firstName} ${h.lastName}`.trim() : 'Grovia Creator',
                post_author_url: h ? `/${h.username}` : '/',
                post_author_picture: h?.avatarUrl || '/images/avatar/placeholder.jpg',
                time: s.createdAt ? new Date(s.createdAt).toISOString() : new Date().toISOString(),
                live: {
                    live_id: String(s._id),
                    live_title: s.title || 'Live Stream',
                    live_ended: !s.isLive,
                    live_viewers: Math.max(1, (s.viewers || []).length),
                    video_thumbnail: thumb,
                    category_id: matchedCat ? matchedCat.category_id : '',
                    category_url: matchedCat ? matchedCat.category_url : '',
                    category_name: resolvedCatName,
                },
            };
        };
        const livesNow = filteredStreams.filter((s) => s.isLive).map(mapStream);
        const livesEnded = filteredStreams.filter((s) => !s.isLive).map(mapStream);
        return res.renderNova('live.tpl', {
            page: 'live',
            view,
            current_category: currentCategory,
            live_categories: liveCats,
            categories: liveCats,
            countries,
            lives_now: livesNow.length ? livesNow : null,
            lives_ended: livesEnded.length ? livesEnded : null,
            can_rtmp: false,
            can_be_paid: true,
            can_be_for_subscriptions: true,
            page_title: view === 'create' ? 'Go Live — Grovia' : 'Live Streams — Grovia',
        });
    } catch (err) { return next(err); }
}
router.get('/live', (req, res, next) => renderLivePage(req, res, next, ''));
router.get('/live/create', requireAuth, (req, res, next) => renderLivePage(req, res, next, 'create'));
router.get('/live/following', requireAuth, (req, res, next) => renderLivePage(req, res, next, 'following'));
router.get('/live/manage', requireAuth, (req, res, next) => renderLivePage(req, res, next, 'manage'));
router.get(['/live/category/:catId', '/live/category/:catId/:catSlug'], (req, res, next) => renderLivePage(req, res, next, 'category'));

function formatMovieDuration(mins) {
    const total = Math.max(0, Math.round(Number(mins) || 0));
    if (!total) return '';
    const hours = Math.floor(total / 60);
    const rem = total % 60;
    if (hours > 0 && rem > 0) return `${hours}h ${rem}m`;
    if (hours > 0) return `${hours}h`;
    return `${rem}m`;
}

async function handleMoviesPage(req, res, next, forceSingle = false) {
    try {
        const genreDocs = await SystemCatalog.find({ catalogType: 'category', domain: 'movies' }).sort({ order: 1 }).lean();
        const genres = genreDocs.map((g) => ({
            genre_id: String(g._id),
            genre_name: g.name,
            genre_url: g.code || g.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
            genre_description: g.description || '',
        }));
        const genreByName = new Map(genres.map((g) => [g.genre_name.toLowerCase(), g]));
        const extractYoutubeId = (url) => {
            const s = String(url || '').trim();
            const m = s.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
            return m ? m[1] : '';
        };
        const mapMovie = (m) => {
            const slug = m.slug || String(m._id);
            const views = Number(m.views || 0);
            const durationMins = Math.max(0, Math.round(Number(m.duration || 0)));
            const ytId = extractYoutubeId(m.source);
            const normalizedSource = ytId ? `https://www.youtube.com/embed/${ytId}` : (m.source || '');
            const ytThumb = ytId ? `https://img.youtube.com/vi/${ytId}/maxresdefault.jpg` : '';
            const rawPoster = String(m.poster || '').trim();
            const isLocalPlaceholder = !rawPoster || rawPoster.startsWith('/images/events/') || rawPoster.startsWith('/images/post/');
            const posterUrl = (ytThumb && isLocalPlaceholder) ? ytThumb : (rawPoster || ytThumb || '/images/events/02.jpg');
            const rawCover = String(m.cover || '').trim();
            const isCoverPlaceholder = !rawCover || rawCover.startsWith('/images/events/') || rawCover.startsWith('/images/post/');
            const coverUrl = (ytThumb && isCoverPlaceholder) ? ytThumb : (rawCover || posterUrl);
            return {
                movie_id: String(m._id),
                title: m.title,
                title_url: slug,
                movie_url: slug,
                description: m.description || '',
                poster: posterUrl,
                cover: coverUrl,
                source: normalizedSource,
                source_type: ytId ? 'youtube' : (m.sourceType || 'youtube'),
                stars: m.stars || '',
                imdb_url: m.imdbUrl || '',
                release_year: Number(m.releaseYear || 0) || '',
                duration: durationMins,
                duration_text: formatMovieDuration(durationMins),
                is_paid: Boolean(m.isPaid && m.price > 0),
                price: Number(m.price || 0),
                available_for: Number(m.availableFor || 30),
                views,
                views_text: fmtNumShort(views),
                can_watch: !m.isPaid || !m.price || Boolean(req.user && (m.purchasedBy || []).some((p) => String(p.userId) === String(req.user._id))),
                genres_list: (m.genres || []).map((gn) => genreByName.get(String(gn).toLowerCase()) || { genre_id: gn, genre_name: gn, genre_url: String(gn).toLowerCase() }),
            };
        };

        const paramId = req.params.id || '';
        const isGenreView = !forceSingle && req.path.includes('/movies/genre/');
        const isSearchView = !forceSingle && req.path.includes('/movies/search');
        if (forceSingle || (paramId && !isGenreView && !isSearchView)) {
            const doc = isOid(paramId) ? await Movie.findById(paramId) : await Movie.findOne({ slug: paramId });
            if (!doc) return res.status(404).renderNova('404.tpl', { page: '404', page_title: 'Movie Not Found — Grovia' }, 404);
            doc.views = (doc.views || 0) + 1;
            await doc.save().catch(() => {});
            const movie = mapMovie(doc.toObject());
            const relatedDocs = await Movie.find({ _id: { $ne: doc._id } }).limit(8).lean();
            return res.renderNova('movies.tpl', {
                page: 'movies',
                view: 'movie',
                movie,
                related: relatedDocs.map(mapMovie),
                genres,
                page_title: `${movie.title} — Grovia Movies`,
            });
        }

        const q = String(req.params.query || req.query.query || '').trim();
        const priceFilter = String(req.query.price || '').toLowerCase();
        const sortFilter = String(req.query.sort || '').toLowerCase();
        const yearFilter = Number(req.query.year || 0);
        const queryGenre = String(req.query.genre || '').trim();
        const filter = {};
        let activeGenre = null;
        if (isGenreView || queryGenre) {
            const gTarget = isGenreView ? paramId : queryGenre;
            activeGenre = genres.find((g) => g.genre_id === gTarget || g.genre_url === req.params.slug || g.genre_url === gTarget) || null;
            if (activeGenre) filter.genres = activeGenre.genre_name;
        }
        if (priceFilter === 'free') filter.isPaid = { $ne: true };
        else if (priceFilter === 'paid') filter.isPaid = true;
        if (yearFilter > 1900) filter.releaseYear = yearFilter;
        if (q) {
            const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.$or = [{ title: re }, { description: re }, { stars: re }];
        }
        const sortSpec = sortFilter === 'recent' ? { createdAt: -1 } : { views: -1, createdAt: -1 };
        let [docs, trendingDocs, allYearsDocs] = await Promise.all([
            Movie.find(filter).sort(sortSpec).limit(60).lean(),
            Movie.find().sort({ views: -1, createdAt: -1 }).limit(12).lean(),
            Movie.distinct('releaseYear'),
        ]);
        // If library is completely empty, synchronously populate up to 10 AI movies so Vercel finishes inside the request
        if (docs.length === 0 && Object.keys(filter).length === 0 && !q) {
            try {
                const { populateMoviesWithAi } = require('../services/autoMovieService');
                const pop = await populateMoviesWithAi({
                    sng: req.platformConfig?.sngineOptions || {},
                    genre: 'Mixed',
                    count: 10,
                    enforceDailyCap: true,
                });
                if (pop && pop.added > 0) {
                    [docs, trendingDocs, allYearsDocs] = await Promise.all([
                        Movie.find(filter).sort(sortSpec).limit(60).lean(),
                        Movie.find().sort({ views: -1, createdAt: -1 }).limit(12).lean(),
                        Movie.distinct('releaseYear'),
                    ]);
                }
            } catch (err) {
                console.warn('[Movies] First-load AI populate warning:', err?.message || err);
            }
        }
        const mapped = docs.map(mapMovie);
        const trendingMapped = trendingDocs.map(mapMovie);
        const isHome = !isGenreView && !queryGenre && !q && !sortFilter && !priceFilter && !yearFilter;
        const genreRows = genres.map((g) => ({
            genre: g,
            movies: mapped.filter((m) => m.genres_list.some((mg) => mg.genre_name.toLowerCase() === g.genre_name.toLowerCase())),
        })).filter((r) => r.movies.length > 0).slice(0, 6);

        // Prepare Sngine v5.1 stacked featured hero slides (each slide carries the next two as its stack!)
        const featuredSource = mapped.slice(0, 5);
        const featuredList = featuredSource.map((item, idx) => {
            const stack = [];
            if (featuredSource.length > 1) stack.push(featuredSource[(idx + 1) % featuredSource.length]);
            if (featuredSource.length > 2) stack.push(featuredSource[(idx + 2) % featuredSource.length]);
            return { ...item, stack };
        });

        const baseUrl = isGenreView && activeGenre ? `/movies/genre/${activeGenre.genre_id}/${activeGenre.genre_url}` : '/movies';
        const effectiveSort = sortFilter || 'recent';
        const qsObj = {};
        if (q) qsObj.query = q;
        if (!isGenreView && activeGenre) qsObj.genre = activeGenre.genre_id;
        if (priceFilter) qsObj.price = priceFilter;
        if (yearFilter > 1900) qsObj.year = String(yearFilter);
        if (effectiveSort) qsObj.sort = effectiveSort;
        const buildFilterUrl = (base, overrides = {}) => {
            const merged = { ...qsObj, ...overrides };
            const sp = new URLSearchParams();
            for (const [k, v] of Object.entries(merged)) {
                if (v !== '' && v !== null && v !== undefined) sp.set(k, String(v));
            }
            const qs = sp.toString();
            return qs ? `${base}?${qs}` : base;
        };

        const filterMenus = [];
        if (genres.length) {
            const gMenu = { name: 'genre', label: 'Genre', icon: 'icon-[tabler--category-2]', value: '', clear: '', options: [] };
            for (const g of genres) {
                const active = Boolean(activeGenre && activeGenre.genre_id === g.genre_id);
                const url = isGenreView
                    ? buildFilterUrl(`/movies/genre/${g.genre_id}/${g.genre_url}`, { genre: '' })
                    : buildFilterUrl(baseUrl, { genre: g.genre_id });
                gMenu.options.push({ label: g.genre_name, url, active });
                if (active) gMenu.value = g.genre_name;
            }
            if (gMenu.value) {
                gMenu.clear = isGenreView ? buildFilterUrl('/movies', { genre: '' }) : buildFilterUrl(baseUrl, { genre: '' });
            }
            filterMenus.push(gMenu);
        }
        const priceMenu = { name: 'price', label: 'Price', icon: 'icon-[tabler--coin]', value: '', clear: '', options: [] };
        for (const [val, lbl] of [['free', 'Free'], ['paid', 'Paid']]) {
            const active = priceFilter === val;
            priceMenu.options.push({ label: lbl, url: buildFilterUrl(baseUrl, { price: val }), active });
            if (active) { priceMenu.value = lbl; priceMenu.clear = buildFilterUrl(baseUrl, { price: '' }); }
        }
        filterMenus.push(priceMenu);
        const years = allYearsDocs.map(Number).filter((y) => y > 1900).sort((a, b) => b - a);
        if (years.length) {
            const yMenu = { name: 'year', label: 'Year', icon: 'icon-[tabler--calendar]', value: '', clear: '', options: [] };
            for (const yr of years) {
                const active = yearFilter === yr;
                yMenu.options.push({ label: String(yr), url: buildFilterUrl(baseUrl, { year: yr }), active });
                if (active) { yMenu.value = String(yr); yMenu.clear = buildFilterUrl(baseUrl, { year: '' }); }
            }
            filterMenus.push(yMenu);
        }
        const sortsMap = { recent: 'Most Recent', trending: 'Trending' };
        const sortMenu = Object.entries(sortsMap).map(([val, lbl]) => ({
            label: lbl,
            url: buildFilterUrl(baseUrl, { sort: val }),
            active: effectiveSort === val,
        }));
        const filtersActiveCount = [activeGenre ? 1 : 0, priceFilter ? 1 : 0, yearFilter > 1900 ? 1 : 0].reduce((a, b) => a + b, 0);
        const browseKeep = { ...qsObj };
        delete browseKeep.query;

        const browseRail = isHome
            ? 'discover'
            : (priceFilter === 'free' ? 'free' : (priceFilter === 'paid' ? 'paid' : (sortFilter === 'trending' ? 'trending' : 'all')));

        return res.renderNova('movies.tpl', {
            page: 'movies',
            view: isGenreView ? 'genre' : (isSearchView ? 'search' : ''),
            home: isHome,
            genre: activeGenre,
            genres,
            movies: mapped.length ? mapped : null,
            featured: featuredList.length ? featuredList : null,
            hero_movies: featuredList,
            rail_movies: trendingMapped.slice(0, 3),
            row_trending: trendingMapped.slice(0, 8),
            row_recent: [...mapped].sort((a, b) => (b.release_year || 0) - (a.release_year || 0)).slice(0, 8),
            genre_rows: genreRows,
            total: mapped.length,
            filter_menus: filterMenus,
            sort_menu: sortMenu,
            sort_label: sortsMap[effectiveSort] || 'Most Recent',
            filters_active: filtersActiveCount,
            filters_clear_url: buildFilterUrl('/movies', { genre: '', price: '', year: '' }),
            search_clear_url: buildFilterUrl(baseUrl, { query: '' }),
            browse_rail: browseRail,
            browse_base: baseUrl,
            browse_keep: browseKeep,
            browse_query: q,
            page_title: activeGenre ? `${activeGenre.genre_name} Movies — Grovia` : 'Movies — Grovia',
        });
    } catch (err) { return next(err); }
}
router.get(['/movie/:id', '/movie/:id/:slug'], (req, res, next) => handleMoviesPage(req, res, next, true));
router.get(['/movies', '/movies/search', '/movies/search/:query', '/movies/genre/:id', '/movies/genre/:id/:slug', '/movies/:id', '/movies/:id/:slug'], (req, res, next) => handleMoviesPage(req, res, next, false));

async function handleGamesPage(req, res, next) {
    try {
        const genreDocs = await SystemCatalog.find({ catalogType: 'category', domain: 'games' }).sort({ order: 1 }).lean();
        const genres = genreDocs.map((g) => ({
            genre_id: String(g._id),
            genre_name: g.name,
            genre_url: g.code || g.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
            genre_description: g.description || '',
        }));
        const genreByName = new Map(genres.map((g) => [g.genre_name.toLowerCase(), g]));
        const mapGame = (g) => {
            const pCount = (Array.isArray(g.players) ? g.players.length : 0) + Math.max(0, Number(g.guestPlays || 0));
            return {
                game_id: String(g._id),
                title: g.title,
                title_url: g.slug || String(g._id),
                description: g.description || '',
                thumbnail: g.thumbnail || '/images/post/4by3/01.jpg',
                source: g.source || 'https://play2048.co/',
                players: pCount,
                players_text: `${pCount}`,
                genres_list: (g.genres || []).map((gn) => genreByName.get(String(gn).toLowerCase()) || { genre_id: gn, genre_name: gn, genre_url: String(gn).toLowerCase() }),
            };
        };

        const paramId = req.params.id || '';
        const isPlayedView = req.path === '/games/played';
        const isGenreView = req.path.includes('/games/genre/');
        const isSearchView = req.path.includes('/games/search');

        if (paramId && !isPlayedView && !isGenreView && !isSearchView) {
            const doc = isOid(paramId) ? await Game.findById(paramId) : await Game.findOne({ slug: paramId });
            if (!doc) return res.status(404).renderNova('404.tpl', { page: '404', page_title: 'Game Not Found — Grovia' }, 404);
            if (req.user) {
                const existing = (doc.players || []).find((p) => String(p.userId) === String(req.user._id));
                if (!existing) {
                    await Game.updateOne({ _id: doc._id, 'players.userId': { $ne: req.user._id } }, { $push: { players: { userId: req.user._id, lastPlayedAt: new Date() } } }).catch(() => {});
                    doc.players.push({ userId: req.user._id, lastPlayedAt: new Date() });
                } else {
                    await Game.updateOne({ _id: doc._id, 'players.userId': req.user._id }, { $set: { 'players.$.lastPlayedAt': new Date() } }).catch(() => {});
                }
            } else {
                const gCookie = `grv_gp_${String(doc._id).slice(-8)}`;
                if (!req.cookies || !req.cookies[gCookie]) {
                    await Game.updateOne({ _id: doc._id }, { $inc: { guestPlays: 1 } }).catch(() => {});
                    doc.guestPlays = Number(doc.guestPlays || 0) + 1;
                    res.cookie(gCookie, '1', { maxAge: 24 * 60 * 60 * 1000, httpOnly: true, sameSite: 'lax' });
                }
            }
            const game = mapGame(doc.toObject());
            const relatedDocs = await Game.find({ _id: { $ne: doc._id } }).limit(8).lean();
            return res.renderNova('games.tpl', {
                page: 'games',
                view: 'game',
                game,
                related: relatedDocs.map(mapGame),
                genres,
                page_title: `${game.title} — Grovia Games`,
            });
        }

        const q = String(req.params.query || req.query.query || '').trim();
        const filter = {};
        let activeGenre = null;
        if (isPlayedView && req.user) {
            filter['players.userId'] = req.user._id;
        } else if (isGenreView) {
            activeGenre = genres.find((g) => g.genre_id === paramId || g.genre_url === req.params.slug || g.genre_url === paramId) || null;
            if (activeGenre) filter.genres = activeGenre.genre_name;
        }
        if (q) {
            const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.$or = [{ title: re }, { description: re }];
        }
        const docs = await Game.find(filter).sort({ createdAt: -1 }).limit(60).lean();
        const mapped = docs.map(mapGame);
        const playedDocs = req.user ? await Game.find({ 'players.userId': req.user._id }).limit(12).lean() : [];
        const isHome = !isPlayedView && !isGenreView && !q && !req.query.sort;
        const genreRows = genres.map((g) => ({
            genre: g,
            games: mapped.filter((m) => m.genres_list.some((mg) => mg.genre_name.toLowerCase() === g.genre_name.toLowerCase())),
        })).filter((r) => r.games.length > 0);

        return res.renderNova('games.tpl', {
            page: 'games',
            view: isPlayedView ? 'played' : (isGenreView ? 'genre' : (isSearchView ? 'search' : '')),
            home: isHome,
            genre: activeGenre,
            genres,
            games: mapped.length ? mapped : null,
            hero_games: mapped.slice(0, 4),
            row_popular: mapped.slice(0, 8),
            row_recent: [...mapped].reverse().slice(0, 8),
            row_played: playedDocs.length ? playedDocs.map(mapGame) : mapped.slice(0, 4),
            genre_rows: genreRows,
            total: mapped.length,
            browse_query: q,
            search_clear_url: '/games',
            page_title: activeGenre ? `${activeGenre.genre_name} Games — Grovia` : 'Games — Grovia',
        });
    } catch (err) { return next(err); }
}
router.get(['/games', '/games/played', '/games/search', '/games/search/:query', '/games/genre/:id', '/games/genre/:id/:slug', '/games/:id', '/games/:id/:slug'], handleGamesPage);

router.get(['/dating', '/dating/:view'], requireAuth, async (req, res, next) => {
    try {
        const {
            buildDatingCard,
            buildGenderLookup,
            buildInterestMap,
            matchesDatingFilters,
        } = require('./sngineAjax/dating');

        const requestedView = String(req.params.view || '').toLowerCase();
        const validViews = ['', 'browse', 'likes', 'matches', 'profile'];
        let view = validViews.includes(requestedView) ? requestedView : '';

        const [{ countries, genders }, interestDocs, genderDocs, myProfileDoc, rawCandidates, likerDocs] = await Promise.all([
            loadCountriesAndGenders(),
            SystemCatalog.find({ catalogType: 'dating_interest', enabled: { $ne: false } }).sort({ order: 1 }).lean(),
            SystemCatalog.find({ catalogType: 'gender', enabled: { $ne: false } }).sort({ order: 1 }).lean(),
            DatingProfile.findOne({ userId: req.user._id }).lean(),
            DatingProfile.find({ active: true, status: { $ne: 'suspended' }, userId: { $ne: req.user._id } })
                .populate('userId', 'firstName lastName username avatarUrl location headline bio birthday gender isVerifiedBadge lastActiveAt status')
                .limit(100)
                .lean(),
            DatingProfile.find({
                userId: { $ne: req.user._id },
                swipes: { $elemMatch: { targetUserId: req.user._id, action: { $in: ['like', 'superlike'] } } },
            })
                .populate('userId', 'firstName lastName username avatarUrl location headline bio birthday gender isVerifiedBadge lastActiveAt status')
                .lean(),
        ]);

        const datingInterests = interestDocs.map((it) => ({
            interest_id: String(it._id),
            icon: it.image || it.icon || '✨',
            title: it.name,
        }));
        const interestMap = buildInterestMap(interestDocs);
        const genderLookup = buildGenderLookup(genderDocs);

        const myPhotos = myProfileDoc && Array.isArray(myProfileDoc.photos) && myProfileDoc.photos.length > 0
            ? [...myProfileDoc.photos]
                .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0))
                .map((ph) => ({
                    photo_id: String(ph._id || ''),
                    url: typeof ph === 'string' ? ph : ph.url,
                    status: 'approved',
                }))
                .filter((ph) => Boolean(ph.url))
            : null;

        // Real onboarding state: require profile creation + at least 1 photo + active status
        const isSuspended = myProfileDoc && myProfileDoc.status === 'suspended';
        const isPaused = myProfileDoc && (myProfileDoc.active === false || myProfileDoc.status === 'paused');
        const hasProfile = Boolean(myProfileDoc);
        const hasPhotos = Boolean(myPhotos && myPhotos.length > 0);
        const datingReady = hasProfile && hasPhotos && !isSuspended && !isPaused;

        if (!datingReady) {
            view = 'profile';
        }

        const myInterestArr = Array.isArray(myProfileDoc?.interests) ? myProfileDoc.interests.map(String) : [];
        const myInterestSet = new Set([
            ...myInterestArr,
            ...myInterestArr.map((x) => x.toLowerCase()),
        ]);

        // Resolve stored gender/country IDs cleanly for form pre-selection
        const storedGenderEntry = myProfileDoc?.gender ? genderLookup.get(String(myProfileDoc.gender).toLowerCase()) : null;
        const storedShowGenders = Array.isArray(myProfileDoc?.showGenders) && myProfileDoc.showGenders.length
            ? myProfileDoc.showGenders.map((g) => {
                const entry = genderLookup.get(String(g).toLowerCase());
                return entry ? entry.id : String(g);
            })
            : (myProfileDoc?.lookingFor && myProfileDoc.lookingFor !== 'all'
                ? myProfileDoc.lookingFor.split(',').map((g) => {
                    const entry = genderLookup.get(g.trim().toLowerCase());
                    return entry ? entry.id : g.trim();
                }).filter(Boolean)
                : []);
        let storedCountryId = myProfileDoc?.countryId || '';
        if (!storedCountryId && myProfileDoc?.country) {
            const matchCountry = countries.find((c) => String(c.country_name || '').toLowerCase() === String(myProfileDoc.country).toLowerCase());
            if (matchCountry) storedCountryId = String(matchCountry.country_id);
        }

        const myProfile = myProfileDoc ? {
            status: isSuspended ? 'suspended' : (isPaused ? 'paused' : 'active'),
            bio: myProfileDoc.bio || '',
            city: myProfileDoc.city || req.user.location || '',
            country_id: storedCountryId,
            gender: storedGenderEntry ? storedGenderEntry.id : (myProfileDoc.gender || ''),
            min_age: Number(myProfileDoc.minAge || 18),
            max_age: Number(myProfileDoc.maxAge || 50),
            max_distance: Number(myProfileDoc.maxDistanceKm || 100),
            birthdate: req.user.birthday ? new Date(req.user.birthday).toISOString().slice(0, 10) : '',
            interests: myInterestArr,
            show_genders: storedShowGenders,
            hide_from_friends: myProfileDoc.hideFromFriends !== false,
            hide_age: Boolean(myProfileDoc.hideAge),
            hide_distance: Boolean(myProfileDoc.hideDistance),
            incognito: Boolean(myProfileDoc.incognito),
            latitude: myProfileDoc.lat ?? null,
        } : null;

        // Connected friend IDs (for hide_from_friends privacy filter)
        const friendIdSet = new Set();
        if (myProfile && myProfile.hide_from_friends) {
            const conns = await Connection.find({
                status: 'accepted',
                $or: [{ requesterId: req.user._id }, { recipientId: req.user._id }],
            }).select('requesterId recipientId').lean();
            for (const c of conns) {
                friendIdSet.add(String(c.requesterId) === String(req.user._id) ? String(c.recipientId) : String(c.requesterId));
            }
        }

        const swipedIdSet = new Set((myProfileDoc?.swipes || []).map((s) => String(s.targetUserId)));
        const matchIdSet = new Set((myProfileDoc?.matches || []).map((m) => String(m.userId)));

        const allCandidateCards = rawCandidates
            .filter((p) => p.userId && p.userId.status !== 'banned')
            .filter((p) => !friendIdSet.has(String(p.userId._id)))
            .map((p) => buildDatingCard(p.userId, p, {
                genderLookup,
                interestMap,
                myInterestSet,
            }));

        // Filters for browse & discover
        const filters = {
            gender: String(req.query.gender || '').trim(),
            min_age: Number(req.query.min_age || myProfile?.min_age || 18),
            max_age: Number(req.query.max_age || myProfile?.max_age || 99),
            distance: Number(req.query.distance || myProfile?.max_distance || 100),
            city: String(req.query.city || '').trim(),
            interest: String(req.query.interest || '').trim(),
        };

        // Discover cards: apply profile preferences + exclude already swiped & matched
        const discoverFilters = {
            genders: myProfile?.show_genders || [],
            min_age: myProfile?.min_age || 18,
            max_age: myProfile?.max_age || 99,
        };
        const discoverCards = allCandidateCards
            .filter((c) => !swipedIdSet.has(c.user_id) && !matchIdSet.has(c.user_id))
            .filter((c) => matchesDatingFilters(c, discoverFilters, genderLookup, interestMap));

        // Browse members: apply explicit browse filters (falling back to profile preference when gender is empty)
        const browseFilters = {
            gender: filters.gender || '',
            genders: !filters.gender ? (myProfile?.show_genders || []) : [],
            min_age: filters.min_age,
            max_age: filters.max_age,
            city: filters.city,
            interest: filters.interest,
        };
        const browseMembers = allCandidateCards
            .filter((c) => matchesDatingFilters(c, browseFilters, genderLookup, interestMap));

        // Likes tab: real users who liked me and aren't matched/passed yet
        const likesList = likerDocs
            .filter((d) => d.userId && d.userId.status !== 'banned')
            .filter((d) => !matchIdSet.has(String(d.userId._id)) && !swipedIdSet.has(String(d.userId._id)))
            .map((d) => buildDatingCard(d.userId, d, {
                genderLookup,
                interestMap,
                myInterestSet,
            }));

        // Matches tab: all mutual matches
        let matches = [];
        if (matchIdSet.size > 0) {
            const matchedUsers = await User.find({ _id: { $in: [...matchIdSet] }, status: { $ne: 'banned' } }).lean();
            const matchedDps = await DatingProfile.find({ userId: { $in: [...matchIdSet] } }).lean();
            const dpByUid = new Map(matchedDps.map((d) => [String(d.userId), d]));
            matches = matchedUsers.map((u) => buildDatingCard(u, dpByUid.get(String(u._id)), {
                genderLookup,
                interestMap,
                myInterestSet,
            }));
        }

        const membersForView = view === 'likes' ? likesList : browseMembers;

        return res.renderNova('dating.tpl', {
            page: 'dating',
            view,
            dating_ready: datingReady,
            dating_profile: myProfile,
            dating_photos: myPhotos,
            dating_interests: datingInterests,
            profile_interests: myInterestArr,
            dating_balance: {
                super_likes: myProfileDoc?.superLikesCount ?? 5,
                boosts: 1,
                boosted: false,
                swipes_left: 50,
                unlimited: req.user.planTier === 'pro' || req.user.role === 'admin' || req.user.role === 'super_admin',
            },
            genders,
            countries,
            filters,
            cards: discoverCards.length ? discoverCards : null,
            members: membersForView.length ? membersForView : null,
            matches: matches.length ? matches : null,
            dating_likes_count: likesList.length,
            can_see_likes: true,
            can_use_incognito: true,
            dating_upgrade: false,
            dating_paid: false,
            page_title: 'Dating — Grovia',
        });
    } catch (err) { return next(err); }
});

async function renderBlogsPage(req, res, next, forcedView = '') {
    try {
        // Non-blocking zero-extra-cron AI blog slot trigger (max 8x/day WAT, safe for Vercel Hobby tier)
        try { require('../services/autoBlogService').triggerAutoBlogIfDue(); } catch {}
        const [{ countries }, blogCats] = await Promise.all([
            loadCountriesAndGenders(),
            loadDomainCategories('blogs'),
        ]);
        const view = forcedView || '';
        if (view === 'new' || view === 'edit') {
            let editBlog = null;
            if (view === 'edit' && isOid(req.params.id)) {
                const raw = await BlogPost.findById(req.params.id).populate('authorId', 'firstName lastName username avatarUrl').lean();
                if (raw) editBlog = formatBlogAsSnginePost(raw);
            }
            return res.renderNova('blogs.tpl', {
                page: 'blogs',
                view,
                blog: editBlog,
                blogs_categories: blogCats,
                categories: blogCats,
                page_title: view === 'edit' ? 'Edit Article — Grovia' : 'Write Article — Grovia',
            });
        }

        if (view === 'blog') {
            const lookupId = req.params.id || req.params.slug;
            const found = (isOid(lookupId) ? await BlogPost.findById(lookupId).select('_id').lean() : null)
                || await BlogPost.findOne({ slug: req.params.slug || lookupId }).select('_id').lean();
            if (!found) return res.status(404).renderNova('404.tpl', { page: '404', page_title: 'Article Not Found — Grovia' }, 404);
            // Atomically increment real blog view count
            const raw = await BlogPost.findByIdAndUpdate(
                found._id,
                { $inc: { viewsCount: 1 } },
                { new: true }
            ).populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').lean();
            const viewerId = req.user ? String(req.user._id) : null;
            const isAdmin = Boolean(req.user && ['admin', 'super_admin', 'moderator'].includes(req.user.role));
            const blog = formatBlogAsSnginePost(raw, viewerId, isAdmin);
            // Include comments attached directly to the blog article or its linked feed post
            const linkedPost = await Post.findOne({ 'listingRef.kind': 'article', 'listingRef.refId': raw._id }).select('_id').lean();
            const commentTargets = linkedPost ? [raw._id, linkedPost._id] : [raw._id];
            const commentsRaw = await Comment.find({ targetId: { $in: commentTargets }, parentCommentId: null })
                .populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier')
                .sort({ createdAt: -1 })
                .limit(40)
                .lean();
            const stickers = Array.isArray(req.sngineStickers) ? req.sngineStickers : [];
            blog.post_comments = commentsRaw.map((c) => toSngineComment(c, viewerId, stickers));
            blog.comments = blog.post_comments.length;
            blog.comments_count = blog.post_comments.length;
            blog.comments_formatted = fmtNumShort(blog.post_comments.length);
            const latestDocs = await BlogPost.find({ _id: { $ne: raw._id } }).populate('authorId', 'firstName lastName username avatarUrl').sort({ createdAt: -1 }).limit(5).lean();
            return res.renderNova('blogs.tpl', {
                page: 'blogs',
                view: 'blog',
                blog,
                post: blog,
                reading_time: raw.readMinutes || 5,
                latest_blogs: latestDocs.map((d) => formatBlogAsSnginePost(d, viewerId, isAdmin)),
                blogs_categories: blogCats,
                categories: blogCats,
                page_title: `${raw.title} — Grovia Blogs`,
            });
        }

        const filter = {};
        let currentCategory = null;
        if (view === 'manage' && req.user) filter.authorId = req.user._id;
        else if (view === 'category' && req.params.catId) {
            currentCategory = blogCats.find((c) => c.category_id === req.params.catId || c.category_url === req.params.catSlug || c.category_url === req.params.catId) || null;
            if (currentCategory) filter.category = new RegExp(currentCategory.category_name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            else filter.category = new RegExp(String(req.params.catSlug || req.params.catId).replace(/[-_]+/g, ' '), 'i');
        }
        const q = String(req.params.query || req.query.query || '').trim();
        if (q) {
            const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.$or = [{ title: re }, { excerpt: re }, { bodyHtml: re }];
        }
        const docs = await BlogPost.find(filter).populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').sort({ createdAt: -1 }).limit(40).lean();
        const rows = docs.map(formatBlogAsSnginePost);
        return res.renderNova('blogs.tpl', {
            page: 'blogs',
            view,
            query: q,
            current_category: currentCategory,
            rows: rows.length ? rows : null,
            total: rows.length,
            promoted_blogs: null,
            blogs_categories: blogCats,
            categories: blogCats,
            countries,
            page_title: currentCategory ? `${currentCategory.category_name} — Grovia Blogs` : 'Blogs — Grovia',
        });
    } catch (err) { return next(err); }
}

router.get('/blogs', (req, res, next) => renderBlogsPage(req, res, next, ''));
router.get('/blogs/new', requireAuth, (req, res, next) => renderBlogsPage(req, res, next, 'new'));
router.get('/blogs/edit/:id', requireAuth, (req, res, next) => renderBlogsPage(req, res, next, 'edit'));
router.get('/blogs/manage', requireAuth, (req, res, next) => renderBlogsPage(req, res, next, 'manage'));
router.get(['/blogs/search', '/blogs/search/:query'], (req, res, next) => renderBlogsPage(req, res, next, 'search'));
router.get(['/blogs/category/:catId', '/blogs/category/:catId/:catSlug'], (req, res, next) => renderBlogsPage(req, res, next, 'category'));
router.get(['/blogs/:id/:slug', '/blogs/:slug'], (req, res, next) => renderBlogsPage(req, res, next, 'blog'));

router.get(['/support', '/support/tickets', '/support/tickets/new', '/support/tickets/:id'], requireAuth, async (req, res, next) => {
    try {
        const tickets = await SupportTicket.find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(40).lean();
        const view = req.path.endsWith('/new') ? 'new' : (req.params.id ? 'ticket' : '');
        return res.renderNova('support.tpl', { page: 'support', view, tickets, page_title: 'Support Center — Grovia' });
    } catch (err) { return next(err); }
});

router.get(['/developers', '/developers/apps', '/developers/new', '/developers/edit/:id', '/developers/share', '/developers/:view'], requireAuth, async (req, res, next) => {
    try {
        const view = req.path.includes('/edit/') ? 'edit'
            : (req.path === '/developers/new' ? 'new'
                : (req.path === '/developers/apps' ? 'apps'
                    : (req.path === '/developers/share' ? 'share' : (req.params.view || ''))));
        const [appsDocs, categories] = await Promise.all([
            DeveloperApp.find({ userId: req.user._id }).sort({ createdAt: -1 }).lean(),
            loadDomainCategories('apps'),
        ]);
        const apps = appsDocs.map((a) => ({
            app_id: String(a._id),
            app_auth_id: a.appAuthId,
            app_auth_secret: a.appAuthSecret,
            app_name: a.name,
            app_domain: a.domain,
            app_redirect_url: a.redirectUrl || '',
            app_description: a.description || '',
            app_category_id: a.category || '',
            app_icon: a.icon || '/images/pwa/icon-192.png',
            app_date: a.createdAt ? new Date(a.createdAt).toISOString().slice(0, 10) : '',
        }));
        const editApp = view === 'edit' && req.params.id
            ? apps.find((a) => a.app_auth_id === req.params.id || a.app_id === req.params.id) || null
            : null;
        return res.renderNova('developers.tpl', {
            page: 'developers',
            view,
            apps: apps.length ? apps : null,
            app: editApp,
            categories,
            page_title: 'Grovia Developers',
        });
    } catch (err) { return next(err); }
});

router.get('/api/oauth', requireAuth, async (req, res) => {
    const app = req.query.app_id ? await DeveloperApp.findOne({ appAuthId: req.query.app_id }).lean() : null;
    return res.renderNova('app_oauth.tpl', { page: 'app_oauth', app: app ? { app_id: String(app._id), app_name: app.name, app_icon: app.icon || '/images/pwa/icon-192.png' } : {}, page_title: 'Authorize App — Grovia' });
});

router.get(['/directory', '/directory/:view'], async (req, res, next) => {
    try {
        const view = req.params.view || '';
        const [users, pages, groups, events, posts] = await Promise.all([
            User.find({ status: 'active' }).limit(24).lean(),
            Page.find().limit(24).lean(),
            Group.find().limit(24).lean(),
            Event.find().limit(24).lean(),
            view === 'posts' ? getNewsfeedPosts(req, { limit: 20 }) : Promise.resolve([]),
        ]);
        let rows = users.map((u) => toSngineUser(u));
        if (view === 'pages') rows = pages.map((p) => mapPageDoc(p));
        else if (view === 'groups') rows = groups.map((g) => mapGroupDoc(g));
        else if (view === 'events') rows = events.map((e) => mapEventDoc(e));
        else if (view === 'posts') rows = posts;
        return res.renderNova('directory.tpl', {
            page: 'directory',
            view,
            rows: rows.length ? rows : null,
            pages: pages.map((p) => mapPageDoc(p)),
            groups: groups.map((g) => mapGroupDoc(g)),
            events: events.map((e) => mapEventDoc(e)),
            page_title: 'Directory — Grovia',
        });
    } catch (err) { return next(err); }
});

router.get('/static/:url', async (req, res) => {
    const doc = await StaticPage.findOne({ itemType: 'static_page', url: req.params.url }).lean();
    if (!doc) return res.status(404).renderNova('404.tpl', { page: '404', page_title: 'Page Not Found — Grovia' }, 404);
    return res.renderNova('static.tpl', { page: 'static', static_page: { page_title: doc.title, page_text: doc.text }, page_title: `${doc.title} — Grovia` });
});

router.get('/contacts', (req, res) => res.renderNova('contact.tpl', { page: 'contact', page_title: 'Contact Grovia' }));
router.get('/privacy-and-terms', (req, res) => {
    return res.renderNova('static.tpl', {
        page: 'static',
        static_page: {
            page_title: 'Grovia Privacy Policy & Terms of Service',
            page_text: req.platformConfig?.privacyTermsHtml || '<p>Grovia protects your personal data, encrypted sessions, and community safety across all Pan-African campuses and workspaces. You retain full ownership of your posts, media, and messages.</p>',
        },
        page_title: 'Privacy & Terms — Grovia',
    });
});
router.get('/get-app', (req, res) => {
    if (!req.platformConfig?.showAppDownloadPage && (!req.user || !['admin', 'super_admin'].includes(req.user.role))) {
        return res.redirect('/');
    }
    return res.renderNova('apps.tpl', { page: 'apps', page_title: 'Install Grovia App' });
});
router.get('/offline', (req, res) => res.render('offline'));

// =========================================================================
// 9. ALL 21 USER SETTINGS TABS (Account, Privacy & Security, Membership & Earnings, Tools & Data)
// =========================================================================
router.get(['/settings', '/settings/:view', '/settings/:view/:sub_view'], requireAuth, async (req, res, next) => {
    try {
        const view = req.params.view || '';
        const subView = req.params.sub_view || '';
        const [{ countries, genders }, sessions, blocks, addresses, plans, invitations, payouts, packages] = await Promise.all([
            loadCountriesAndGenders(),
            SessionActivity.find({ userId: req.user._id }).sort({ lastSeenAt: -1 }).limit(20).lean(),
            req.user.blockedUserIds?.length ? User.find({ _id: { $in: req.user.blockedUserIds } }).lean() : Promise.resolve([]),
            UserSocialMeta.find({ metaType: 'user_address', userId: req.user._id }).lean(),
            MonetizationPlan.find({ creatorId: req.user._id }).lean(),
            UserSocialMeta.find({ metaType: 'invitation_code', userId: req.user._id }).sort({ createdAt: -1 }).limit(30).lean(),
            PayoutRequest.find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(30).lean(),
            ProPackage.find({ active: true }).sort({ order: 1 }).lean(),
        ]);
        const myPkg = packages.find((p) => req.user.packageId && String(p._id) === String(req.user.packageId)) || null;
        const { extractSocialLinksValues } = require('../middleware/sngineContext');
        const socialLinksValues = extractSocialLinksValues(req.user.socialLinks, req.platformConfig?.sngineOptions);
        return res.renderNova('settings.tpl', {
            page: 'settings',
            view,
            sub_view: subView,
            social_links_values: socialLinksValues,
            countries,
            genders,
            sessions: sessions.map((s) => ({ session_id: String(s._id), user_browser: s.userAgent || 'Browser', user_os: s.device || 'Web', user_ip: s.ip || '', session_date: s.lastSeenAt ? new Date(s.lastSeenAt).toISOString() : '' })),
            blocks: blocks.map((b) => toSngineUser(b)),
            addresses: addresses.length ? addresses.map((a) => {
                const d = a.data || {};
                return {
                    address_id: String(a._id),
                    address_title: a.title || 'Address',
                    address_details: d.address || d.details || '',
                    address_city: d.city || '',
                    address_country: d.country || '',
                    address_zip_code: d.zip_code || d.zip || '',
                    address_phone: d.phone || '',
                };
            }) : null,
            monetization_plans: plans.map((p) => ({ plan_id: String(p._id), title: p.title, price: p.price, period_num: p.periodNum, period: p.period, custom_description: p.customDescription || '' })),
            invitation_codes: invitations.length ? invitations.map((iv) => ({
                code: iv.code,
                used: iv.status === 'used',
                status: iv.status,
                created_date: iv.createdAt ? new Date(iv.createdAt).toISOString() : '',
            })) : null,
            invitation_codes_stats: {
                available: 99,
                generated: invitations.length,
                used: invitations.filter((iv) => iv.status === 'used').length,
            },
            payments: payouts.map((p) => ({ payment_id: String(p._id), amount: p.amount, method: p.method, method_value: p.methodValue, status: p.status === 'paid' ? 1 : (p.status === 'declined' ? -1 : 0), time: p.createdAt ? new Date(p.createdAt).toISOString().slice(0, 10) : '' })),
            package: myPkg ? { package_id: String(myPkg._id), name: myPkg.name, price: myPkg.price, period_num: myPkg.periodNum, period: myPkg.period } : null,
            page_title: 'Settings — Grovia',
        });
    } catch (err) { return next(err); }
});

// =========================================================================
// 10. SEO & SYSTEM ROUTES (/sitemap.xml, /robots.txt, /llms.txt)
// =========================================================================
router.get('/robots.txt', (req, res) => {
    res.type('text/plain').send('User-agent: *\nAllow: /\nDisallow: /admincp\nDisallow: /modcp\nSitemap: /sitemap.xml\n');
});
router.get('/llms.txt', (req, res) => {
    res.type('text/plain').send('# Grovia\nGrovia is the Pan-African social network for students, creators, and professionals.\n');
});
router.get('/sitemap.xml', (req, res) => {
    const host = `${req.protocol}://${req.get('host')}`;
    const urls = ['/', '/people', '/pages', '/groups', '/events', '/jobs', '/courses', '/market', '/forums', '/blogs', '/games', '/movies'];
    const xml = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${host}${u}</loc></url>`).join('')}</urlset>`;
    res.type('application/xml').send(xml);
});

// =========================================================================
// 11. USER PROFILES (/my-profile, /u/:username, /:username, /:username/:view)
// =========================================================================
async function renderProfileView(req, res, next, usernameParam, viewParam = '') {
    try {
        const cleanUser = String(usernameParam || '').toLowerCase().trim();
        const target = await User.findOne({ username: cleanUser }).lean();
        if (!target) return next();

        const viewerId = req.user ? String(req.user._id) : null;
        const [rels, { storyUserSet, unviewedStorySet }, posts, followersDocs, followingDocs, myPages, myGroups, myEvents, acceptedConns, totalReelsCount, totalVideosCount] = await Promise.all([
            getViewerRelations(viewerId),
            getActiveStories(viewerId),
            getNewsfeedPosts(req, { authorId: target._id, view: 'posts_profile', limit: 30 }),
            Follow.find({ targetType: 'user', targetId: target._id }).populate('followerId', 'firstName lastName username avatarUrl isVerifiedBadge planTier role isFounder isTrusted spamStatus country geo.country location').limit(40).lean(),
            Follow.find({ followerId: target._id, targetType: 'user' }).select('targetId').limit(40).lean(),
            Page.find({ ownerId: target._id }).limit(12).lean(),
            Group.find({ creatorId: target._id }).limit(12).lean(),
            Event.find({ creatorId: target._id }).limit(12).lean(),
            Connection.find({ status: 'accepted', $or: [{ requesterId: target._id }, { recipientId: target._id }] }).limit(40).lean(),
            Post.countDocuments({ authorId: target._id, type: 'reel', isHiddenByMod: { $ne: true } }),
            Post.countDocuments({ authorId: target._id, $or: [{ type: 'video' }, { 'media.mimeType': /^video\//i }], isHiddenByMod: { $ne: true } }),
        ]);
        const followingIds = followingDocs.map((f) => f.targetId).filter(Boolean);
        const friendIds = acceptedConns.map((c) => (String(c.requesterId) === String(target._id) ? c.recipientId : c.requesterId)).filter(Boolean);
        const [followingUsers, friendUsers] = await Promise.all([
            followingIds.length ? User.find({ _id: { $in: followingIds } }).select('firstName lastName username avatarUrl isVerifiedBadge planTier role isFounder isTrusted spamStatus country geo.country location').lean() : Promise.resolve([]),
            friendIds.length ? User.find({ _id: { $in: friendIds } }).select('firstName lastName username avatarUrl isVerifiedBadge planTier role isFounder isTrusted spamStatus country geo.country location').lean() : Promise.resolve([]),
        ]);

        const relOpts = { ...rels, storyUserSet, unviewedStorySet };
        const baseUser = toSngineUser(target, relOpts);
        const followersList = followersDocs.filter((f) => f.followerId).map((f) => toSngineUser(f.followerId, relOpts));
        const followingsList = followingUsers.map((u) => toSngineUser(u, relOpts));
        const friendsList = friendUsers.length ? friendUsers.map((u) => toSngineUser(u, relOpts)) : followersList;
        const photosList = posts.flatMap((p) => p.photos || []).slice(0, 24);
        const videosList = posts.filter((p) => p.video && p.post_type !== 'reel').map((p) => p.video);
        const reelsList = posts.filter((p) => p.reel || p.post_type === 'reel').map((p) => p.reel || p.video).filter(Boolean);
        const profile = {
            ...baseUser,
            followers: followersList.length ? followersList : null,
            followers_count: Math.max(baseUser.followers_count, followersList.length),
            followings: followingsList.length ? followingsList : null,
            followings_count: Math.max(baseUser.followings_count, followingsList.length),
            friends: friendsList.length ? friendsList : null,
            friends_count: Math.max(baseUser.friends_count, friendsList.length),
            photos: photosList.length ? photosList : null,
            photos_count: photosList.length,
            albums: [],
            videos: videosList.length ? videosList : null,
            videos_count: Math.max(totalVideosCount, videosList.length),
            reels: reelsList.length ? reelsList : null,
            reels_count: Math.max(totalReelsCount, reelsList.length),
            pages: myPages.map((p) => mapPageDoc(p, new Set(), viewerId)),
            groups: myGroups.map((g) => mapGroupDoc(g, new Set(), viewerId)),
            events: myEvents.map((e) => mapEventDoc(e, new Map(), viewerId)),
        };

        // Resolve incoming gift celebration modal (?gift=<giftId>&from=<senderId>)
        let giftObj = null;
        const giftParam = String(req.query.gift || '').trim();
        if (giftParam && isOid(giftParam)) {
            const gDoc = await Gift.findById(giftParam).lean().catch(() => null);
            if (gDoc) {
                const fromId = String(req.query.from || '').trim();
                const senderDoc = isOid(fromId)
                    ? await User.findById(fromId).select('username firstName lastName').lean().catch(() => null)
                    : null;
                giftObj = {
                    gift_id: String(gDoc._id),
                    title: gDoc.title || 'Gift',
                    image: gDoc.image || '/nova/images/reactions/love.png',
                    points: Number(gDoc.price || 0),
                    user_name: senderDoc ? senderDoc.username : profile.user_name,
                    user_firstname: senderDoc ? (senderDoc.firstName || senderDoc.username) : profile.user_firstname,
                    user_lastname: senderDoc ? (senderDoc.lastName || '') : profile.user_lastname,
                };
            }
        }

        return res.renderNova('profile.tpl', {
            page: 'profile',
            view: viewParam,
            profile,
            gift: giftObj,
            posts: posts.length ? posts : null,
            pinned_post: posts.find((p) => p.is_pinned) || null,
            page_title: `${profile.name} (@${profile.user_name}) — Grovia`,
        });
    } catch (err) {
        return next(err);
    }
}

router.get('/my-profile', requireAuth, (req, res, next) => renderProfileView(req, res, next, req.user.username, ''));
router.get('/u/:username', (req, res, next) => renderProfileView(req, res, next, req.params.username, ''));
router.get('/:username', (req, res, next) => {
    const seg = String(req.params.username || '');
    if (/^(api|auth|includes|content|nova|images|css|js|uploads|pusher|admincp|modcp|admin|favicon|manifest|sw\.js)/i.test(seg)) return next();
    return renderProfileView(req, res, next, seg, '');
});
router.get('/:username/:view', (req, res, next) => {
    const seg = String(req.params.username || '');
    if (/^(api|auth|includes|content|nova|images|css|js|uploads|pusher|admincp|modcp|admin)/i.test(seg)) return next();
    return renderProfileView(req, res, next, seg, req.params.view || '');
});

module.exports = router;
