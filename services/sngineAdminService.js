'use strict';

const {
    User,
    Role,
    SessionActivity,
    Post,
    Comment,
    Story,
    Page,
    Group,
    Event,
    Conversation,
    Message,
    Notification,
    BlogPost,
    Report,
    AdCampaign,
    PlatformConfig,
    AuditLog,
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
    Gift,
    SupportTicket,
    DeveloperApp,
    AffiliateLog,
    SpamControl,
    CustomField,
    StaticPage,
    MediaCatalog,
    LiveStream,
    Review,
    SystemCatalog,
    UserSocialMeta,
} = require('../models');
const { formatCountry, resolveUserBadges, isOid } = require('./sngineCoreService');

function getLast12Months() {
    const labels = [];
    const bounds = [];
    const now = new Date();
    for (let i = 11; i >= 0; i -= 1) {
        const start = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const end = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
        labels.push(start.toLocaleString('en-US', { month: 'short' }));
        bounds.push({ start, end });
    }
    return { labels, bounds };
}

function pctDelta(curr, prev) {
    if (!prev && !curr) return null;
    if (!prev) return 100;
    return Math.round(((curr - prev) / prev) * 100);
}

function formatUserRow(u, extra = {}) {
    if (!u) return {};
    const fullName = [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username || 'Member';
    const bday = u.birthday ? new Date(u.birthday) : null;
    const validBday = bday && !Number.isNaN(bday.getTime());
    const wp = Array.isArray(u.workplaces) && u.workplaces[0] ? u.workplaces[0] : {};
    const ed = Array.isArray(u.educations) && u.educations[0] ? u.educations[0] : {};
    const b = resolveUserBadges(u);
    return {
        user_id: String(u._id),
        user_name: u.username,
        user_firstname: u.firstName || '',
        user_lastname: u.lastName || '',
        user_fullname: fullName,
        user_email: u.email || '',
        user_phone: (u.phones && u.phones[0]) || '',
        user_picture: u.avatarUrl || '/images/avatar/placeholder.jpg',
        user_cover: u.coverUrl || '',
        user_verified: b.isVerified,
        user_subscribed: b.isPro,
        user_trusted: b.isTrusted,
        user_spam_status: b.spamStatus,
        user_activated: u.status !== 'deactivated',
        user_email_verified: b.isEmailVerified,
        user_approved: u.status === 'active',
        user_banned: u.status === 'banned',
        user_banned_message: u.statusReason || '',
        user_group: b.isAdmin ? 1 : (b.isModerator ? 2 : 3),
        user_group_custom: u.customUserGroupId ? String(u.customUserGroupId) : '0',
        user_group_title: u.role || 'user',
        user_registered: u.createdAt ? new Date(u.createdAt).toISOString().slice(0, 19).replace('T', ' ') : '',
        user_last_seen: u.lastActiveAt ? new Date(u.lastActiveAt).toISOString().slice(0, 19).replace('T', ' ') : '',
        user_wallet_balance: Number(u.walletBalance || 0),
        user_points: Number(u.pointsBalance || 0),
        user_affiliate_balance: Number(u.affiliateBalance || 0),
        user_funding_balance: Number(u.fundingBalance || 0),
        user_market_balance: Number(u.marketBalance || 0),
        user_monetization_balance: Number(u.monetizationBalance || 0),
        user_biography: u.bio || '',
        user_relationship: u.relationshipStatus || 'none',
        user_website: u.website || '',
        user_work_title: u.designation || wp.title || u.headline || '',
        user_work_place: wp.company || '',
        user_work_url: wp.url || '',
        user_current_city: u.location || '',
        user_hometown: u.hometown || '',
        user_edu_school: ed.school || '',
        user_edu_major: ed.degree || '',
        user_edu_class: ed.endYear || '',
        user_country: extra.countryId || b.country.name,
        user_country_name: b.country.name,
        user_country_flag: b.country.flag,
        user_gender: extra.genderId || u.gender || '',
        user_birthdate: validBday ? bday.toISOString().slice(0, 10) : '',
        user_birthdate_parsed: validBday
            ? { year: bday.getUTCFullYear(), month: bday.getUTCMonth() + 1, day: bday.getUTCDate() }
            : { year: '', month: '', day: '' },
        user_chat_enabled: u.privacy?.chatEnabled !== false,
        user_newsletter_enabled: u.privacy?.newsletterEnabled !== false,
        user_package: u.packageId ? String(u.packageId) : '',
        posts_count: extra.postsCount !== undefined ? extra.postsCount : Number(u.postsCount || 0),
        followers: extra.followersCount !== undefined ? extra.followersCount : Number(u.followersCount || 0),
        followings: extra.followingCount !== undefined ? extra.followingCount : Number(u.followingCount || 0),
        friends: extra.friendsCount !== undefined ? extra.friendsCount : Number(u.connectionsCount || 0),
        user_is_founder: b.isFounder,
        _raw: u,
    };
}

function formatCategoryRow(c, idx = 0) {
    return {
        category_id: String(c._id),
        category_name: c.name,
        category_description: c.description || '',
        category_parent_id: c.parentId ? String(c.parentId) : '0',
        category_order: c.order || idx + 1,
        category_image: c.image || '',
        iteration: 0,
        sub_categories: [],
    };
}

async function getAdminAttentionCounters() {
    const [
        reportsOpen,
        spamPending,
        verificationsPending,
        photoReqPending,
        bankPending,
        payoutAff,
        payoutPts,
        payoutMkt,
        payoutWal,
        payoutFnd,
        payoutMon,
        pendingPosts,
        bannedUsers,
        deactivatedUsers,
    ] = await Promise.all([
        Report.countDocuments({ status: { $in: ['open', 'pending'] } }).catch(() => 0),
        SpamControl.countDocuments({ recordType: { $in: ['mark', 'appeal'] }, status: 'pending' }).catch(() => 0),
        UserSocialMeta.countDocuments({ metaType: 'verification_request', status: 'pending' }).catch(() => 0),
        UserSocialMeta.countDocuments({ metaType: 'profile_photo_request', status: 'pending' }).catch(() => 0),
        WalletTransaction.countDocuments({ nodeType: 'bank_transfer', status: 'pending' }).catch(() => 0),
        PayoutRequest.countDocuments({ source: 'affiliates', status: 'pending' }).catch(() => 0),
        PayoutRequest.countDocuments({ source: 'points', status: 'pending' }).catch(() => 0),
        PayoutRequest.countDocuments({ source: 'market', status: 'pending' }).catch(() => 0),
        PayoutRequest.countDocuments({ source: 'wallet', status: 'pending' }).catch(() => 0),
        PayoutRequest.countDocuments({ source: 'funding', status: 'pending' }).catch(() => 0),
        PayoutRequest.countDocuments({ source: 'monetization', status: 'pending' }).catch(() => 0),
        Post.countDocuments({ isPending: true }).catch(() => 0),
        User.countDocuments({ status: 'banned' }).catch(() => 0),
        User.countDocuments({ status: 'deactivated' }).catch(() => 0),
    ]);

    return {
        reports_insights: reportsOpen,
        spam_insights: { review: spamPending },
        verification_requests_insights: verificationsPending,
        profile_photos_insights: photoReqPending,
        bank_transfers_insights: bankPending,
        affiliates_payments_insights: payoutAff,
        points_payments_insights: payoutPts,
        marketplace_payments_insights: payoutMkt,
        wallet_payments_insights: payoutWal,
        funding_payments_insights: payoutFnd,
        monetization_payments_insights: payoutMon,
        pending_posts_count: pendingPosts,
        banned_users_count: bannedUsers,
        not_activated_count: deactivatedUsers,
    };
}

async function getAdminDashboardContext(req, system) {
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const startOfLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const fiveMinAgo = new Date(Date.now() - 15 * 60 * 1000);
    const { labels: monthLabels, bounds: monthBounds } = getLast12Months();

    const [
        usersTotal, usersMonth, usersLastMonth, usersOnline,
        postsTotal, postsMonth, postsLastMonth, commentsTotal,
        pagesTotal, groupsTotal, eventsTotal, messagesTotal,
        storiesTotal, blogsTotal, jobsTotal, coursesTotal,
        marketTotal, fundingTotal, offersTotal, forumsTotal,
        moviesTotal, gamesTotal, datingTotal, meritsTotal,
        liveTotal, ticketsTotal, appsTotal,
        activeAds, allAds, packages, txns,
        sessionsCount, usersSample, attention,
    ] = await Promise.all([
        User.countDocuments(),
        User.countDocuments({ createdAt: { $gte: startOfMonth } }),
        User.countDocuments({ createdAt: { $gte: startOfLastMonth, $lt: startOfMonth } }),
        User.countDocuments({ lastActiveAt: { $gte: fiveMinAgo } }),
        Post.countDocuments(),
        Post.countDocuments({ createdAt: { $gte: startOfMonth } }),
        Post.countDocuments({ createdAt: { $gte: startOfLastMonth, $lt: startOfMonth } }),
        Comment.countDocuments(),
        Page.countDocuments(),
        Group.countDocuments(),
        Event.countDocuments(),
        Message.countDocuments(),
        Story.countDocuments(),
        BlogPost.countDocuments(),
        JobListing.countDocuments(),
        CourseListing.countDocuments(),
        MarketProduct.countDocuments(),
        FundingCampaign.countDocuments(),
        OfferListing.countDocuments(),
        Forum.countDocuments(),
        Movie.countDocuments(),
        Game.countDocuments(),
        DatingProfile.countDocuments(),
        Merit.countDocuments(),
        LiveStream.countDocuments(),
        SupportTicket.countDocuments(),
        DeveloperApp.countDocuments(),
        AdCampaign.countDocuments({ status: 'approved' }),
        AdCampaign.find().select('budgetAmount impressions clicks views status').lean(),
        ProPackage.find().sort({ order: 1 }).lean(),
        WalletTransaction.find({ status: { $in: ['completed', 'approved'] } }).select('amount nodeType createdAt').lean(),
        SessionActivity.countDocuments(),
        User.find().select('gender geo.country planTier packageId createdAt').lean(),
        getAdminAttentionCounters(),
    ]);

    // Monthly series for Growth & Revenue
    const usersByMonth = monthBounds.map(({ start, end }) =>
        usersSample.filter((u) => u.createdAt >= start && u.createdAt < end).length
    );
    const postsRecent = await Post.find({ createdAt: { $gte: monthBounds[0].start } }).select('createdAt').lean();
    const postsByMonth = monthBounds.map(({ start, end }) =>
        postsRecent.filter((p) => p.createdAt >= start && p.createdAt < end).length
    );
    const revenueByMonth = monthBounds.map(({ start, end }) =>
        txns.filter((t) => t.createdAt >= start && t.createdAt < end).reduce((s, t) => s + (Number(t.amount) || 0), 0)
    );

    const revTotal = txns.reduce((s, t) => s + (Number(t.amount) || 0), 0);
    const revMonth = revenueByMonth[11] || 0;
    const revLastMonth = revenueByMonth[10] || 0;

    // Ads stats
    const adsSpend = allAds.reduce((s, a) => s + (Number(a.budgetAmount) || 0), 0);
    const adsViews = allAds.reduce((s, a) => s + (Number(a.impressions || a.views || 0)), 0);
    const adsClicks = allAds.reduce((s, a) => s + (Number(a.clicks || 0)), 0);
    const adsCtr = adsViews > 0 ? Number(((adsClicks / adsViews) * 100).toFixed(2)) : 0;

    // Audience breakdown
    const genderMap = { Male: 0, Female: 0, Other: 0 };
    const countryMap = {};
    let proSubscribers = 0;
    for (const u of usersSample) {
        const g = (u.gender || '').toLowerCase();
        if (g === 'male') genderMap.Male += 1;
        else if (g === 'female') genderMap.Female += 1;
        else genderMap.Other += 1;
        const c = (u.geo && u.geo.country) || 'Nigeria';
        countryMap[c] = (countryMap[c] || 0) + 1;
        if (u.planTier === 'pro') proSubscribers += 1;
    }
    const genderRows = Object.entries(genderMap).map(([label, value], i) => ({
        label,
        value,
        percent: usersTotal > 0 ? Math.round((value / usersTotal) * 100) : 0,
        dot: ['bg-info', 'bg-primary', 'bg-base-content/30'][i] || 'bg-info',
    }));
    const countryRows = Object.entries(countryMap)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([label, value]) => ({
            key: label.toLowerCase(),
            label,
            value,
            percent: usersTotal > 0 ? Math.round((value / usersTotal) * 100) : 0,
        }));

    // Market orders count
    const marketDocs = await MarketProduct.find().select('orders').lean();
    const allOrders = marketDocs.flatMap((m) => m.orders || []);
    const ordersMonth = allOrders.filter((o) => o.createdAt && new Date(o.createdAt) >= startOfMonth).length;

    const packageRows = packages.map((p) => ({
        label: p.name,
        value: usersSample.filter((u) => u.packageId && String(u.packageId) === String(p._id)).length,
        percent: proSubscribers > 0 ? Math.round((usersSample.filter((u) => u.packageId && String(u.packageId) === String(p._id)).length / proSubscribers) * 100) : 0,
    }));

    const insights = {
        users: usersTotal,
        users_month: usersMonth,
        users_last_month: usersLastMonth,
        users_month_pct: pctDelta(usersMonth, usersLastMonth),
        online: Math.max(usersOnline, 1),
        pending: 0,
        pending_posts: attention.pending_posts_count,
        not_activated: attention.not_activated_count,
        banned: attention.banned_users_count,
        posts: postsTotal,
        posts_month: postsMonth,
        posts_last_month: postsLastMonth,
        posts_month_pct: pctDelta(postsMonth, postsLastMonth),
        comments: commentsTotal,
        pages: pagesTotal,
        groups: groupsTotal,
        events: eventsTotal,
        messages: messagesTotal,
        community_total: pagesTotal + groupsTotal + eventsTotal,
    };

    const dashboard = {
        updated: now.toISOString(),
        widgets: {
            revenue: {
                state: 'ok',
                data: {
                    total: revTotal,
                    month: revMonth,
                    last_month: revLastMonth,
                    pct: pctDelta(revMonth, revLastMonth),
                    rows: [
                        { label: 'Wallet & Paystack', value: revTotal, percent: revTotal > 0 ? 100 : 0, dot: 'bg-info' },
                        { label: 'Pro Packages', value: 0, percent: 0, dot: 'bg-primary' },
                        { label: 'Sponsored Ads', value: adsSpend, percent: 0, dot: 'bg-success' },
                    ],
                },
            },
            orders: {
                state: 'ok',
                data: {
                    total: allOrders.length,
                    month: ordersMonth,
                    rows: [
                        { label: 'Placed', value: allOrders.filter((o) => o.status === 'placed').length, percent: allOrders.length ? 100 : 0, tone: 'text-info', icon: 'icon-[tabler--shopping-bag]' },
                        { label: 'Shipped', value: allOrders.filter((o) => o.status === 'shipped').length, percent: 0, tone: 'text-warning', icon: 'icon-[tabler--truck]' },
                        { label: 'Delivered', value: allOrders.filter((o) => o.status === 'delivered').length, percent: 0, tone: 'text-success', icon: 'icon-[tabler--circle-check]' },
                    ],
                },
            },
            packages: {
                state: 'ok',
                data: {
                    subscribers: proSubscribers,
                    sales: proSubscribers,
                    earnings: revTotal,
                    rows: packageRows,
                },
            },
            ads: {
                state: 'ok',
                data: {
                    active: activeAds,
                    spend: adsSpend,
                    ctr: adsCtr,
                    views: adsViews,
                    clicks: adsClicks,
                },
            },
        },
        audience: {
            users: usersTotal,
            genders: { rows: genderRows },
            sessions_total: Math.max(sessionsCount, 1),
            sessions: {
                rows: [
                    { label: 'Web & PWA', value: Math.max(sessionsCount, 1), percent: 100, tone: 'text-info', icon: 'icon-[tabler--device-desktop]' },
                    { label: 'Mobile PWA', value: Math.floor(sessionsCount / 2), percent: 0, tone: 'text-primary', icon: 'icon-[tabler--device-mobile]' },
                ],
            },
            countries: { rows: countryRows },
        },
        modules: [
            { title: 'Stories', count: storiesTotal, icon: 'icon-[tabler--circle-dashed]', url: 'stories/list', state: 'ok' },
            { title: 'Blogs', count: blogsTotal, icon: 'icon-[tabler--article]', url: 'blogs', state: 'ok' },
            { title: 'Marketplace', count: marketTotal, icon: 'icon-[tabler--shopping-bag]', url: 'market/products', state: 'ok' },
            { title: 'Jobs', count: jobsTotal, icon: 'icon-[tabler--briefcase]', url: 'jobs', state: 'ok' },
            { title: 'Courses', count: coursesTotal, icon: 'icon-[tabler--school]', url: 'courses', state: 'ok' },
            { title: 'Funding', count: fundingTotal, icon: 'icon-[tabler--heart-handshake]', url: 'funding/requests', state: 'ok' },
            { title: 'Offers', count: offersTotal, icon: 'icon-[tabler--tag]', url: 'offers', state: 'ok' },
            { title: 'Forums', count: forumsTotal, icon: 'icon-[tabler--messages]', url: 'forums', state: 'ok' },
            { title: 'Merits', count: meritsTotal, icon: 'icon-[tabler--award]', url: 'merits', state: 'ok' },
            { title: 'Live', count: liveTotal, icon: 'icon-[tabler--live-photo]', url: 'posts/live_categories', state: 'ok' },
            { title: 'Movies', count: moviesTotal, icon: 'icon-[tabler--movie]', url: 'movies', state: system.movies_enabled ? 'ok' : 'off', gate: { url: 'movies', title: 'Movies' } },
            { title: 'Games', count: gamesTotal, icon: 'icon-[tabler--device-gamepad-2]', url: 'games', state: system.games_enabled ? 'ok' : 'off', gate: { url: 'games', title: 'Games' } },
            { title: 'Dating', count: datingTotal, icon: 'icon-[tabler--hearts]', url: 'dating/settings', state: system.dating_enabled ? 'ok' : 'off', gate: { url: 'dating/settings', title: 'Dating' } },
            { title: 'Support', count: ticketsTotal, icon: 'icon-[tabler--lifebuoy]', url: 'reports', state: 'ok' },
            { title: 'Developers', count: appsTotal, icon: 'icon-[tabler--code]', url: 'developers/apps', state: 'ok' },
        ],
    };

    const dashboardCharts = {
        currency: { symbol: system.system_currency_symbol || '₦', dir: system.system_currency_dir || 'left' },
        charts: [
            { id: 'admin-chart-spark-users', type: 'spark', categories: monthLabels.slice(-6), series: [{ name: 'Users', data: usersByMonth.slice(-6) }] },
            { id: 'admin-chart-spark-posts', type: 'spark', categories: monthLabels.slice(-6), series: [{ name: 'Posts', data: postsByMonth.slice(-6) }] },
            { id: 'admin-chart-spark-earnings', type: 'spark', money: true, categories: monthLabels.slice(-6), series: [{ name: 'Earnings', data: revenueByMonth.slice(-6) }] },
            { id: 'admin-chart-growth', type: 'area', height: 280, categories: monthLabels, series: [{ name: 'Users', data: usersByMonth }, { name: 'Posts', data: postsByMonth }] },
            { id: 'admin-chart-revenue', type: 'column', stacked: true, money: true, height: 260, categories: monthLabels, series: [{ name: 'Revenue', data: revenueByMonth }] },
            { id: 'admin-chart-orders', type: 'column', highlight: true, height: 180, categories: monthLabels.slice(-6), series: [{ name: 'Orders', data: [0, 0, 0, 0, 0, ordersMonth] }] },
            { id: 'admin-chart-gender', type: 'donut', height: 210, labels: genderRows.map((g) => g.label), series: genderRows.map((g) => g.value) },
            { id: 'admin-chart-platforms', type: 'donut', height: 210, labels: ['Web & PWA', 'Mobile'], series: [Math.max(sessionsCount, 1), Math.floor(sessionsCount / 2)] },
            { id: 'admin-chart-packages', type: 'donut', height: 210, labels: packageRows.length ? packageRows.map((p) => p.label) : ['Pro'], series: packageRows.length ? packageRows.map((p) => p.value) : [proSubscribers] },
            { id: 'admin-chart-campaigns', type: 'radial', height: 180, labels: ['Active'], series: [allAds.length > 0 ? Math.round((activeAds / allAds.length) * 100) : 0] },
        ],
    };

    return {
        ...attention,
        insights,
        dashboard,
        dashboard_json: JSON.stringify(dashboardCharts),
        cronjob_message: '',
        cronjob_status: 'running',
    };
}

