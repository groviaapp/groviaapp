const express = require('express');
const route = express.Router();
const { isDbConnected } = require('../config/db');
const { requireAuth, requireGuest } = require('../middleware/auth');
const {
    User,
    Connection,
    Follow,
    Post,
    Story,
    SavedPost,
    HiddenPost,
    Comment,
    Album,
    Group,
    GroupMember,
    Page,
    Event,
    EventRsvp,
    Notification,
    CelebrationWish,
    BlogPost,
    HelpArticle,
    SessionActivity,
    AdCampaign,
} = require('../models');
const { getRankedFeed, getViewerGraph, hydratePosts } = require('../services/feedRankerService');
const { getPeopleYouMayKnow, getSuggestedGroups, getRelatedEvents } = require('../services/recommendationService');
const { getSuggestedStories, filterActiveStoryItems } = require('../services/storyService');
const { enrichEvents, queryEvents, getCelebrationsData } = require('../services/eventCelebrationService');
const { queryGroups, queryPages, enrichGroups, enrichPages } = require('../services/groupPageService');
const { getUnreadSummary } = require('../services/notificationService');
const { getUserConversations } = require('../services/messagingService');
const { globalSearch } = require('../services/searchService');
const {
    convertAdAmount,
    getPricingForCurrency,
    getPaystackSettings,
    verifyPaystackCallback,
    verifyPaystackTransaction,
} = require('../services/paystackService');
const { finalizeCampaignPayment, trackAdMetric, selectPlacementAds } = require('../services/adService');

const CHROME_CACHE_TTL_MS = 10_000;
const GLOBAL_CHROME_TTL_MS = 45_000;
let cachedLatestNews = { data: null, ts: 0 };
let cachedActiveContacts = { data: null, ts: 0 };
const userChromeCache = new Map();
const rightRailAdsCache = new Map();

async function getCachedLatestNews() {
    if (cachedLatestNews.data && Date.now() - cachedLatestNews.ts < GLOBAL_CHROME_TTL_MS) {
        return cachedLatestNews.data;
    }
    const rows = await BlogPost.find({ isPublished: true, isFeaturedNews: true })
        .sort({ publishedAt: -1 })
        .limit(4)
        .select('title slug publishedAt createdAt')
        .lean();
    cachedLatestNews = { data: rows, ts: Date.now() };
    return rows;
}

async function getCachedNavContacts(excludeUserId) {
    if (!excludeUserId) return [];
    if (!cachedActiveContacts.data || Date.now() - cachedActiveContacts.ts >= 25_000) {
        const rows = await User.find({ status: 'active' })
            .sort({ lastActiveAt: -1, createdAt: -1 })
            .limit(18)
            .select('firstName lastName username avatarUrl headline lastActiveAt isVerifiedBadge planTier')
            .lean();
        cachedActiveContacts = { data: rows, ts: Date.now() };
    }
    const ex = String(excludeUserId);
    return cachedActiveContacts.data.filter((u) => String(u._id) !== ex).slice(0, 15);
}

async function loadChromeContext(req, { includeSidebar = true, includeContacts = true } = {}) {
    if (!isDbConnected()) {
        return {
            navNotifications: [],
            navUnreadCount: 0,
            navConversations: [],
            navContacts: [],
            whoToFollow: [],
            latestNews: [],
            rightRailAds: [],
        };
    }

    const userId = req.user?._id ? String(req.user._id) : null;
    const geoSig = req.viewerGeo ? `${req.viewerGeo.city || ''}:${req.viewerGeo.state || ''}` : '';

    let userSlice = userId ? userChromeCache.get(userId) : null;
    const needUserFetch = Boolean(userId && (!userSlice || Date.now() - userSlice.ts >= CHROME_CACHE_TTL_MS));

    let adSlice = includeSidebar ? rightRailAdsCache.get(`${userId || 'guest'}:${geoSig}`) : null;
    const needAdFetch = Boolean(includeSidebar && (!adSlice || Date.now() - adSlice.ts >= 30_000));

    const [freshNotifs, freshConvs, freshWho, freshNews, freshContacts, freshAds] = await Promise.all([
        needUserFetch ? getUnreadSummary(req.user._id, 6) : Promise.resolve(userSlice?.notifSummary || { items: [], unreadCount: 0 }),
        needUserFetch ? getUserConversations(req.user._id) : Promise.resolve(userSlice?.navConversations || []),
        includeSidebar ? getPeopleYouMayKnow(req.user?._id || null, 12, req.viewerGeo || null) : Promise.resolve([]),
        includeSidebar ? getCachedLatestNews() : Promise.resolve([]),
        includeContacts ? getCachedNavContacts(userId) : Promise.resolve([]),
        needAdFetch
            ? selectPlacementAds({ placement: 'right_rail', viewerId: req.user?._id || null, viewerGeo: req.viewerGeo || null, limit: 1 })
            : Promise.resolve(adSlice?.data || []),
    ]);

    if (needUserFetch && userId) {
        if (userChromeCache.size > 300) userChromeCache.clear();
        userChromeCache.set(userId, { notifSummary: freshNotifs, navConversations: freshConvs, ts: Date.now() });
    }
    if (needAdFetch && includeSidebar) {
        if (rightRailAdsCache.size > 200) rightRailAdsCache.clear();
        rightRailAdsCache.set(`${userId || 'guest'}:${geoSig}`, { data: freshAds, ts: Date.now() });
    }

    return {
        navNotifications: freshNotifs.items || [],
        navUnreadCount: freshNotifs.unreadCount || 0,
        navConversations: freshConvs || [],
        navContacts: freshContacts || [],
        whoToFollow: freshWho || [],
        latestNews: freshNews || [],
        rightRailAds: freshAds || [],
    };
}

async function resolveProfileTarget(req) {
    if (!isDbConnected()) return null;
    if (req.params.username) {
        return User.findOne({ username: req.params.username.toLowerCase(), status: 'active' })
            .populate('interests', 'pageName displayName slug avatarUrl followersCount isVerified')
            .lean();
    }
    if (req.user) {
        return User.findById(req.user._id)
            .populate('interests', 'pageName displayName slug avatarUrl followersCount isVerified')
            .lean();
    }
    return User.findOne({ status: 'active' })
        .sort({ createdAt: 1 })
        .populate('interests', 'pageName displayName slug avatarUrl followersCount isVerified')
        .lean();
}

route.get('/lang/:code', async (req, res) => {
    const lang = String(req.params.code || '').toLowerCase().startsWith('fr') ? 'fr' : 'en';
    res.cookie('social_lang', lang, { maxAge: 365 * 24 * 60 * 60 * 1000, httpOnly: false, sameSite: 'lax' });
    if (req.user && isDbConnected()) {
        await User.updateOne({ _id: req.user._id }, { $set: { preferredLanguage: lang } }).catch(() => {});
    }
    const back = req.get('referer');
    if (back) {
        try {
            const parsed = new URL(back);
            if (parsed.pathname && parsed.pathname.startsWith('/')) {
                return res.redirect(parsed.pathname + parsed.search);
            }
        } catch { /* ignore */ }
    }
    return res.redirect('/');
});
route.get('/sign-in', requireGuest, (req, res) => {
    const authNotice = req.query.reset
        ? 'Password updated successfully. Please sign in.'
        : (req.query.verified ? 'Email verified successfully. Please sign in.' : null);
    const nextUrl = typeof req.query.next === 'string' && req.query.next.startsWith('/') ? req.query.next : '';
    res.render('sign-in-advance', { authError: null, authNotice, requires2FA: false, emailValue: '', nextUrl });
});