async function getAdminViewData(req, view, subView, id, system) {
    const attention = await getAdminAttentionCounters();
    const [genderDocs, countryDocs, currencyDocs, langDocs] = await Promise.all([
        SystemCatalog.find({ catalogType: 'gender' }).sort({ order: 1 }).lean(),
        SystemCatalog.find({ catalogType: 'country' }).sort({ order: 1, name: 1 }).lean(),
        SystemCatalog.find({ catalogType: 'currency' }).sort({ order: 1 }).lean(),
        SystemCatalog.find({ catalogType: 'language' }).sort({ order: 1 }).lean(),
    ]);
    const base = {
        ...attention,
        view,
        sub_view: subView || '',
        rows: [],
        data: {},
        categories: [],
        pager: '',
        total_rows: 0,
        query: String(req.query.query || ''),
        genders: genderDocs.map((g, i) => ({
            gender_id: String(g._id),
            gender_name: g.name,
            gender_order: g.order || i + 1,
        })),
        countries: countryDocs.map((c, i) => formatCountry(c, i)),
        currencies: currencyDocs.map((c) => ({
            currency_id: String(c._id),
            name: c.name,
            code: c.code,
            symbol: c.symbol || '₦',
            dir: c.dir || 'left',
            default: Boolean(c.isDefault),
            enabled: c.enabled !== false,
        })),
        languages: langDocs.map((l, i) => ({
            language_id: String(l._id),
            code: l.code,
            title: l.name,
            flag: l.image || '',
            dir: l.dir || 'LTR',
            default: Boolean(l.isDefault),
            enabled: l.enabled !== false,
            language_order: l.order || i + 1,
        })),
    };

    if (view === 'dashboard') {
        return { ...base, ...(await getAdminDashboardContext(req, system)) };
    }

    if (view === 'users') {
        const filter = {};
        if (subView === 'admins') filter.role = { $in: ['admin', 'super_admin'] };
        else if (subView === 'moderators') filter.role = 'moderator';
        else if (subView === 'banned') filter.status = 'banned';
        else if (subView === 'not_activated') filter.status = 'deactivated';
        else if (subView === 'online') filter.lastActiveAt = { $gte: new Date(Date.now() - 15 * 60 * 1000) };
        if (base.query) {
            const re = new RegExp(base.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.$or = [{ firstName: re }, { lastName: re }, { username: re }, { email: re }];
        }
        if (subView === 'edit' && id && isOid(id)) {
            const [u, postsCount, packages, roles] = await Promise.all([
                User.findById(id).lean().catch(() => null),
                Post.countDocuments({ authorId: id }).catch(() => 0),
                ProPackage.find().sort({ order: 1 }).lean(),
                Role.find().lean(),
            ]);
            if (u) {
                const matchedGender = base.genders.find((g) => g.gender_name.toLowerCase() === String(u.gender || '').toLowerCase() || g.gender_id === String(u.gender || ''));
                const userCountryStr = String(u.country || u.geo?.country || 'Nigeria').toLowerCase();
                const matchedCountry = base.countries.find((c) => c.country_name.toLowerCase() === userCountryStr || c.country_code.toLowerCase() === userCountryStr || c.country_id === userCountryStr);
                const { extractSocialLinksValues } = require('../middleware/sngineContext');
                base.data = {
                    ...formatUserRow(u, {
                        postsCount,
                        genderId: matchedGender ? matchedGender.gender_id : '',
                        countryId: matchedCountry ? matchedCountry.country_id : '',
                    }),
                    social_links: extractSocialLinksValues(u.socialLinks, req.platformConfig?.sngineOptions),
                };
                base.social_links_values = base.data.social_links;
            }
            base.packages = packages.map((p) => ({ package_id: String(p._id), name: p.name, price: p.price }));
            base.user_groups = roles.map((r) => ({ user_group_id: String(r._id), user_group_title: r.description || r.name }));
            return base;
        }
        const [users, totalUsers, bannedCount, deactivatedCount, postCountsAgg] = await Promise.all([
            User.find(filter).sort({ createdAt: -1 }).limit(100).lean(),
            User.countDocuments(),
            User.countDocuments({ status: 'banned' }),
            User.countDocuments({ status: 'deactivated' }),
            Post.aggregate([{ $group: { _id: '$authorId', count: { $sum: 1 } } }]).catch(() => []),
        ]);
        const postsCountMap = new Map(postCountsAgg.map((r) => [String(r._id), r.count]));
        base.insights = {
            users: totalUsers,
            pending: 0,
            not_activated: deactivatedCount,
            banned: bannedCount,
        };
        base.rows = users.map((u) => formatUserRow(u, { postsCount: postsCountMap.get(String(u._id)) ?? Number(u.postsCount || 0) }));
        base.total_rows = await User.countDocuments(filter);
        return base;
    }

    if (view === 'posts') {
        if (subView === 'videos_categories' || subView === 'live_categories') {
            const domain = subView === 'videos_categories' ? 'videos' : 'live';
            const cats = await SystemCatalog.find({ catalogType: 'category', domain }).sort({ order: 1 }).lean();
            base.rows = cats.map(formatCategoryRow);
            return base;
        }
        const filter = subView === 'pending' ? { isPending: true } : {};
        const posts = await Post.find(filter).populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge').sort({ createdAt: -1 }).limit(80).lean();
        base.rows = posts.map((p) => ({
            post_id: String(p._id),
            post_author_name: p.authorId ? `${p.authorId.firstName} ${p.authorId.lastName}`.trim() : 'Member',
            post_author_picture: p.authorId?.avatarUrl || '/images/avatar/placeholder.jpg',
            post_author_url: p.authorId ? `/${p.authorId.username}` : '/',
            post_type: p.type || 'text',
            text: p.content || p.title || '',
            time: p.createdAt ? new Date(p.createdAt).toISOString().slice(0, 19).replace('T', ' ') : '',
            pre_approved: !p.isPending,
        }));
        base.total_rows = await Post.countDocuments(filter);
        return base;
    }

    if (view === 'pages') {
        const catDocs = await SystemCatalog.find({ catalogType: 'category', domain: 'pages' }).sort({ order: 1 }).lean();
        const categories = catDocs.map(formatCategoryRow);
        if (subView === 'categories' || subView === 'add_category' || subView === 'edit_category') {
            base.rows = categories;
            base.categories = categories;
            base.next_order = categories.length + 1;
            if (subView === 'edit_category' && id && isOid(id)) {
                const c = catDocs.find((x) => String(x._id) === String(id));
                if (c) base.data = { ...formatCategoryRow(c), categories };
            }
            return base;
        }
        if (subView === 'edit_page' && id && isOid(id)) {
            const p = await Page.findById(id).populate('ownerId', 'firstName lastName username avatarUrl').lean().catch(() => null);
            if (p) {
                const matchedCat = categories.find((c) => c.category_name.toLowerCase() === String(p.category || '').toLowerCase());
                const matchedCountry = base.countries.find((c) => c.country_name.toLowerCase() === String(p.country || 'Nigeria').toLowerCase());
                const matchedLang = base.languages.find((l) => l.title.toLowerCase() === String(p.locale || 'English').toLowerCase());
                base.data = {
                    page_id: String(p._id),
                    page_name: p.slug,
                    page_title: p.displayName || p.pageName || p.name || 'Page',
                    page_picture: p.avatarUrl || '/nova/images/blank/blank_page.png',
                    page_cover: p.coverUrl || '/images/bg/02.jpg',
                    page_likes: p.followersCount || 0,
                    page_verified: Boolean(p.isVerified),
                    page_tips_enabled: true,
                    page_messages_enabled: true,
                    page_date: p.createdAt ? new Date(p.createdAt).toISOString().slice(0, 10) : '',
                    page_category: matchedCat ? matchedCat.category_id : '',
                    page_company: p.displayName || p.pageName || '',
                    page_phone: p.phone || '',
                    page_website: p.websiteUrl || '',
                    page_location: p.location || '',
                    page_country: matchedCountry ? matchedCountry.country_id : '',
                    page_language: matchedLang ? matchedLang.language_id : '',
                    page_description: p.about || '',
                    categories,
                    countries: base.countries,
                    can_monetize_content: true,
                    user_id: p.ownerId ? String(p.ownerId._id) : '',
                    user_name: p.ownerId?.username || '',
                    user_firstname: p.ownerId?.firstName || '',
                    user_lastname: p.ownerId?.lastName || '',
                    user_picture: p.ownerId?.avatarUrl || '/images/avatar/placeholder.jpg',
                };
            }
            return base;
        }
        const filter = {};
        if (base.query) {
            const re = new RegExp(base.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.$or = [{ displayName: re }, { pageName: re }, { slug: re }];
        }
        const pages = await Page.find(filter).populate('ownerId', 'firstName lastName username avatarUrl').sort({ createdAt: -1 }).limit(80).lean();
        base.insights = {
            pages: pages.length,
            pages_verified: pages.filter((p) => p.isVerified).length,
            pages_likes: pages.reduce((s, p) => s + (Number(p.followersCount) || 0), 0),
        };
        base.rows = pages.map((p) => ({
            page_id: String(p._id),
            page_name: p.slug,
            page_title: p.displayName || p.pageName || p.name || 'Page',
            page_picture: p.avatarUrl || '/nova/images/blank/blank_page.png',
            page_likes: p.followersCount || 0,
            page_verified: Boolean(p.isVerified),
            user_fullname: p.ownerId ? `${p.ownerId.firstName || ''} ${p.ownerId.lastName || ''}`.trim() : 'Member',
            user_firstname: p.ownerId?.firstName || 'Member',
            user_lastname: p.ownerId?.lastName || '',
            user_name: p.ownerId?.username || '',
            user_picture: p.ownerId?.avatarUrl || '/images/avatar/placeholder.jpg',
        }));
        return base;
    }

    if (view === 'groups') {
        const catDocs = await SystemCatalog.find({ catalogType: 'category', domain: 'groups' }).sort({ order: 1 }).lean();
        const categories = catDocs.map(formatCategoryRow);
        if (subView === 'categories' || subView === 'add_category' || subView === 'edit_category') {
            base.rows = categories;
            base.categories = categories;
            base.next_order = categories.length + 1;
            if (subView === 'edit_category' && id && isOid(id)) {
                const c = catDocs.find((x) => String(x._id) === String(id));
                if (c) base.data = { ...formatCategoryRow(c), categories };
            }
            return base;
        }
        if (subView === 'edit_group' && id && isOid(id)) {
            const g = await Group.findById(id).populate('creatorId', 'firstName lastName username avatarUrl').lean().catch(() => null);
            if (g) {
                const matchedCat = categories.find((c) => c.category_name.toLowerCase() === String(g.category || '').toLowerCase());
                const matchedCountry = base.countries.find((c) => c.country_name.toLowerCase() === String(g.country || 'Nigeria').toLowerCase());
                const matchedLang = base.languages.find((l) => l.title.toLowerCase() === String(g.locale || 'English').toLowerCase());
                base.data = {
                    group_id: String(g._id),
                    group_name: g.slug,
                    group_title: g.name,
                    group_picture: g.avatarUrl || '/nova/images/blank/blank_group.png',
                    group_cover: g.coverUrl || '/images/bg/01.jpg',
                    group_privacy: g.privacy === 'private' ? 'closed' : (g.privacy || 'public'),
                    group_members: g.membersCount || 0,
                    group_date: g.createdAt ? new Date(g.createdAt).toISOString().slice(0, 10) : '',
                    group_category: matchedCat ? matchedCat.category_id : '',
                    group_country: matchedCountry ? matchedCountry.country_id : '',
                    group_language: matchedLang ? matchedLang.language_id : '',
                    group_description: g.description || '',
                    group_chatbox_enabled: g.chatboxEnabled !== false,
                    categories,
                    countries: base.countries,
                    can_monetize_content: true,
                    user_id: g.creatorId ? String(g.creatorId._id) : '',
                    user_name: g.creatorId?.username || '',
                    user_firstname: g.creatorId?.firstName || '',
                    user_lastname: g.creatorId?.lastName || '',
                    user_picture: g.creatorId?.avatarUrl || '/images/avatar/placeholder.jpg',
                };
            }
            return base;
        }
        const filter = {};
        if (base.query) {
            const re = new RegExp(base.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            filter.$or = [{ name: re }, { slug: re }];
        }
        const groups = await Group.find(filter).populate('creatorId', 'firstName lastName username avatarUrl').sort({ createdAt: -1 }).limit(80).lean();
        base.insights = {
            groups: groups.length,
            public: groups.filter((g) => !g.privacy || g.privacy === 'public').length,
            closed: groups.filter((g) => g.privacy === 'closed' || g.privacy === 'private').length,
            secret: groups.filter((g) => g.privacy === 'secret').length,
        };
        base.rows = groups.map((g) => ({
            group_id: String(g._id),
            group_name: g.slug,
            group_title: g.name,
            group_picture: g.avatarUrl || '/nova/images/blank/blank_group.png',
            group_privacy: g.privacy === 'private' ? 'closed' : (g.privacy || 'public'),
            group_members: g.membersCount || 0,
            user_fullname: g.creatorId ? `${g.creatorId.firstName || ''} ${g.creatorId.lastName || ''}`.trim() : 'Member',
            user_firstname: g.creatorId?.firstName || 'Member',
            user_lastname: g.creatorId?.lastName || '',
            user_name: g.creatorId?.username || '',
            user_picture: g.creatorId?.avatarUrl || '/images/avatar/placeholder.jpg',
        }));
        return base;
    }

    if (view === 'events') {
        const catDocs = await SystemCatalog.find({ catalogType: 'category', domain: 'events' }).sort({ order: 1 }).lean();
        const categories = catDocs.map(formatCategoryRow);
        if (subView === 'categories' || subView === 'add_category' || subView === 'edit_category') {
            base.rows = categories;
            base.categories = categories;
            base.next_order = categories.length + 1;
            if (subView === 'edit_category' && id && isOid(id)) {
                const c = catDocs.find((x) => String(x._id) === String(id));
                if (c) base.data = { ...formatCategoryRow(c), categories };
            }
            return base;
        }
        const events = await Event.find().populate('creatorId', 'firstName lastName username avatarUrl').sort({ createdAt: -1 }).limit(80).lean();
        base.insights = { events: events.length, public: events.length, closed: 0, secret: 0 };
        base.rows = events.map((e) => ({
            event_id: String(e._id),
            event_title: e.title,
            event_cover: e.coverUrl || '/images/events/01.jpg',
            event_privacy: 'public',
            event_interested: e.interestedCount || 0,
            event_going: e.goingCount || 0,
            event_start_date: e.startDate || '',
            user_fullname: e.creatorId ? `${e.creatorId.firstName || ''} ${e.creatorId.lastName || ''}`.trim() : 'Member',
            user_firstname: e.creatorId?.firstName || 'Member',
            user_lastname: e.creatorId?.lastName || '',
            user_name: e.creatorId?.username || '',
            user_picture: e.creatorId?.avatarUrl || '/images/avatar/placeholder.jpg',
        }));
        if (subView === 'edit_event' && id && isOid(id)) {
            const e = await Event.findById(id).populate('creatorId', 'firstName lastName username avatarUrl').lean().catch(() => null);
            if (e) {
                const matchedCat = categories.find((c) => c.category_name.toLowerCase() === String(e.category || '').toLowerCase());
                base.data = {
                    event_id: String(e._id),
                    event_title: e.title,
                    event_cover: e.coverUrl || '/images/events/01.jpg',
                    event_privacy: 'public',
                    event_location: e.location || '',
                    event_start_date: e.startDate || '',
                    event_end_date: e.endDate || '',
                    event_description: e.description || '',
                    event_category: matchedCat ? matchedCat.category_id : '',
                    event_interested: e.interestedCount || 0,
                    event_going: e.goingCount || 0,
                    categories,
                    countries: base.countries,
                    user_id: e.creatorId ? String(e.creatorId._id) : '',
                    user_name: e.creatorId?.username || '',
                    user_firstname: e.creatorId?.firstName || '',
                    user_lastname: e.creatorId?.lastName || '',
                    user_picture: e.creatorId?.avatarUrl || '/images/avatar/placeholder.jpg',
                };
            }
        }
        return base;
    }

    if (view === 'ads') {
        const ads = await AdCampaign.find().populate('advertiserId', 'firstName lastName username avatarUrl').sort({ createdAt: -1 }).limit(80).lean();
        base.rows = ads.map((a) => ({
            campaign_id: String(a._id),
            ads_id: String(a._id),
            campaign_title: a.title,
            title: a.title,
            campaign_bidding: 'click',
            campaign_budget: a.budgetAmount || 0,
            campaign_spend: a.spentAmount || 0,
            campaign_views: a.impressions || a.views || 0,
            campaign_clicks: a.clicks || 0,
            campaign_is_approved: a.status === 'approved',
            campaign_is_declined: a.status === 'rejected',
            campaign_is_active: a.status === 'approved',
            place: 'newsfeed',
            time: a.createdAt ? new Date(a.createdAt).toISOString().slice(0, 10) : '',
            user_fullname: a.advertiserId ? `${a.advertiserId.firstName} ${a.advertiserId.lastName}`.trim() : 'Member',
            user_name: a.advertiserId?.username || '',
            user_picture: a.advertiserId?.avatarUrl || '/images/avatar/placeholder.jpg',
        }));
        return base;
    }

    if (view === 'pro') {
        if (subView === 'subscribers') {
            const subs = await User.find({ planTier: 'pro' }).sort({ updatedAt: -1 }).limit(80).lean();
            base.rows = subs.map((u) => ({ ...formatUserRow(u), package_name: 'Grovia Pro', subscription_time: u.packageSubscribedAt || u.updatedAt }));
            return base;
        }
        const pkgs = await ProPackage.find().sort({ order: 1 }).lean();
        base.rows = pkgs.map((p) => ({
            package_id: String(p._id),
            name: p.name,
            price: p.price,
            period_num: p.periodNum,
            period: p.period,
            color: p.color,
            icon: p.icon,
            order: p.order,
        }));
        if (subView === 'edit' && id) {
            const p = await ProPackage.findById(id).lean().catch(() => null);
            if (p) {
                base.data = {
                    package_id: String(p._id),
                    name: p.name,
                    price: p.price,
                    period_num: p.periodNum,
                    period: p.period,
                    color: p.color,
                    custom_description: p.customDescription,
                    order: p.order,
                    boost_posts: p.boostPostsLimit || 0,
                    free_points: p.pointsBonus || 0,
                    verification_badge_enabled: p.verificationBadgeEnabled !== false,
                };
            }
        }
        return base;
    }

    if (view === 'earnings') {
        const now = new Date();
        const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
        const [txns, proCount, adsList] = await Promise.all([
            WalletTransaction.find({ status: { $in: ['completed', 'approved'] } }).populate('userId', 'firstName lastName username').sort({ createdAt: -1 }).limit(100).lean(),
            User.countDocuments({ planTier: 'pro' }),
            AdCampaign.find().select('budgetAmount').lean(),
        ]);
        const totalRevenue = txns.reduce((s, t) => s + (Number(t.amount) || 0), 0);
        const monthRevenue = txns.filter((t) => t.createdAt >= startOfMonth).reduce((s, t) => s + (Number(t.amount) || 0), 0);
        const adsRevenue = adsList.reduce((s, a) => s + (Number(a.budgetAmount) || 0), 0);
        base.data = {
            total_revenue: totalRevenue,
            month_revenue: monthRevenue,
            pro_subscribers: proCount,
            ads_revenue: adsRevenue,
        };
        base.rows = txns.map((t) => ({
            tx_id: String(t._id),
            user_fullname: t.userId ? `${t.userId.firstName} ${t.userId.lastName}`.trim() : 'Member',
            node_type: t.nodeType || 'wallet',
            gateway: t.gateway || 'wallet',
            amount: Number(t.amount || 0),
            time: t.createdAt ? new Date(t.createdAt).toISOString().slice(0, 10) : '',
        }));
        return base;
    }

    if (view === 'reports') {
        if (subView === 'categories') {
            const cats = await SystemCatalog.find({ catalogType: 'category', domain: 'reports' }).sort({ order: 1 }).lean();
            base.rows = cats.map(formatCategoryRow);
            return base;
        }
        const reps = await Report.find().populate('reporterId', 'firstName lastName username avatarUrl').sort({ createdAt: -1 }).limit(80).lean();
        base.rows = reps.map((r) => ({
            report_id: String(r._id),
            node_id: String(r.targetId || ''),
            node_type: r.targetType || 'post',
            reason: r.reason || '',
            time: r.createdAt ? new Date(r.createdAt).toISOString().slice(0, 19).replace('T', ' ') : '',
            user_fullname: r.reporterId ? `${r.reporterId.firstName} ${r.reporterId.lastName}`.trim() : 'Member',
            user_name: r.reporterId?.username || '',
            user_picture: r.reporterId?.avatarUrl || '/images/avatar/placeholder.jpg',
        }));
        return base;
    }

    if (view === 'blogs') {
        const catDocs = await SystemCatalog.find({ catalogType: 'category', domain: 'blogs' }).sort({ order: 1 }).lean();
        const categories = catDocs.map(formatCategoryRow);
        if (subView === 'categories' || subView === 'add_category' || subView === 'edit_category') {
            base.rows = categories;
            base.categories = categories;
            base.next_order = categories.length + 1;
            if (subView === 'edit_category' && id && isOid(id)) {
                const c = catDocs.find((x) => String(x._id) === String(id));
                if (c) base.data = { ...formatCategoryRow(c), categories };
            }
            return base;
        }
        const blogs = await BlogPost.find().populate('authorId', 'firstName lastName username avatarUrl').sort({ createdAt: -1 }).limit(80).lean();
        base.insights = {
            blogs: blogs.length,
            categories: categories.length,
            comments: blogs.reduce((s, b) => s + (Number(b.commentsCount) || 0), 0),
            reactions: blogs.reduce((s, b) => s + (Number(b.likesCount) || 0), 0),
        };
        base.rows = blogs.map((b) => {
            const authorName = b.authorId ? `${b.authorId.firstName || ''} ${b.authorId.lastName || ''}`.trim() || b.authorId.username : 'Member';
            return {
                post_id: String(b._id),
                title: b.title,
                blog_title_url: b.slug || String(b._id),
                blog_author_name: authorName,
                blog_author_url: b.authorId ? `/${b.authorId.username}` : '/',
                blog_author_picture: b.authorId?.avatarUrl || '/images/avatar/placeholder.jpg',
                category_name: b.category || 'General',
                views: b.viewsCount || 0,
                time: b.createdAt ? new Date(b.createdAt).toISOString().slice(0, 10) : '',
                user_fullname: authorName,
            };
        });
        return base;
    }

    if (view === 'market') {
        if (subView === 'categories') {
            base.rows = (await SystemCatalog.find({ catalogType: 'category', domain: 'market' }).sort({ order: 1 }).lean()).map(formatCategoryRow);
            return base;
        }
        const products = await MarketProduct.find().populate('sellerId', 'firstName lastName username').sort({ createdAt: -1 }).limit(80).lean();
        if (subView === 'orders') {
            base.rows = products.flatMap((p) => (p.orders || []).map((o) => ({
                order_id: String(o._id),
                order_hash: o.orderHash || String(o._id).slice(-8).toUpperCase(),
                total: o.total || p.price,
                status: o.status || 'placed',
                insert_time: o.createdAt ? new Date(o.createdAt).toISOString().slice(0, 10) : '',
            })));
            return base;
        }
        base.rows = products.map((p) => ({
            post_id: String(p._id),
            name: p.name,
            price: p.price,
            quantity: p.quantity,
            status: p.status,
            category_name: p.category,
            user_fullname: p.sellerId ? `${p.sellerId.firstName} ${p.sellerId.lastName}`.trim() : 'Seller',
        }));
        return base;
    }

    if (view === 'jobs') {
        if (subView === 'categories') {
            base.rows = (await SystemCatalog.find({ catalogType: 'category', domain: 'jobs' }).sort({ order: 1 }).lean()).map(formatCategoryRow);
            return base;
        }
        const jobs = await JobListing.find().populate('authorId', 'firstName lastName username').sort({ createdAt: -1 }).limit(80).lean();
        base.rows = jobs.map((j) => ({
            post_id: String(j._id),
            title: j.title,
            location: j.location,
            cover_image: j.coverImage,
            category_name: j.category,
            available: j.available,
            user_fullname: j.authorId ? `${j.authorId.firstName} ${j.authorId.lastName}`.trim() : 'Employer',
        }));
        return base;
    }

    if (view === 'courses') {
        if (subView === 'categories') {
            base.rows = (await SystemCatalog.find({ catalogType: 'category', domain: 'courses' }).sort({ order: 1 }).lean()).map(formatCategoryRow);
            return base;
        }
        const courses = await CourseListing.find().populate('authorId', 'firstName lastName username').sort({ createdAt: -1 }).limit(80).lean();
        base.rows = courses.map((c) => ({
            post_id: String(c._id),
            title: c.title,
            fees: c.fees,
            cover_image: c.coverImage,
            category_name: c.category,
            user_fullname: c.authorId ? `${c.authorId.firstName} ${c.authorId.lastName}`.trim() : 'Instructor',
        }));
        return base;
    }

    if (view === 'funding') {
        if (subView === 'categories') {
            base.rows = (await SystemCatalog.find({ catalogType: 'category', domain: 'funding' }).sort({ order: 1 }).lean()).map(formatCategoryRow);
            return base;
        }
        if (subView === 'payments') {
            const payouts = await PayoutRequest.find({ source: 'funding' }).populate('userId', 'firstName lastName username avatarUrl').sort({ createdAt: -1 }).limit(80).lean();
            base.rows = payouts.map((p) => ({
                payment_id: String(p._id),
                amount: p.amount,
                method: p.method,
                method_value: p.methodValue,
                status: p.status === 'paid' ? 1 : (p.status === 'declined' ? -1 : 0),
                time: p.createdAt ? new Date(p.createdAt).toISOString().slice(0, 10) : '',
                user_fullname: p.userId ? `${p.userId.firstName} ${p.userId.lastName}`.trim() : 'Member',
                user_name: p.userId?.username || '',
            }));
            return base;
        }
        const funds = await FundingCampaign.find().populate('authorId', 'firstName lastName username').sort({ createdAt: -1 }).limit(80).lean();
        const mappedFunds = funds.map((f) => ({
            funding_id: String(f._id),
            post_id: String(f._id),
            title: f.title,
            amount: f.amount,
            raised_amount: f.raisedAmount,
            total_donations: (f.donors || []).length,
            user_fullname: f.authorId ? `${f.authorId.firstName} ${f.authorId.lastName}`.trim() : 'Creator',
            user_name: f.authorId?.username || '',
        }));
        base.campaigns = mappedFunds;
        base.rows = mappedFunds;
        return base;
    }

    if (view === 'offers') {
        if (subView === 'categories') {
            base.rows = (await SystemCatalog.find({ catalogType: 'category', domain: 'offers' }).sort({ order: 1 }).lean()).map(formatCategoryRow);
            return base;
        }
        const offers = await OfferListing.find().sort({ createdAt: -1 }).limit(80).lean();
        base.rows = offers.map((o) => ({
            post_id: String(o._id),
            title: o.title,
            thumbnail: o.thumbnail,
            discount_type: o.discountType,
            discount_percent: o.discountPercent,
        }));
        return base;
    }

    if (view === 'forums') {
        const forums = await Forum.find().sort({ order: 1 }).lean();
        base.rows = forums.map((f) => ({
            forum_id: String(f._id),
            forum_name: f.name,
            forum_description: f.description,
            forum_order: f.order,
            forum_threads: (f.threads || []).length,
        }));
        return base;
    }

    if (view === 'merits') {
        if (subView === 'categories') {
            base.rows = (await SystemCatalog.find({ catalogType: 'category', domain: 'merits' }).sort({ order: 1 }).lean()).map(formatCategoryRow);
            return base;
        }
        const merits = await Merit.find().populate('senderId', 'firstName lastName username').sort({ createdAt: -1 }).limit(80).lean();
        base.rows = merits.map((m) => ({
            merit_id: String(m._id),
            category_name: m.category,
            message: m.message,
            user_fullname: m.senderId ? `${m.senderId.firstName} ${m.senderId.lastName}`.trim() : 'Member',
        }));
        return base;
    }

    if (view === 'movies') {
        const genreDocs = await SystemCatalog.find({ catalogType: 'category', domain: 'movies' }).sort({ order: 1 }).lean();
        base.genres = genreDocs.map((g, i) => ({
            genre_id: String(g._id),
            genre_name: g.name,
            genre_description: g.description || '',
            genre_order: g.order || i + 1,
        }));
        base.next_order = base.genres.length + 1;
        if (subView === 'genres') {
            base.rows = base.genres;
            return base;
        }
        if (subView === 'edit_genre' && id) {
            const g = await SystemCatalog.findById(id).lean().catch(() => null);
            if (g) base.data = { genre_id: String(g._id), genre_name: g.name, genre_description: g.description || '', genre_order: g.order || 1 };
            return base;
        }
        const movies = await Movie.find().sort({ createdAt: -1 }).limit(80).lean();
        base.insights = {
            movies: movies.length,
            genres: genreDocs.length,
            paid: movies.filter((m) => m.isPaid).length,
            free: movies.filter((m) => !m.isPaid).length,
            views: movies.reduce((s, m) => s + (Number(m.views) || 0), 0),
        };
        base.rows = movies.map((m) => {
            const mins = Math.max(0, Math.round(Number(m.duration || 0)));
            const h = Math.floor(mins / 60);
            const r = mins % 60;
            const durationText = !mins ? '' : (h > 0 && r > 0 ? `${h}h ${r}m` : (h > 0 ? `${h}h` : `${r}m`));
            return {
                movie_id: String(m._id),
                title: m.title,
                title_url: m.slug || String(m._id),
                movie_url: m.slug || String(m._id),
                source_type: m.sourceType || 'youtube',
                poster: m.poster || '/images/events/02.jpg',
                cover: m.cover || m.poster || '/images/events/02.jpg',
                release_year: m.releaseYear || 2026,
                duration: mins,
                duration_text: durationText,
                views: m.views || 0,
                is_paid: Boolean(m.isPaid),
                price: m.price || 0,
                genres_list: (m.genres || []).map((name) => ({ genre_name: name })),
            };
        });
        if ((subView === 'edit' || subView === 'edit_movie') && id && isOid(id)) {
            const m = await Movie.findById(id).lean().catch(() => null);
            if (m) {
                const genreIds = (m.genres || []).map((gn) => {
                    const hit = base.genres.find((g) => g.genre_name.toLowerCase() === String(gn).toLowerCase() || g.genre_id === String(gn));
                    return hit ? hit.genre_id : String(gn);
                });
                base.data = {
                    movie_id: String(m._id),
                    title: m.title,
                    description: m.description || '',
                    source: m.source || '',
                    source_url: m.source || '',
                    source_type: m.sourceType || 'youtube',
                    poster: m.poster || '',
                    cover: m.cover || m.poster || '',
                    imdb_url: m.imdbUrl || '',
                    stars: m.stars || '',
                    release_year: m.releaseYear || 2026,
                    duration: m.duration || 0,
                    is_paid: Boolean(m.isPaid),
                    price: m.price || 0,
                    available_for: Number(m.availableFor || 0),
                    genres: genreIds,
                    movies_genres: base.genres,
                };
            }
        }
        return base;
    }

    if (view === 'games') {
        const genreDocs = await SystemCatalog.find({ catalogType: 'category', domain: 'games' }).sort({ order: 1 }).lean();
        base.genres = genreDocs.map((g, i) => ({
            genre_id: String(g._id),
            genre_name: g.name,
            genre_description: g.description || '',
            genre_order: g.order || i + 1,
        }));
        base.next_order = base.genres.length + 1;
        if (subView === 'genres') {
            base.rows = base.genres;
            return base;
        }
        if (subView === 'edit_genre' && id) {
            const g = await SystemCatalog.findById(id).lean().catch(() => null);
            if (g) base.data = { genre_id: String(g._id), genre_name: g.name, genre_description: g.description || '', genre_order: g.order || 1 };
            return base;
        }
        const games = await Game.find().sort({ createdAt: -1 }).limit(80).lean();
        const uniquePlayers = new Set(games.flatMap((g) => (g.players || []).map((p) => String(p))));
        base.insights = {
            games: games.length,
            genres: genreDocs.length,
            players: uniquePlayers.size,
            played: games.reduce((s, g) => s + ((g.players && g.players.length) || 0), 0),
        };
        base.rows = games.map((g) => ({
            game_id: String(g._id),
            title: g.title,
            title_url: g.slug || String(g._id),
            thumbnail: g.thumbnail || '/images/post/4by3/01.jpg',
            source: g.source || '',
            players: (g.players || []).length,
            genres_list: (g.genres || []).map((name) => ({ genre_name: name })),
        }));
        if (subView === 'edit' && id && isOid(id)) {
            const g = await Game.findById(id).lean().catch(() => null);
            if (g) {
                const genreIds = (g.genres || []).map((gn) => {
                    const hit = base.genres.find((x) => x.genre_name.toLowerCase() === String(gn).toLowerCase() || x.genre_id === String(gn));
                    return hit ? hit.genre_id : String(gn);
                });
                base.data = {
                    game_id: String(g._id),
                    title: g.title,
                    description: g.description || '',
                    source: g.source || '',
                    thumbnail: g.thumbnail || '',
                    genres: genreIds,
                    games_genres: base.genres,
                };
            }
        }
        return base;
    }

    if (view === 'colored_posts') {
        const patterns = await MediaCatalog.find({ catalogType: 'colored_pattern' }).sort({ order: 1 }).lean();
        base.rows = patterns.map((p) => ({
            pattern_id: String(p._id),
            type: p.patternType,
            background_color_1: p.backgroundColor1,
            background_color_2: p.backgroundColor2,
            background_image: p.image,
            text_color: p.textColor,
        }));
        return base;
    }

    if (view === 'gifts') {
        const gifts = await Gift.find().sort({ createdAt: -1 }).lean();
        base.rows = gifts.map((g) => ({ gift_id: String(g._id), image: g.image, title: g.title, price: g.price }));
        return base;
    }

    if (view === 'stickers') {
        const stickers = await MediaCatalog.find({ catalogType: 'sticker' }).sort({ order: 1, createdAt: 1 }).lean();
        base.rows = stickers.map((s) => ({ sticker_id: String(s._id), image: s.image }));
        if (subView === 'edit' && id && isOid(id)) {
            const hit = base.rows.find((s) => s.sticker_id === String(id));
            if (hit) base.data = hit;
        }
        return base;
    }

    if (view === 'reactions') {
        const rx = await SystemCatalog.find({ catalogType: 'reaction' }).sort({ order: 1 }).lean();
        base.rows = rx.map((r) => ({ reaction_id: String(r._id), reaction: r.code, title: r.name, color: r.color, image: r.image, reaction_order: r.order, enabled: r.enabled !== false }));
        return base;
    }

    if (view === 'countries') {
        base.rows = base.countries;
        base.next_order = base.countries.length + 1;
        if (subView === 'edit' && id) {
            const found = base.countries.find((c) => c.country_id === String(id));
            if (found) base.data = found;
        }
        return base;
    }
    if (view === 'currencies') {
        base.rows = base.currencies;
        if (subView === 'edit' && id) {
            const found = base.currencies.find((c) => c.currency_id === String(id));
            if (found) base.data = found;
        }
        return base;
    }
    if (view === 'genders') {
        base.rows = base.genders;
        base.next_order = base.genders.length + 1;
        if (subView === 'edit' && id) {
            const found = base.genders.find((g) => g.gender_id === String(id));
            if (found) base.data = found;
        }
        return base;
    }
    if (view === 'dating') {
        if (subView === 'interests' || subView === 'add_interest' || subView === 'edit_interest') {
            const intDocs = await SystemCatalog.find({ catalogType: 'dating_interest' }).sort({ order: 1, name: 1 }).lean();
            base.rows = intDocs.map((it, idx) => ({
                interest_id: String(it._id),
                title: it.name,
                icon: it.image || it.symbol || '✨',
                interest_order: it.order || idx + 1,
            }));
            base.next_order = base.rows.length + 1;
            if (subView === 'edit_interest' && id) {
                const found = base.rows.find((r) => r.interest_id === String(id));
                if (found) base.data = found;
            }
            return base;
        }
        if (subView === 'members' || subView === 'edit_member') {
            const dps = await DatingProfile.find().populate('userId', 'firstName lastName username avatarUrl isVerifiedBadge').sort({ updatedAt: -1 }).limit(80).lean();
            base.rows = dps.filter((d) => d.userId).map((d) => ({
                user_id: String(d.userId._id),
                user_name: d.userId.username,
                user_firstname: d.userId.firstName || '',
                user_lastname: d.userId.lastName || '',
                user_picture: d.userId.avatarUrl || '/images/avatar/placeholder.jpg',
                user_verified: Boolean(d.userId.isVerifiedBadge),
                status: d.active === false ? 'paused' : 'active',
                city: d.city || 'Lagos',
                matches_count: (d.matches || []).length,
            }));
            if (subView === 'edit_member' && id) {
                const found = dps.find((d) => d.userId && String(d.userId._id) === String(id));
                if (found) {
                    base.data = {
                        user_id: String(found.userId._id),
                        user_name: found.userId.username,
                        user_firstname: found.userId.firstName || '',
                        user_lastname: found.userId.lastName || '',
                        user_picture: found.userId.avatarUrl || '/images/avatar/placeholder.jpg',
                        user_verified: Boolean(found.userId.isVerifiedBadge),
                        status: found.active === false ? 'paused' : 'active',
                        bio: found.bio || '',
                        min_age: found.minAge || 18,
                        max_age: found.maxAge || 50,
                        city: found.city || '',
                        photos: (found.photos || []).map((p) => ({ photo_id: String(p._id || ''), url: typeof p === 'string' ? p : p.url, status: 'approved' })),
                    };
                }
            }
            return base;
        }
        base.rows = [];
        return base;
    }

    if (view === 'languages') {
        const langs = await SystemCatalog.find({ catalogType: 'language' }).sort({ order: 1 }).lean();
        base.rows = langs.map((l) => ({ language_id: String(l._id), code: l.code, title: l.name, flag: l.image, dir: l.dir || 'LTR', default: Boolean(l.isDefault), enabled: l.enabled !== false, language_order: l.order || 1 }));
        base.next_order = langs.length + 1;
        if (subView === 'edit' && id) {
            const found = langs.find((l) => String(l._id) === String(id));
            if (found) {
                base.data = {
                    language_id: String(found._id),
                    code: found.code,
                    title: found.name,
                    flag: found.image || '',
                    dir: found.dir || 'LTR',
                    default: Boolean(found.isDefault),
                    enabled: found.enabled !== false,
                    language_order: found.order || 1,
                };
            }
        }
        return base;
    }

    if (view === 'static' || view === 'announcements' || view === 'widgets') {
        const mapType = { static: 'static_page', announcements: 'announcement', widgets: 'widget' };
        const items = await StaticPage.find({ itemType: mapType[view] }).sort({ order: 1, createdAt: -1 }).lean();
        base.rows = items.map((it, idx) => ({
            page_id: String(it._id),
            announcement_id: String(it._id),
            widget_id: String(it._id),
            page_url: it.url,
            url: `/static/${it.url}`,
            page_title: it.title,
            page_text: it.text || '',
            page_in_footer: it.inFooter !== false,
            page_in_sidebar: Boolean(it.inSidebar),
            page_is_redirect: false,
            page_icon: '',
            title: it.title,
            name: it.title,
            type: it.announcementType,
            place: it.place,
            code: it.code,
            page_order: it.order || idx + 1,
            start_date: it.startDate ? new Date(it.startDate).toISOString().slice(0, 10) : '',
            end_date: it.endDate ? new Date(it.endDate).toISOString().slice(0, 10) : '',
        }));
        base.next_order = base.rows.length + 1;
        if (subView === 'edit' && id) {
            const found = base.rows.find((r) => r.page_id === String(id));
            if (found) base.data = found;
        }
        return base;
    }

    if (view === 'custom_fields') {
        const fields = await CustomField.find().sort({ order: 1 }).lean();
        base.rows = fields.map((f) => ({ field_id: String(f._id), label: f.label, field_for: f.fieldFor, type: f.type, place: f.place, field_order: f.order, mandatory: f.mandatory }));
        return base;
    }

    if (view === 'spam' || view === 'blacklist') {
        const recType = view === 'blacklist' ? 'blacklist' : (subView === 'rules' ? 'rule' : 'mark');
        const items = await SpamControl.find({ recordType: recType }).sort({ createdAt: -1 }).limit(80).lean();
        base.rows = items.map((it) => ({
            node_id: String(it._id),
            rule_id: String(it._id),
            title: it.title,
            node_type: it.blacklistType || it.actionType,
            node_value: it.value || it.ruleKey,
            threshold: it.threshold,
            enabled: it.enabled,
            status: it.status,
            created_time: it.createdAt ? new Date(it.createdAt).toISOString().slice(0, 10) : '',
        }));
        return base;
    }

    if (view === 'verification') {
        const reqs = await UserSocialMeta.find({ metaType: 'verification_request' }).populate('userId', 'firstName lastName username avatarUrl').sort({ createdAt: -1 }).lean();
        base.rows = reqs.map((r) => ({
            request_id: String(r._id),
            node_id: String(r.nodeId || r.userId?._id || ''),
            node_type: r.nodeType || 'user',
            photo: r.photoUrl || '',
            passport: r.passportUrl || '',
            message: r.message || '',
            time: r.createdAt ? new Date(r.createdAt).toISOString().slice(0, 10) : '',
            user_fullname: r.userId ? `${r.userId.firstName} ${r.userId.lastName}`.trim() : 'Member',
            user_name: r.userId?.username || '',
            user_picture: r.userId?.avatarUrl || '/images/avatar/placeholder.jpg',
        }));
        return base;
    }

    if (view === 'payouts' || view === 'wallet' || view === 'affiliates' || view === 'points' || view === 'monetization') {
        const filter = (view === 'payouts') ? {} : { source: view };
        const payouts = await PayoutRequest.find(filter).populate('userId', 'firstName lastName username avatarUrl').sort({ createdAt: -1 }).limit(80).lean();
        base.rows = payouts.map((p) => ({
            payment_id: String(p._id),
            source: p.source || view,
            amount: p.amount,
            method: p.method,
            method_value: p.methodValue,
            status: p.status === 'paid' ? 1 : (p.status === 'declined' ? -1 : 0),
            time: p.createdAt ? new Date(p.createdAt).toISOString().slice(0, 10) : '',
            user_fullname: p.userId ? `${p.userId.firstName} ${p.userId.lastName}`.trim() : 'Member',
            user_name: p.userId?.username || '',
            user_picture: p.userId?.avatarUrl || '/images/avatar/placeholder.jpg',
        }));
        if (view === 'monetization') {
            const plans = await MonetizationPlan.find().populate('userId', 'firstName lastName username').sort({ createdAt: -1 }).limit(80).lean();
            base.plans = plans.map((pl) => ({
                plan_id: String(pl._id),
                title: pl.title,
                price: pl.price,
                period_num: pl.periodNum,
                period: pl.period,
                user_fullname: pl.userId ? `${pl.userId.firstName} ${pl.userId.lastName}`.trim() : 'Creator',
                user_name: pl.userId?.username || '',
            }));
        }
        return base;
    }

    if (view === 'bank') {
        const transfers = await WalletTransaction.find({ nodeType: 'bank_transfer' }).populate('userId', 'firstName lastName username avatarUrl').sort({ createdAt: -1 }).lean();
        base.rows = transfers.map((t) => ({
            transfer_id: String(t._id),
            handle: t.nodeType,
            price: t.amount,
            bank_receipt: t.bankReceiptUrl,
            time: t.createdAt ? new Date(t.createdAt).toISOString().slice(0, 10) : '',
            user_fullname: t.userId ? `${t.userId.firstName} ${t.userId.lastName}`.trim() : 'Member',
            user_name: t.userId?.username || '',
            user_picture: t.userId?.avatarUrl || '/images/avatar/placeholder.jpg',
        }));
        return base;
    }

    if (view === 'developers') {
        if (subView === 'categories') {
            base.rows = (await SystemCatalog.find({ catalogType: 'category', domain: 'apps' }).sort({ order: 1 }).lean()).map(formatCategoryRow);
            return base;
        }
        const apps = await DeveloperApp.find().populate('userId', 'firstName lastName username').sort({ createdAt: -1 }).lean();
        base.rows = apps.map((a) => ({
            app_id: String(a._id),
            app_auth_id: a.appAuthId,
            app_name: a.name,
            app_domain: a.domain,
            app_icon: a.icon || '/images/pwa/icon-192.png',
            user_fullname: a.userId ? `${a.userId.firstName} ${a.userId.lastName}`.trim() : 'Developer',
        }));
        return base;
    }

    if (view === 'themes') {
        const cfg = await PlatformConfig.findOne({ key: 'global' }).lean().catch(() => null);
        const sng = (cfg && cfg.sngineOptions) || {};
        const activeLanding = String(sng.landing || 'nova').toLowerCase();
        const coreLandingSlug = (slug) => (['nova', 'aurora', 'caelus', 'liquid', 'minimal', 'orbit', 'retro', 'studio', 'summit', 'terminal', 'vega'].includes(slug) ? slug : 'nova');
        const novaLandings = [
            { landing_id: 'nova', slug: 'nova', title: 'Nova (Default)', is_default: '1', is_core: true, thumbnail_light: 'nova/images/landing/nova/thumbnail.webp', thumbnail_dark: 'nova/images/landing/nova/thumbnail-dark.webp' },
            { landing_id: 'aurora', slug: 'aurora', title: 'Aurora', is_default: '0', is_core: true, thumbnail_light: 'nova/images/landing/aurora/thumbnail.webp', thumbnail_dark: 'nova/images/landing/aurora/thumbnail-dark.webp' },
            { landing_id: 'caelus', slug: 'caelus', title: 'Caelus', is_default: '0', is_core: true, thumbnail_light: 'nova/images/landing/caelus/thumbnail.webp', thumbnail_dark: 'nova/images/landing/caelus/thumbnail-dark.webp' },
            { landing_id: 'liquid', slug: 'liquid', title: 'Liquid', is_default: '0', is_core: true, thumbnail_light: 'nova/images/landing/liquid/thumbnail.webp', thumbnail_dark: 'nova/images/landing/liquid/thumbnail-dark.webp' },
            { landing_id: 'minimal', slug: 'minimal', title: 'Minimal', is_default: '0', is_core: true, thumbnail_light: 'nova/images/landing/minimal/thumbnail.webp', thumbnail_dark: 'nova/images/landing/minimal/thumbnail-dark.webp' },
            { landing_id: 'orbit', slug: 'orbit', title: 'Orbit', is_default: '0', is_core: true, thumbnail_light: 'nova/images/landing/orbit/thumbnail.webp', thumbnail_dark: 'nova/images/landing/orbit/thumbnail-dark.webp' },
            { landing_id: 'retro', slug: 'retro', title: 'Retro', is_default: '0', is_core: true, thumbnail_light: 'nova/images/landing/retro/thumbnail.webp', thumbnail_dark: 'nova/images/landing/retro/thumbnail-dark.webp' },
            { landing_id: 'studio', slug: 'studio', title: 'Studio', is_default: '0', is_core: true, thumbnail_light: 'nova/images/landing/studio/thumbnail.webp', thumbnail_dark: 'nova/images/landing/studio/thumbnail-dark.webp' },
            { landing_id: 'summit', slug: 'summit', title: 'Summit', is_default: '0', is_core: true, thumbnail_light: 'nova/images/landing/summit/thumbnail.webp', thumbnail_dark: 'nova/images/landing/summit/thumbnail-dark.webp' },
            { landing_id: 'terminal', slug: 'terminal', title: 'Terminal', is_default: '0', is_core: true, thumbnail_light: 'nova/images/landing/terminal/thumbnail.webp', thumbnail_dark: 'nova/images/landing/terminal/thumbnail-dark.webp' },
            { landing_id: 'vega', slug: 'vega', title: 'Vega', is_default: '0', is_core: true, thumbnail_light: 'nova/images/landing/vega/thumbnail.webp', thumbnail_dark: 'nova/images/landing/vega/thumbnail-dark.webp' },
        ];
        const customLandings = Array.isArray(sng.custom_landings)
            ? sng.custom_landings.map((l) => ({
                landing_id: l.slug,
                slug: l.slug,
                title: l.title,
                is_default: '0',
                is_core: false,
                thumbnail_light: '',
                thumbnail_dark: '',
            }))
            : [];
        const allLandings = [...novaLandings, ...customLandings];
        const novaRow = {
            ...sng,
            theme_id: 'nova',
            name: 'nova',
            title: sng.theme_title || 'Grovia Nova',
            version: '5.1.0',
            default: true,
            enabled: true,
            licensed: true,
            show_landing_page: cfg && cfg.showLandingPage !== undefined ? Boolean(cfg.showLandingPage) : (sng.newsfeed_public === false),
            thumbnail_light: `nova/images/landing/${coreLandingSlug(activeLanding)}/thumbnail.webp`,
            thumbnail_dark: `nova/images/landing/${coreLandingSlug(activeLanding)}/thumbnail-dark.webp`,
            landing: activeLanding,
            landings: allLandings,
            fluid_design: Boolean(sng.fluid_design),
            system_theme_night_on: Boolean(sng.system_theme_night_on || sng.theme_mode_night),
            system_theme_mode_select: sng.system_theme_mode_select !== false,
            system_theme_icons: sng.system_theme_icons || 'svg',
            system_theme_fonts: sng.system_theme_fonts || 'local',
            system_wallpaper_default: sng.system_wallpaper_default !== false,
            system_wallpaper: String(sng.system_wallpaper || ''),
            css_customized: Boolean(sng.css_customized),
            css_custome_css: String(sng.css_custome_css || ''),
        };
        base.rows = [novaRow];
        base.toolbar = { layout: 'grid', base: '/admincp/themes', targets: {} };
        if (subView === 'edit') {
            base.data = novaRow;
        }
        return base;
    }

    if (view === 'permissions_groups' || view === 'users_groups') {
        const roles = await Role.find().sort({ createdAt: 1 }).lean();
        base.rows = roles.map((r) => ({
            permissions_group_id: String(r._id),
            permissions_group_title: r.description || r.name,
            user_group_id: String(r._id),
            user_group_title: r.description || r.name,
        }));
        base.permissions_groups = base.rows;
        if (subView === 'edit' && id) {
            const cfg = await PlatformConfig.findOne({ key: 'global' }).lean().catch(() => null);
            const savedGroups = cfg?.sngineOptions?.permissions_groups || {};
            if (id === 'mods') {
                base.data = {
                    permissions_group_id: 'mods',
                    permissions_group_title: 'Moderators Permissions',
                    edit_mods: true,
                };
            } else if (id === 'users' || id === 'verified') {
                const defaultAllOn = {
                    pages_permission: true, groups_permission: true, events_permission: true,
                    reels_permission: true, watch_permission: true, blogs_permission: true, blogs_permission_read: true,
                    market_permission: true, offers_permission: true, offers_permission_read: true,
                    jobs_permission: true, courses_permission: true, forums_permission: true,
                    movies_permission: true, games_permission: true, posts_permission: true, comments_permission: true,
                    colored_posts_permission: true, activity_posts_permission: true, polls_posts_permission: true,
                    geolocation_posts_permission: true, gif_posts_permission: true, stories_permission: true,
                    gifts_permission: true, audio_call_permission: true, video_call_permission: true,
                    videos_upload_permission: true, audios_upload_permission: true, files_upload_permission: true,
                    ads_permission: true, funding_permission: true, monetization_permission: true,
                    dating_permission: true, tips_permission: true,
                };
                base.data = {
                    ...defaultAllOn,
                    ...(savedGroups[id] || {}),
                    permissions_group_id: id,
                    permissions_group_title: id === 'verified' ? 'Verified Permissions' : 'Users Permissions',
                    edit_mods: false,
                };
            } else {
                const r = roles.find((item) => String(item._id) === String(id));
                const saved = savedGroups[id] || {};
                const permObj = {};
                if (r && Array.isArray(r.permissions)) {
                    for (const p of r.permissions) permObj[p] = true;
                }
                base.data = {
                    ...permObj,
                    ...saved,
                    permissions_group_id: String(id),
                    permissions_group_title: saved.title || r?.description || r?.name || 'Custom Group',
                    user_group_id: String(id),
                    user_group_title: r?.description || r?.name || 'Custom Group',
                    edit_mods: false,
                };
            }
        }
        return base;
    }

function getUploadSizeOptions() {
    const options = {};
    for (const mb of [1, 2, 5, 10, 20, 50, 100, 200, 500]) {
        options[String(mb * 1024)] = `${mb} MB`;
    }
    for (const gb of [1, 2, 5, 10, 25]) {
        options[String(gb * 1048576)] = `${gb} GB`;
    }
    return options;
}

function getUploadSizeOption(value, allowUnlimited = false) {
    const numeric = Number(value);
    if (allowUnlimited && (!Number.isFinite(numeric) || numeric <= 0)) {
        return 0;
    }
    const keys = Object.keys(getUploadSizeOptions()).map((k) => Number(k));
    if (!Number.isFinite(numeric) || numeric <= 0) {
        return 102400; // 100 MB default matching PHP get_upload_size_option
    }
    for (const size of keys) {
        if (numeric <= size) return size;
    }
    return keys[keys.length - 1];
}

function clampOpacity(val, fallback = 0.5) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(1, Math.max(0, n));
}

function clampPercent(val, fallback = 50) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(100, Math.max(0, n));
}

    if (view === 'settings' && subView === 'ai') {
        const { buildAiProvidersTemplateData } = require('./aiProviders');
        const cfg = await PlatformConfig.findOne({ key: 'global' }).lean().catch(() => null);
        const sng = (cfg && cfg.sngineOptions && typeof cfg.sngineOptions === 'object') ? cfg.sngineOptions : {};
        base.ai_providers = buildAiProvidersTemplateData(sng);
        return base;
    }

    if (view === 'settings' && subView === 'uploads') {
        const uploadSizeOptions = getUploadSizeOptions();
        base.upload_size_options = uploadSizeOptions;
        base.upload_size_values = {
            max_daily_upload_size: getUploadSizeOption(system.max_daily_upload_size, true),
            max_photo_size: getUploadSizeOption(system.max_photo_size ?? 10240, false),
            max_cover_size: getUploadSizeOption(system.max_cover_size ?? 10240, false),
            max_avatar_size: getUploadSizeOption(system.max_avatar_size ?? 5120, false),
            max_video_size: getUploadSizeOption(system.max_video_size ?? 204800, false),
            max_audio_size: getUploadSizeOption(system.max_audio_size ?? 20480, false),
            max_file_size: getUploadSizeOption(system.max_file_size ?? 25600, false),
        };
        base.watermark_opacity_value = clampOpacity(system.watermark_opacity, 0.5);
        base.watermark_videos_opacity_value = clampOpacity(system.watermark_videos_opacity, 0.5);
        base.watermark_positions = {
            watermark_x: clampPercent(system.watermark_x, 95),
            watermark_y: clampPercent(system.watermark_y, 95),
            watermark_videos_x: clampPercent(system.watermark_videos_x, 50),
            watermark_videos_y: clampPercent(system.watermark_videos_y, 50),
        };
        return base;
    }

    if (view === 'stories') {
        if (subView === 'music') {
            const tracks = await MediaCatalog.find({ catalogType: 'story_music' }).lean();
            base.rows = tracks.map((t) => ({ music_id: String(t._id), title: t.title, artist: t.artist, source: t.source }));
            return base;
        }
        const stories = await Story.find().populate('authorId', 'firstName lastName username avatarUrl').sort({ createdAt: -1 }).limit(60).lean();
        base.rows = stories.map((s) => ({
            story_id: String(s._id),
            time: s.createdAt ? new Date(s.createdAt).toISOString().slice(0, 19).replace('T', ' ') : '',
            user_fullname: s.authorId ? `${s.authorId.firstName} ${s.authorId.lastName}`.trim() : 'Member',
            user_name: s.authorId?.username || '',
            user_picture: s.authorId?.avatarUrl || '/images/avatar/placeholder.jpg',
        }));
        return base;
    }

    if (view === 'tools') {
        base.cronjob_key = process.env.CRON_SECRET || 'grovia-cron-configured';
        return base;
    }

    if (view === 'updates') {
        base.rows = [{
            type: 'core',
            slug: 'grovia',
            name: 'Grovia Core (Node.js 22 + Express 5 + Nova 5.1 UI)',
            version: '5.1.0',
            latest: '5.1.0',
            status: 'up_to_date',
        }];
        return base;
    }

    return base;
}

module.exports = {
    getAdminDashboardContext,
    getAdminViewData,
    getAdminAttentionCounters,
    formatUserRow,
};