route.get('/sign-in-advance', requireGuest, (req, res) => {
    const authNotice = req.query.reset
        ? 'Password updated successfully. Please sign in.'
        : (req.query.verified ? 'Email verified successfully. Please sign in.' : null);
    const nextUrl = typeof req.query.next === 'string' && req.query.next.startsWith('/') ? req.query.next : '';
    res.render('sign-in-advance', { authError: null, authNotice, requires2FA: false, emailValue: '', nextUrl });
});

route.get('/sign-up', requireGuest, (req, res) => {
    res.render('sign-up-advance', { authError: null });
});

route.get('/sign-up-advance', requireGuest, (req, res) => {
    res.render('sign-up-advance', { authError: null });
});

route.get('/forgot-password', (req, res) => {
    res.render('forgot-password-advance', { authError: null, authSuccess: null, resetToken: null });
});

route.get('/forgot-password-advance', (req, res) => {
    res.render('forgot-password-advance', { authError: null, authSuccess: null, resetToken: null });
});

route.get('/reset-password/:token', (req, res) => {
    res.render('forgot-password-advance', { authError: null, authSuccess: null, resetToken: req.params.token });
});

/* ============================================================
   HOME FEEDS & DISCOVERY
============================================================ */
route.get('/', async (req, res, next) => {
    try {
        const viewerId = req.user?._id || null;
        const viewerLang = req.viewerLang || 'en';
        const [chrome, feed, suggestedStories] = await Promise.all([
            loadChromeContext(req),
            isDbConnected()
                ? getRankedFeed({ viewerId, limit: 5, platformConfig: req.platformConfig, viewerGeo: req.viewerGeo || null, viewerLang })
                : Promise.resolve({ posts: [], nextCursor: null, hasMore: false }),
            isDbConnected()
                ? getSuggestedStories(viewerId, 8)
                : Promise.resolve([]),
        ]);
        return res.render('index', {
            ...chrome,
            posts: feed.posts,
            nextCursor: feed.nextCursor,
            hasMore: Boolean(feed.hasMore),
            peopleYouMayKnow: chrome.whoToFollow,
            suggestedStories,
        });
    } catch (err) {
        return next(err);
    }
});

route.get('/index-classic', async (req, res, next) => {
    try {
        const viewerId = req.user?._id || null;
        const viewerLang = req.viewerLang || 'en';
        const [chrome, feed, acceptedConns, classicGroups] = await Promise.all([
            loadChromeContext(req),
            isDbConnected()
                ? getRankedFeed({ viewerId, limit: 5, platformConfig: req.platformConfig, viewerGeo: req.viewerGeo || null, viewerLang })
                : Promise.resolve({ posts: [], nextCursor: null, hasMore: false }),
            isDbConnected() && viewerId
                ? Connection.find({
                    $or: [{ requesterId: viewerId }, { recipientId: viewerId }],
                    status: 'accepted',
                })
                    .limit(12)
                    .populate('requesterId recipientId', 'firstName lastName username avatarUrl lastActiveAt isVerifiedBadge planTier')
                    .lean()
                : Promise.resolve([]),
            isDbConnected()
                ? Group.find({}).sort({ membersCount: -1 }).limit(5).select('name slug avatarUrl membersCount').lean()
                : Promise.resolve([]),
        ]);

        // Merge direct conversations & connections into classic right sidebar Contacts
        const convByPeer = new Map();
        (chrome.navConversations || []).forEach((conv) => {
            const peer = conv.others && conv.others[0];
            if (peer && peer._id) convByPeer.set(String(peer._id), String(conv._id));
        });

        const contactMap = new Map();
        (acceptedConns || []).forEach((c) => {
            const peer = String(c.requesterId?._id) === String(viewerId) ? c.recipientId : c.requesterId;
            if (!peer || !peer._id) return;
            const pid = String(peer._id);
            contactMap.set(pid, {
                _id: peer._id,
                fullName: [peer.firstName, peer.lastName].filter(Boolean).join(' '),
                username: peer.username,
                avatarUrl: peer.avatarUrl || '/images/avatar/01.jpg',
                convId: convByPeer.get(pid) || '',
                lastActiveAt: peer.lastActiveAt || null,
            });
        });
        (chrome.whoToFollow || []).forEach((u) => {
            const uid = String(u._id);
            if (!contactMap.has(uid)) {
                contactMap.set(uid, {
                    _id: u._id,
                    fullName: [u.firstName, u.lastName].filter(Boolean).join(' '),
                    username: u.username,
                    avatarUrl: u.avatarUrl || '/images/avatar/04.jpg',
                    convId: convByPeer.get(uid) || '',
                    lastActiveAt: u.lastActiveAt || null,
                });
            }
        });

        return res.render('index-classic', {
            ...chrome,
            posts: feed.posts,
            nextCursor: feed.nextCursor,
            hasMore: Boolean(feed.hasMore),
            classicContacts: Array.from(contactMap.values()).slice(0, 10),
            classicGroups: classicGroups || [],
        });
    } catch (err) {
        return next(err);
    }
});

route.get('/index-post', async (req, res, next) => {
    try {
        const viewerId = req.user?._id || null;
        const viewerGeo = req.viewerGeo || null;
        const viewerLang = req.viewerLang || 'en';
        const [chrome, forYou, covid, trending, news, sports, entertainment] = await Promise.all([
            loadChromeContext(req),
            isDbConnected() ? getRankedFeed({ viewerId, limit: 12, platformConfig: req.platformConfig, viewerGeo, viewerLang }) : { posts: [], nextCursor: null },
            isDbConnected() ? getRankedFeed({ viewerId, limit: 9, filter: { category: 'covid-19' }, viewerGeo, viewerLang }) : { posts: [] },
            isDbConnected() ? getRankedFeed({ viewerId, limit: 9, filter: { category: 'trending' }, viewerGeo, viewerLang }) : { posts: [] },
            isDbConnected() ? getRankedFeed({ viewerId, limit: 9, filter: { category: 'news' }, viewerGeo, viewerLang }) : { posts: [] },
            isDbConnected() ? getRankedFeed({ viewerId, limit: 9, filter: { category: 'sports' }, viewerGeo, viewerLang }) : { posts: [] },
            isDbConnected() ? getRankedFeed({ viewerId, limit: 9, filter: { category: 'entertainment' }, viewerGeo, viewerLang }) : { posts: [] },
        ]);
        return res.render('index-post', {
            ...chrome,
            posts: forYou.posts,
            nextCursor: forYou.nextCursor || null,
            covidPosts: covid.posts,
            trendingPosts: trending.posts,
            newsPosts: news.posts,
            sportsPosts: sports.posts,
            entertainmentPosts: entertainment.posts,
        });
    } catch (err) {
        return next(err);
    }
});

route.get('/index-video', async (req, res, next) => {
    try {
        const [chrome, videos] = await Promise.all([
            loadChromeContext(req),
            isDbConnected()
                ? Post.find({ type: 'video', isHiddenByMod: false }).sort({ viewsCount: -1, createdAt: -1 }).limit(18)
                    .populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge').lean()
                : Promise.resolve([]),
        ]);
        return res.render('index-video', { ...chrome, videos });
    } catch (err) {
        return next(err);
    }
});

route.get('/index-event', async (req, res, next) => {
    try {
        const searchWhat = String(req.query.q || '').trim();
        const searchWhere = String(req.query.where || '').trim();
        const selectedCategory = String(req.query.category || '').trim();

        const evFilter = { isCancelled: false };
        if (searchWhat) {
            evFilter.$or = [
                { title: new RegExp(searchWhat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') },
                { description: new RegExp(searchWhat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') },
            ];
        }
        if (searchWhere) {
            evFilter.location = new RegExp(searchWhere.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        }
        if (selectedCategory) {
            evFilter.category = new RegExp(selectedCategory.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        }

        const [chrome, events, exploreGroups] = await Promise.all([
            loadChromeContext(req),
            isDbConnected()
                ? Event.find(evFilter).sort({ startAt: 1 }).limit(12).populate('creatorId', 'firstName lastName username avatarUrl').lean()
                : Promise.resolve([]),
            isDbConnected()
                ? Group.find({}).sort({ membersCount: -1 }).limit(3).lean()
                : Promise.resolve([]),
        ]);

        return res.render('index-event', {
            ...chrome,
            events,
            featuredEvent: events[0] || null,
            exploreGroups,
            searchWhat,
            searchWhere,
            selectedCategory,
        });
    } catch (err) {
        return next(err);
    }
});

route.get('/landing', async (req, res, next) => {
    try {
        if (!req.platformConfig?.showLandingPage) {
            return res.status(404).render('error-404', {});
        }
        const chrome = await loadChromeContext(req);
        return res.render('landing', { ...chrome });
    } catch (err) {
        return next(err);
    }
});

route.get('/app-download', async (req, res, next) => {
    try {
        if (!req.platformConfig?.showAppDownloadPage) {
            return res.status(404).render('error-404', {});
        }
        const chrome = await loadChromeContext(req);
        return res.render('app-download', { ...chrome });
    } catch (err) {
        return next(err);
    }
});

route.get('/search', async (req, res, next) => {
    try {
        const q = String(req.query.q || '').trim();
        const [chrome, results] = await Promise.all([
            loadChromeContext(req),
            isDbConnected()
                ? globalSearch({ query: q, viewerId: req.user?._id || null, limit: 12 })
                : Promise.resolve({ users: [], posts: [], groups: [], pages: [], events: [], blogs: [], help: [] }),
        ]);
        return res.render('index-post', {
            ...chrome,
            searchQuery: q,
            searchResults: results,
            posts: results.posts || [],
            nextCursor: null,
            covidPosts: [],
            trendingPosts: [],
            newsPosts: [],
            sportsPosts: [],
            entertainmentPosts: [],
        });
    } catch (err) {
        return next(err);
    }
});

/* ============================================================
   POST & VIDEO DETAILS
============================================================ */
async function renderPostDetails(req, res, next) {
    try {
        let post = null;
        let totalTopLevelComments = 0;
        const [chrome, raw] = await Promise.all([
            loadChromeContext(req, { includeSidebar: false, includeContacts: true }),
            isDbConnected()
                ? Post.findOne(req.params.id ? { _id: req.params.id } : { isHiddenByMod: false })
                    .sort({ createdAt: -1 })
                    .populate('authorId', 'firstName lastName username avatarUrl headline designation isVerifiedBadge planTier isFounder')
                    .populate('groupId', 'name slug')
                    .populate('pageId', 'displayName slug avatarUrl isVerified')
                    .populate('eventId', 'title slug coverUrl startDate startTime startAt location isOnline category')
                    .populate({
                        path: 'repostOfId',
                        populate: [
                            { path: 'authorId', select: 'firstName lastName username avatarUrl headline isVerifiedBadge planTier isFounder' },
                            { path: 'eventId', select: 'title slug coverUrl startDate startTime startAt location isOnline category' },
                        ],
                    })
                    .lean()
                : Promise.resolve(null),
        ]);
        if (isDbConnected() && raw) {
            if (raw.type === 'sponsored') {
                trackAdMetric({ postId: raw._id, metric: 'views', viewerId: req.user?._id || null }).catch(() => {});
            }
            const graph = await getViewerGraph(req.user?._id || null);
            const [[hydrated], topCount] = await Promise.all([
                hydratePosts([raw], req.user?._id || null, graph, { commentLimit: 100, replyLimit: 50, viewerLang: req.viewerLang || 'en' }),
                Comment.countDocuments({ targetType: 'post', targetId: raw._id, parentCommentId: null, isHiddenByMod: false }),
            ]);
            post = hydrated;
            totalTopLevelComments = topCount;
        }
        return res.render('post-details', { ...chrome, post, totalTopLevelComments });
    } catch (err) {
        return next(err);
    }
}
route.get('/post-details', renderPostDetails);
route.get('/posts/:id', renderPostDetails);

route.get('/post-videos', async (req, res, next) => {
    try {
        const viewerId = req.user?._id || null;
        const [chrome, allVideos, liveVideos, savedVideoDocs, videoAds] = await Promise.all([
            loadChromeContext(req, { includeSidebar: false, includeContacts: true }),
            isDbConnected()
                ? Post.find({ type: 'video', isHiddenByMod: false }).sort({ createdAt: -1 }).limit(36)
                    .populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').lean()
                : Promise.resolve([]),
            isDbConnected()
                ? Post.find({ type: 'video', isLiveVideo: true, isHiddenByMod: false }).sort({ createdAt: -1 }).limit(18)
                    .populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').lean()
                : Promise.resolve([]),
            isDbConnected() && viewerId
                ? SavedPost.find({ userId: viewerId }).sort({ createdAt: -1 }).limit(24)
                    .populate({
                        path: 'postId',
                        match: { type: 'video', isHiddenByMod: false },
                        populate: { path: 'authorId', select: 'firstName lastName username avatarUrl isVerifiedBadge planTier' },
                    }).lean()
                : Promise.resolve([]),
            isDbConnected()
                ? selectPlacementAds({ placement: 'video_feed', viewerId, viewerGeo: req.viewerGeo || null, limit: 2 })
                : Promise.resolve([]),
        ]);
        const savedVideos = (savedVideoDocs || []).map((s) => s.postId).filter(Boolean);
        const showVideos = (allVideos || []).filter((v) => v.category === 'show' || v.category === 'entertainment' || (v.media?.[0]?.durationSec || 0) >= 60);
        return res.render('post-videos', {
            ...chrome,
            videos: allVideos,
            liveVideos,
            showVideos,
            savedVideos,
            videoAds,
            activeTab: String(req.query.tab || 'home'),
        });
    } catch (err) {
        return next(err);
    }
});

async function renderVideoDetails(viewName, req, res, next) {
    try {
        let relatedVideos = [];
        let comments = [];
        const [chrome, video] = await Promise.all([
            loadChromeContext(req, { includeSidebar: false, includeContacts: true }),
            isDbConnected()
                ? Post.findOne(req.params.id ? { _id: req.params.id, type: 'video' } : { type: 'video', isHiddenByMod: false })
                    .sort({ createdAt: -1 })
                    .populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier')
                    .lean()
                : Promise.resolve(null),
        ]);
        if (isDbConnected()) {
            if (video) {
                await Post.updateOne({ _id: video._id }, { $inc: { viewsCount: 1 } });
                [relatedVideos, comments] = await Promise.all([
                    Post.find({ _id: { $ne: video._id }, type: 'video', isHiddenByMod: false }).limit(6)
                        .populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').lean(),
                    Comment.find({ targetType: 'post', targetId: video._id, parentCommentId: null, isHiddenByMod: false })
                        .sort({ createdAt: -1 }).limit(20)
                        .populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').lean(),
                ]);
            }
        }
        return res.render(viewName, { ...chrome, video, relatedVideos, comments });
    } catch (err) {
        return next(err);
    }
}
route.get('/post-video-details', (req, res, next) => renderVideoDetails('post-video-details', req, res, next));
route.get('/video-details', (req, res, next) => renderVideoDetails('video-details', req, res, next));
route.get('/videos/:id', (req, res, next) => renderVideoDetails('video-details', req, res, next));

/* ============================================================
   PROFILES (/my-profile* and /u/:username*)
============================================================ */
async function renderProfileView(viewName, req, res, next) {
    try {
        const needWhoToFollow = viewName === 'my-profile-connections';
        const [chrome, profileUser] = await Promise.all([
            loadChromeContext(req, { includeSidebar: needWhoToFollow, includeContacts: true }),
            resolveProfileTarget(req),
        ]);
        if (!profileUser && isDbConnected() && req.params.username) {
            return res.status(404).render('error-404', {});
        }
        const pid = profileUser?._id || null;
        const isOwnProfile = Boolean(req.user && pid && String(req.user._id) === String(pid));

        let posts = [];
        let postsHasMore = false;
        let albums = [];
        let videos = [];
        let events = [];
        let connections = [];
        let followers = [];
        let pendingRequests = [];
        let profilePhotos = [];
        let interestPages = [];
        let viewerIsFollowing = false;
        let viewerConnection = null;
        let profileStory = null;
        let profileHasUnviewedStory = false;

        if (isDbConnected() && pid) {
            const viewerId = req.user?._id || null;
            const [feedRes, albumDocs, photoPosts, videoDocs, rsvps, connDocs, reqDocs, allPages, followDoc, connWithViewer, activeStoryDocs, followerDocs, viewerFollowingDocs] = await Promise.all([
                getRankedFeed({ viewerId, limit: 5, filter: { authorId: pid }, viewerLang: req.viewerLang || 'en' }),
                Album.find({ ownerId: pid, isHiddenByMod: false }).sort({ createdAt: -1 }).limit(12).lean(),
                Post.find({ authorId: pid, type: 'photo', isHiddenByMod: false }).sort({ createdAt: -1 }).limit(12).select('media createdAt').lean(),
                Post.find({ authorId: pid, type: 'video', isHiddenByMod: false }).sort({ createdAt: -1 }).limit(12).lean(),
                EventRsvp.find({ userId: pid, status: { $in: ['going', 'interested'] } }).populate('eventId').limit(12).lean(),
                Connection.find({ $or: [{ requesterId: pid }, { recipientId: pid }], status: 'accepted' })
                    .populate('requesterId recipientId', 'firstName lastName username avatarUrl headline designation isVerifiedBadge planTier')
                    .limit(30).lean(),
                isOwnProfile
                    ? Connection.find({ recipientId: pid, status: 'pending' })
                        .populate('requesterId', 'firstName lastName username avatarUrl headline isVerifiedBadge planTier').lean()
                    : Promise.resolve([]),
                Page.find({ isSuspended: false }).sort({ followersCount: -1 }).limit(12).select('pageName displayName slug avatarUrl followersCount isVerified').lean(),
                viewerId && !isOwnProfile
                    ? Follow.exists({ followerId: viewerId, targetType: 'user', targetId: pid })
                    : Promise.resolve(null),
                viewerId && !isOwnProfile
                    ? Connection.findOne({
                        $or: [
                            { requesterId: viewerId, recipientId: pid },
                            { requesterId: pid, recipientId: viewerId },
                        ],
                    }).lean()
                    : Promise.resolve(null),
                Story.find({ authorId: pid, expiresAt: { $gt: new Date() } }).sort({ updatedAt: -1 }).lean(),
                Follow.find({ targetType: 'user', targetId: pid })
                    .sort({ createdAt: -1 })
                    .limit(50)
                    .populate('followerId', 'firstName lastName username avatarUrl headline designation isVerifiedBadge planTier role isFounder status')
                    .lean(),
                viewerId
                    ? Follow.find({ followerId: viewerId, targetType: 'user' }).select('targetId').lean()
                    : Promise.resolve([]),
            ]);
            const viewerFollowingSet = new Set((viewerFollowingDocs || []).map((f) => String(f.targetId)));
            const allowUnfollowAdmin = Boolean(req.platformConfig?.allowUnfollowAdmin);
            const viewerIsAdmin = Boolean(req.user && (req.user.role === 'admin' || req.user.role === 'super_admin'));
            const seenFollowerIds = new Set();
            followers = (followerDocs || []).map((f) => f.followerId).filter((u) => {
                if (!u || !u._id || (u.status && u.status !== 'active')) return false;
                const uid = String(u._id);
                if (uid === String(pid) || seenFollowerIds.has(uid)) return false;
                seenFollowerIds.add(uid);
                return true;
            }).map((u) => {
                const isProtectedTarget = Boolean(u.isFounder || u.role === 'admin' || u.role === 'super_admin');
                return {
                    ...u,
                    viewerIsFollowing: viewerFollowingSet.has(String(u._id)),
                    canUnfollow: !(isProtectedTarget && !allowUnfollowAdmin && !viewerIsAdmin),
                };
            });
            posts = feedRes.posts;
            postsHasMore = Boolean(feedRes.hasMore);
            albums = albumDocs;
            videos = videoDocs;
            events = rsvps.map((r) => r.eventId).filter(Boolean);
            const seenConnIds = new Set();
            connections = (connDocs || []).map((c) => {
                const other = String(c.requesterId?._id) === String(pid) ? c.recipientId : c.requesterId;
                return { connectionId: c._id, user: other };
            }).filter((x) => {
                const uid = x.user && x.user._id ? String(x.user._id) : '';
                if (!uid || uid === String(pid) || seenConnIds.has(uid)) return false;
                seenConnIds.add(uid);
                return true;
            });
            const seenPendingIds = new Set();
            pendingRequests = (reqDocs || []).filter((r) => {
                const uid = r && r.requesterId && r.requesterId._id ? String(r.requesterId._id) : '';
                if (!uid || uid === String(pid) || seenConnIds.has(uid) || seenPendingIds.has(uid)) return false;
                seenPendingIds.add(uid);
                return true;
            });
            if (Array.isArray(chrome.whoToFollow)) {
                const seenSuggestIds = new Set();
                chrome.whoToFollow = chrome.whoToFollow.filter((person) => {
                    const uid = person && person._id ? String(person._id) : '';
                    if (!uid || uid === String(pid) || seenConnIds.has(uid) || seenPendingIds.has(uid) || seenSuggestIds.has(uid)) {
                        return false;
                    }
                    seenSuggestIds.add(uid);
                    return true;
                });
            }
            interestPages = allPages;
            viewerIsFollowing = Boolean(followDoc);
            viewerConnection = connWithViewer;
            const nowMs = Date.now();
            const validStoryDocs = (activeStoryDocs || [])
                .map((sd) => ({ ...sd, activeItems: filterActiveStoryItems(sd, nowMs) }))
                .filter((sd) => sd.activeItems.length > 0);
            if (validStoryDocs.length > 0) {
                const isBlocked = viewerConnection && viewerConnection.status === 'blocked' && !isOwnProfile;
                if (!isBlocked) {
                    const mappedItems = [];
                    validStoryDocs.forEach((sdoc) => {
                        sdoc.activeItems.forEach((it) => {
                            mappedItems.push({
                                id: String(it._id),
                                storyId: String(sdoc._id),
                                type: it.type || 'photo',
                                src: it.url,
                                preview: it.previewUrl || it.url,
                                length: it.durationSec || 5,
                                link: it.link || '',
                                linkText: it.linkText || '',
                                createdAt: it.createdAt || sdoc.createdAt,
                                seen: viewerId
                                    ? (it.seenByUserIds || []).some((sid) => String(sid) === String(viewerId))
                                    : false,
                            });
                        });
                    });
                    profileStory = {
                        _id: String(validStoryDocs[0]._id),
                        items: mappedItems,
                    };
                    profileHasUnviewedStory = mappedItems.some((it) => !it.seen);
                }
            }
            if (viewerConnection && viewerConnection.status === 'blocked' && !isOwnProfile) {
                posts = [];
                postsHasMore = false;
                albums = [];
                videos = [];
                events = [];
                connections = [];
                profilePhotos = [];
            }

            const seenUrls = new Set();
            (albumDocs || []).forEach((al) => {
                (al.media || []).forEach((m) => {
                    if (m.url && !seenUrls.has(m.url)) {
                        seenUrls.add(m.url);
                        profilePhotos.push({ url: m.url, thumbUrl: m.thumbUrl || m.url, caption: al.title });
                    }
                });
            });
            (photoPosts || []).forEach((p) => {
                (p.media || []).forEach((m) => {
                    if (m.url && !seenUrls.has(m.url) && !(m.mimeType || '').startsWith('video/')) {
                        seenUrls.add(m.url);
                        profilePhotos.push({ url: m.url, thumbUrl: m.thumbUrl || m.url, caption: 'Post photo' });
                    }
                });
            });
        }

        return res.render(viewName, {
            ...chrome,
            profileUser,
            isOwnProfile,
            viewerIsFollowing,
            viewerConnection,
            profileStory,
            profileHasUnviewedStory,
            posts,
            postsHasMore,
            albums,
            profilePhotos,
            videos,
            events,
            connections,
            followers,
            pendingRequests,
            interestPages,
        });
    } catch (err) {
        return next(err);
    }
}

route.get('/my-profile', requireAuth, (req, res, next) => renderProfileView('my-profile', req, res, next));
route.get('/my-profile-about', requireAuth, (req, res, next) => renderProfileView('my-profile-about', req, res, next));
route.get('/my-profile-connections', requireAuth, (req, res, next) => renderProfileView('my-profile-connections', req, res, next));
route.get('/my-profile-media', requireAuth, (req, res, next) => renderProfileView('my-profile-media', req, res, next));
route.get('/my-profile-videos', requireAuth, (req, res, next) => renderProfileView('my-profile-videos', req, res, next));
route.get('/my-profile-events', requireAuth, (req, res, next) => renderProfileView('my-profile-events', req, res, next));
route.get('/my-profile-activity', requireAuth, (req, res, next) => renderProfileView('my-profile-activity', req, res, next));

route.get('/u/:username', (req, res, next) => renderProfileView('my-profile', req, res, next));
route.get('/u/:username/about', (req, res, next) => renderProfileView('my-profile-about', req, res, next));
route.get('/u/:username/connections', (req, res, next) => renderProfileView('my-profile-connections', req, res, next));
route.get('/u/:username/media', (req, res, next) => renderProfileView('my-profile-media', req, res, next));
route.get('/u/:username/videos', (req, res, next) => renderProfileView('my-profile-videos', req, res, next));
route.get('/u/:username/events', (req, res, next) => renderProfileView('my-profile-events', req, res, next));

/* ============================================================
   GROUPS, PAGES, EVENTS, ALBUMS, CELEBRATION
============================================================ */
route.get('/groups', async (req, res, next) => {
    try {
        const activeTab = String(req.query.tab || (req.user ? 'friends' : 'popular'));
        const sortCode = String(req.query.sort || 'SG');
        const viewerId = req.user?._id || null;
        const viewerLocation = req.user?.location || 'Lagos, Nigeria';

        const [chrome, groupsData] = await Promise.all([
            loadChromeContext(req, { includeSidebar: false, includeContacts: true }),
            isDbConnected()
                ? Promise.all([
                    queryGroups({ viewerId, viewerLocation, tab: 'friends', sort: sortCode, limit: 12 }),
                    queryGroups({ viewerId, viewerLocation, tab: 'suggested', sort: sortCode, limit: 12 }),
                    queryGroups({ viewerId, viewerLocation, tab: 'popular', sort: sortCode, limit: 12 }),
                    queryGroups({ viewerId, viewerLocation, tab: 'more', sort: sortCode, limit: 12 }),
                    viewerId ? queryGroups({ viewerId, viewerLocation, tab: 'my', sort: sortCode, limit: 12 }) : Promise.resolve([]),
                    selectPlacementAds({ placement: 'discovery', viewerId, viewerGeo: req.viewerGeo || null, limit: 2 }),
                ])
                : Promise.resolve([[], [], [], [], [], []]),
        ]);
        const [friendsGroups, suggestedGroups, popularGroups, moreGroups, myGroups, discoveryAds] = groupsData;
        return res.render('groups', {
            ...chrome,
            activeTab,
            sortCode,
            friendsGroups,
            suggestedGroups,
            popularGroups,
            moreGroups,
            myGroups,
            discoveryAds,
        });
    } catch (err) {
        return next(err);
    }
});

async function renderGroupDetails(req, res, next) {
    try {
        let members = [];
        let pendingMembers = [];
        let groupPosts = [];
        let groupPhotos = [];
        let groupVideos = [];
        let groupEvents = [];
        let membership = null;

        const [chrome, group] = await Promise.all([
            loadChromeContext(req, { includeSidebar: false, includeContacts: true }),
            isDbConnected()
                ? Group.findOne(req.params.slug ? { slug: req.params.slug } : { isSuspended: false }).sort({ createdAt: -1 }).lean()
                : Promise.resolve(null),
        ]);

        if (isDbConnected()) {
            if (group) {
                const viewerId = req.user?._id || null;
                const [memList, pendList, postsRes, photoPosts, videoPosts, evDocs, viewerMem] = await Promise.all([
                    GroupMember.find({ groupId: group._id, status: 'active' })
                        .populate('userId', 'firstName lastName username avatarUrl headline isVerifiedBadge planTier isFounder').limit(40).lean(),
                    GroupMember.find({ groupId: group._id, status: 'pending' })
                        .populate('userId', 'firstName lastName username avatarUrl headline isVerifiedBadge planTier').limit(20).lean(),
                    getRankedFeed({ viewerId, limit: 12, filter: { groupId: group._id }, viewerLang: req.viewerLang || 'en' }),
                    Post.find({ groupId: group._id, type: 'photo', isHiddenByMod: false }).sort({ createdAt: -1 }).limit(18).select('media createdAt').lean(),
                    Post.find({ groupId: group._id, type: 'video', isHiddenByMod: false }).sort({ createdAt: -1 }).limit(12).populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier').lean(),
                    Event.find({ groupId: group._id, isCancelled: false }).sort({ startAt: 1 }).limit(10).lean(),
                    viewerId ? GroupMember.findOne({ groupId: group._id, userId: viewerId }).lean() : Promise.resolve(null),
                ]);
                members = memList;
                pendingMembers = pendList;
                groupPosts = postsRes.posts;
                groupPhotos = photoPosts.flatMap((p) => (p.media || []).map((m) => ({ ...m, postId: p._id })));
                groupVideos = videoPosts;
                groupEvents = evDocs;
                membership = viewerMem;
            }
        }
        return res.render('group-details', {
            ...chrome,
            group,
            members,
            pendingMembers,
            posts: groupPosts,
            groupPhotos,
            groupVideos,
            events: groupEvents,
            membership,
        });
    } catch (err) {
        return next(err);
    }
}
route.get('/group-details', renderGroupDetails);
route.get('/groups/:slug', renderGroupDetails);

route.get('/pages', async (req, res, next) => {
    try {
        const category = String(req.query.category || '');
        const viewerId = req.user?._id || null;
        const [chrome, [discoverPages, followingPages, myPages, rawCats]] = await Promise.all([
            loadChromeContext(req, { includeSidebar: false, includeContacts: true }),
            isDbConnected()
                ? Promise.all([
                    queryPages({ viewerId, tab: 'discover', category, limit: 24 }),
                    viewerId ? queryPages({ viewerId, tab: 'following', category, limit: 24 }) : Promise.resolve([]),
                    viewerId ? queryPages({ viewerId, tab: 'my', category, limit: 24 }) : Promise.resolve([]),
                    Page.distinct('category', { isSuspended: false }),
                ])
                : Promise.resolve([[], [], [], []]),
        ]);
        const categories = (rawCats || []).filter(Boolean).sort();
        return res.render('pages', {
            ...chrome,
            discoverPages,
            followingPages,
            myPages,
            categories,
            filterCategory: category,
        });
    } catch (err) {
        return next(err);
    }
});

route.get('/create-page', requireAuth, async (req, res, next) => {
    try {
        const chrome = await loadChromeContext(req, { includeSidebar: false, includeContacts: true });
        return res.render('create-page', { ...chrome });
    } catch (err) {
        return next(err);
    }
});

route.get('/pages/:slug', async (req, res, next) => {
    try {
        const [chrome, rawPage] = await Promise.all([
            loadChromeContext(req, { includeSidebar: false, includeContacts: true }),
            isDbConnected()
                ? Page.findOne({ slug: req.params.slug, isSuspended: false })
                    .populate('ownerId', 'firstName lastName username avatarUrl headline isVerifiedBadge planTier isFounder')
                    .lean()
                : Promise.resolve(null),
        ]);
        if (!rawPage) return res.status(404).render('error-404', {});

        const viewerId = req.user?._id || null;
        const [[enrichedPage], feed, followersDocs, statsAgg] = await Promise.all([
            enrichPages([rawPage], viewerId),
            getRankedFeed({ viewerId, limit: 15, filter: { pageId: rawPage._id }, viewerLang: req.viewerLang || 'en' }),
            Follow.find({ targetType: 'page', targetId: rawPage._id })
                .populate('followerId', 'firstName lastName username avatarUrl headline isVerifiedBadge planTier isFounder')
                .sort({ createdAt: -1 })
                .limit(24)
                .lean(),
            Post.aggregate([
                { $match: { pageId: rawPage._id, isHiddenByMod: false } },
                {
                    $group: {
                        _id: null,
                        postsCount: { $sum: 1 },
                        totalLikes: { $sum: '$likesCount' },
                        totalComments: { $sum: '$commentsCount' },
                        totalShares: { $sum: '$sharesCount' },
                    },
                },
            ]),
        ]);

        const agg = statsAgg[0] || { postsCount: 0, totalLikes: 0, totalComments: 0, totalShares: 0 };
        return res.render('page-details', {
            ...chrome,
            pageDoc: enrichedPage || rawPage,
            posts: feed.posts,
            followers: followersDocs.map((f) => f.followerId).filter(Boolean),
            insights: {
                followersCount: rawPage.followersCount || 0,
                postsCount: agg.postsCount,
                totalLikes: agg.totalLikes,
                totalComments: agg.totalComments,
                totalShares: agg.totalShares,
            },
        });
    } catch (err) {
        return next(err);
    }
});

async function renderEventsList(viewName, req, res, next) {
    try {
        const activeTab = String(req.query.tab || 'top');
        const filterCategory = String(req.query.category || '');
        const filterFrom = String(req.query.from || '');
        const filterTo = String(req.query.to || '');

        const [chrome, evResult, discoveryAds] = await Promise.all([
            loadChromeContext(req, { includeSidebar: false, includeContacts: true }),
            isDbConnected()
                ? queryEvents({
                    viewerId: req.user?._id || null,
                    tab: activeTab,
                    category: filterCategory,
                    from: filterFrom,
                    to: filterTo,
                    limit: 24,
                    viewerGeo: req.viewerGeo || null,
                    timeZone: req.viewerTimeZone || null,
                    lang: req.viewerLang || 'en',
                })
                : Promise.resolve({ events: [], categories: [] }),
            isDbConnected()
                ? selectPlacementAds({ placement: 'discovery', viewerId: req.user?._id || null, viewerGeo: req.viewerGeo || null, limit: 2 })
                : Promise.resolve([]),
        ]);
        const events = evResult.events || [];
        const categories = evResult.categories || [];
        const bannerEvent = events.find((e) => e.isFeatured) || events[0] || null;
        return res.render(viewName, {
            ...chrome,
            events,
            categories,
            activeTab,
            filterCategory,
            filterFrom,
            filterTo,
            bannerEvent,
            discoveryAds,
        });
    } catch (err) {
        return next(err);
    }
}
route.get('/events', (req, res, next) => renderEventsList('events', req, res, next));
route.get('/events-2', (req, res, next) => renderEventsList('events-2', req, res, next));

async function renderEventDetails(viewName, req, res, next) {
    try {
        let event = null;
        let relatedEvents = [];
        let viewerRsvp = null;
        let attendees = [];
        const targetId = req.params.id || req.query.id || null;
        const [chrome, rawEvent] = await Promise.all([
            loadChromeContext(req, { includeSidebar: false, includeContacts: true }),
            isDbConnected()
                ? Event.findOne(targetId ? { _id: targetId } : { isCancelled: false })
                    .sort({ startAt: 1 })
                    .populate('creatorId', 'firstName lastName username avatarUrl headline designation isVerifiedBadge planTier')
                    .populate('coHostIds', 'firstName lastName username avatarUrl headline designation isVerifiedBadge planTier')
                    .lean()
                : Promise.resolve(null),
        ]);
        if (isDbConnected()) {
            if (rawEvent) {
                const [enrichedArr, rawRelated, rsvpDoc, rsvpDocs] = await Promise.all([
                    enrichEvents([rawEvent], req.user?._id || null, req.viewerGeo || null, { timeZone: req.viewerTimeZone || null, lang: req.viewerLang || 'en' }),
                    getRelatedEvents(rawEvent._id, 4),
                    req.user ? EventRsvp.findOne({ eventId: rawEvent._id, userId: req.user._id }).lean() : Promise.resolve(null),
                    EventRsvp.find({ eventId: rawEvent._id, status: { $in: ['going', 'interested'] } })
                        .populate('userId', 'firstName lastName username avatarUrl headline isVerifiedBadge planTier')
                        .sort({ createdAt: -1 })
                        .limit(12)
                        .lean(),
                ]);
                event = enrichedArr[0] || rawEvent;
                relatedEvents = await enrichEvents(rawRelated, req.user?._id || null, req.viewerGeo || null, { timeZone: req.viewerTimeZone || null, lang: req.viewerLang || 'en' });
                viewerRsvp = rsvpDoc;
                attendees = rsvpDocs
                    .filter((r) => r.userId)
                    .map((r) => ({
                        _id: r.userId._id,
                        fullName: [r.userId.firstName, r.userId.lastName].filter(Boolean).join(' '),
                        username: r.userId.username,
                        avatarUrl: r.userId.avatarUrl || '/images/avatar/01.jpg',
                        headline: r.userId.headline || '',
                        isVerifiedBadge: Boolean(r.userId.isVerifiedBadge || r.userId.planTier === 'pro'),
                        status: r.status,
                    }));
            }
        }
        return res.render(viewName, { ...chrome, event, relatedEvents, viewerRsvp, attendees });
    } catch (err) {
        return next(err);
    }
}
route.get('/event-details', (req, res, next) => renderEventDetails('event-details', req, res, next));
route.get('/event-details-2', (req, res, next) => renderEventDetails('event-details-2', req, res, next));
route.get('/events/:id', (req, res, next) => renderEventDetails('event-details', req, res, next));

route.get('/albums', async (req, res, next) => {
    try {
        const [chrome, albums] = await Promise.all([
            loadChromeContext(req, { includeSidebar: false, includeContacts: true }),
            isDbConnected()
                ? Album.find({ isHiddenByMod: false }).sort({ createdAt: -1 }).limit(24)
                    .populate('ownerId', 'firstName lastName username avatarUrl headline').lean()
                : Promise.resolve([]),
        ]);
        return res.render('albums', { ...chrome, albums });
    } catch (err) {
        return next(err);
    }
});

route.get('/celebration', requireAuth, async (req, res, next) => {
    try {
        const [chrome, celebrationData] = await Promise.all([
            loadChromeContext(req, { includeSidebar: true, includeContacts: true }),
            isDbConnected()
                ? getCelebrationsData(req.user, { timeZone: req.viewerTimeZone || null, lang: req.viewerLang || 'en' })
                : Promise.resolve({
                    todayItems: [],
                    upcomingItems: [],
                    prefs: { birthdaysEnabled: true, eventsEnabled: true, celebrationsMuted: false },
                }),
        ]);
        return res.render('celebration', {
            ...chrome,
            ...celebrationData,
        });
    } catch (err) {
        return next(err);
    }
});

/* ============================================================
   MESSAGING, NOTIFICATIONS & SETTINGS
============================================================ */
async function renderMessaging(viewName, req, res, next) {
    try {
        const chrome = await loadChromeContext(req, { includeSidebar: false, includeContacts: true });
        return res.render(viewName, {
            ...chrome,
            conversations: chrome.navConversations,
            contacts: chrome.navContacts,
        });
    } catch (err) {
        return next(err);
    }
}
route.get('/messaging', requireAuth, (req, res, next) => renderMessaging('messaging', req, res, next));
route.get('/messaging-os', requireAuth, (req, res, next) => renderMessaging('messaging-os', req, res, next));

route.get('/notifications', requireAuth, async (req, res, next) => {
    try {
        const [chrome, notifications] = await Promise.all([
            loadChromeContext(req, { includeSidebar: false, includeContacts: true }),
            isDbConnected()
                ? Notification.find({ recipientId: req.user._id }).sort({ createdAt: -1 }).limit(40)
                    .populate('latestActorId', 'firstName lastName username avatarUrl').lean()
                : Promise.resolve([]),
        ]);
        return res.render('notifications', { ...chrome, notifications });
    } catch (err) {
        return next(err);
    }
});

route.get('/ads', requireAuth, async (req, res, next) => {
    try {
        const [chrome, campaigns, userPosts] = await Promise.all([
            loadChromeContext(req, { includeSidebar: false, includeContacts: true }),
            isDbConnected()
                ? AdCampaign.find({ advertiserId: req.user._id }).sort({ createdAt: -1 }).lean()
                : Promise.resolve([]),
            isDbConnected()
                ? Post.find({ authorId: req.user._id, type: { $ne: 'sponsored' }, isHiddenByMod: false })
                    .sort({ createdAt: -1 })
                    .limit(30)
                    .select('_id type title content media createdAt likesCount commentsCount')
                    .lean()
                : Promise.resolve([]),
        ]);
        const boostPostId = String(req.query.boostPostId || '').trim();
        const boostPost = boostPostId
            ? (userPosts || []).find((p) => String(p._id) === boostPostId) || null
            : null;
        const paystackCfg = getPaystackSettings(req.platformConfig);
        const displayCurrency = ['NGN', 'USD'].includes(req.viewerCurrency)
            ? req.viewerCurrency
            : (paystackCfg.currency || 'NGN');
        const displayRates = getPricingForCurrency(paystackCfg, displayCurrency);
        const rate = displayRates.ngnPerUsdRate;
        const roundMoney = (val) => displayCurrency === 'USD'
            ? Math.round((Number(val) || 0) * 100) / 100
            : Math.round(Number(val) || 0);
        const totalImpressions = campaigns.reduce((s, a) => s + (a.impressions || 0), 0);
        const totalViews = campaigns.reduce((s, a) => s + (a.views || 0), 0);
        const totalClicks = campaigns.reduce((s, a) => s + (a.clicks || 0), 0);
        const totalEngagements = campaigns.reduce((s, a) => s + (a.engagements || 0), 0);
        const totalSpent = campaigns.reduce(
            (s, a) => s + convertAdAmount(a.spentAmount || 0, a.currency || paystackCfg.currency || 'NGN', displayCurrency, rate, 0),
            0
        );
        const totalBudget = campaigns.reduce(
            (s, a) => s + convertAdAmount(a.budgetAmount || 0, a.currency || paystackCfg.currency || 'NGN', displayCurrency, rate, 0),
            0
        );
        const adStats = {
            total: campaigns.length,
            active: campaigns.filter((a) => a.status === 'approved').length,
            impressions: totalImpressions,
            views: totalViews,
            clicks: totalClicks,
            engagements: totalEngagements,
            spent: roundMoney(totalSpent),
            remaining: Math.max(0, roundMoney(totalBudget - totalSpent)),
            ctr: totalImpressions > 0 ? ((totalClicks / totalImpressions) * 100).toFixed(2) : '0.00',
        };
        let paymentNotice = null;
        if (req.query.payment === 'success') {
            paymentNotice = {
                variant: 'success',
                message: 'Paystack payment verified! Your sponsored campaign has been submitted for approval.',
            };
        } else if (req.query.payment === 'failed') {
            paymentNotice = {
                variant: 'danger',
                message: req.query.reason || 'Payment verification failed or was cancelled.',
            };
        }
        return res.render('ads', {
            ...chrome,
            campaigns,
            userPosts,
            boostPost,
            adStats,
            paystackCfg,
            displayRates,
            displayCurrency,
            isOutsideNigeria: Boolean(req.isOutsideNigeria),
            paymentNotice,
        });
    } catch (err) {
        return next(err);
    }
});

route.get('/payments/paystack/callback', async (req, res) => {
    const campaignId = String(req.query.campaign_id || '');
    const amount = Number(req.query.amount || 0);
    const reference = String(req.query.reference || req.query.trxref || '');
    const sig = req.query.sig;

    if (!campaignId || !reference || amount <= 0) {
        return res.redirect(`/ads?payment=failed&reason=${encodeURIComponent('Invalid Paystack callback parameters.')}`);
    }

    const validSig = verifyPaystackCallback({
        purpose: 'ad_campaign',
        campaignId,
        amount,
        sig,
    });
    if (!validSig) {
        return res.redirect(`/ads?payment=failed&reason=${encodeURIComponent('Callback signature verification failed.')}`);
    }

    const paystackCfg = getPaystackSettings(req.platformConfig);
    const verification = await verifyPaystackTransaction({
        secretKey: paystackCfg.secretKey,
        reference,
        expectedAmountMajor: amount,
    });

    if (!verification.verified) {
        await AdCampaign.updateOne({ _id: campaignId, paymentStatus: { $ne: 'paid' } }, { $set: { paymentStatus: 'failed' } });
        return res.redirect(`/ads?payment=failed&reason=${encodeURIComponent(verification.reason || 'Paystack payment not verified.')}`);
    }

    await finalizeCampaignPayment(campaignId, {
        reference: verification.reference,
        autoApprove: paystackCfg.adAutoApprovePaid,
    });
    return res.redirect('/ads?payment=success');
});

route.get('/settings', requireAuth, async (req, res, next) => {
    try {
        const [chrome, settingsData] = await Promise.all([
            loadChromeContext(req, { includeSidebar: false, includeContacts: false }),
            isDbConnected()
                ? Promise.all([
                    SessionActivity.find({ userId: req.user._id, revokedAt: null }).sort({ lastActiveAt: -1 }).lean(),
                    Connection.find({ status: 'blocked', blockedBy: req.user._id })
                        .populate('requesterId recipientId', 'firstName lastName username avatarUrl headline')
                        .sort({ updatedAt: -1 })
                        .lean(),
                    SavedPost.find({ userId: req.user._id })
                        .sort({ createdAt: -1 })
                        .limit(30)
                        .populate({
                            path: 'postId',
                            select: 'title content type authorId createdAt',
                            populate: { path: 'authorId', select: 'firstName lastName username avatarUrl' },
                        })
                        .lean(),
                    HiddenPost.find({ userId: req.user._id })
                        .sort({ createdAt: -1 })
                        .limit(30)
                        .populate({
                            path: 'postId',
                            select: 'title content type authorId createdAt',
                            populate: { path: 'authorId', select: 'firstName lastName username avatarUrl' },
                        })
                        .lean(),
                ])
                : Promise.resolve([[], [], [], []]),
        ]);
        const [sessions, blockedConns, savedDocs, hiddenDocs] = settingsData;
        const blockedUsers = (blockedConns || [])
            .map((c) => (String(c.requesterId?._id) === String(req.user._id) ? c.recipientId : c.requesterId))
            .filter(Boolean);
        const savedPosts = (savedDocs || []).filter((s) => s.postId);
        const hiddenPosts = (hiddenDocs || []).filter((h) => h.postId);
        return res.render('settings', {
            ...chrome,
            sessions: sessions.map((s) => ({ ...s, isCurrent: s.sessionId === req.sessionID })),
            blockedUsers,
            savedPosts,
            hiddenPosts,
        });
    } catch (err) {
        return next(err);
    }
});

/* ============================================================
   EDITORIAL, SUPPORT, LEGAL, MAINTENANCE & 404
============================================================ */
route.get('/blog', async (req, res, next) => {
    try {
        const tagFilter = req.query.tag ? { tags: String(req.query.tag).toLowerCase() } : {};
        const [chrome, blogs] = await Promise.all([
            loadChromeContext(req, { includeSidebar: true, includeContacts: true }),
            isDbConnected()
                ? BlogPost.find({ isPublished: true, ...tagFilter }).sort({ publishedAt: -1 }).limit(20)
                    .populate('authorId', 'firstName lastName username avatarUrl').lean()
                : Promise.resolve([]),
        ]);
        return res.render('blog', { ...chrome, blogs });
    } catch (err) {
        return next(err);
    }
});

async function renderBlogDetails(req, res, next) {
    try {
        let comments = [];
        const [chrome, blog] = await Promise.all([
            loadChromeContext(req, { includeSidebar: true, includeContacts: true }),
            isDbConnected()
                ? BlogPost.findOne(req.params.slug ? { slug: req.params.slug, isPublished: true } : { isPublished: true })
                    .sort({ publishedAt: -1 }).populate('authorId', 'firstName lastName username avatarUrl').lean()
                : Promise.resolve(null),
        ]);
        if (isDbConnected() && blog) {
            comments = await Comment.find({ targetType: 'blog', targetId: blog._id, isHiddenByMod: false })
                .sort({ createdAt: -1 }).limit(30).populate('authorId', 'firstName lastName username avatarUrl').lean();
        }
        return res.render('blog-details', { ...chrome, blog, comments });
    } catch (err) {
        return next(err);
    }
}
route.get('/blog-details', renderBlogDetails);
route.get('/blog/:slug', renderBlogDetails);

route.get('/help', async (req, res, next) => {
    try {
        const [chrome, articles] = await Promise.all([
            loadChromeContext(req, { includeSidebar: false, includeContacts: true }),
            isDbConnected() ? HelpArticle.find({ isPublished: true }).lean() : Promise.resolve([]),
        ]);
        return res.render('help', { ...chrome, articles });
    } catch (err) {
        return next(err);
    }
});

async function renderHelpDetails(req, res, next) {
    try {
        const filter = req.params.slug ? { slug: req.params.slug, isPublished: true } : { isPublished: true };
        const [chrome, article] = await Promise.all([
            loadChromeContext(req, { includeSidebar: false, includeContacts: true }),
            isDbConnected() ? HelpArticle.findOne(filter).lean() : Promise.resolve(null),
        ]);
        return res.render('help-details', { ...chrome, article });
    } catch (err) {
        return next(err);
    }
}
route.get('/help-details', renderHelpDetails);
route.get('/help/:slug', renderHelpDetails);

route.get('/privacy-and-terms', async (req, res, next) => {
    try {
        const chrome = await loadChromeContext(req, { includeSidebar: false, includeContacts: true });
        return res.render('privacy-and-terms', { ...chrome });
    } catch (err) {
        return next(err);
    }
});

route.get('/offline', (req, res) => {
    res.render('offline', {
        isMaintenance: false,
        offlineTitle: "You're offline",
        offlineSubtitle: 'Please check your internet connection and tap Try again once you reconnect.',
    });
});

route.get('/error-404', async (req, res, next) => {
    try {
        const chrome = await loadChromeContext(req);
        return res.status(404).render('error-404', { ...chrome });
    } catch (err) {
        return next(err);
    }
});

module.exports = route;
