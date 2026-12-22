'use strict';

const mongoose = require('mongoose');
const { decodeStickersInHtml } = require('./stickerService');
const {
    User,
    Post,
    Comment,
    Reaction,
    SavedPost,
    HiddenPost,
    Follow,
    Connection,
    Story,
    Album,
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
    MediaCatalog,
    SystemCatalog,
    ProPackage,
    MarketProduct,
    JobListing,
    CourseListing,
    FundingCampaign,
    OfferListing,
    Forum,
    Merit,
    Gift,
    LiveStream,
} = require('../models');

const FEELINGS = [
    { action: 'happy', text: 'Happy', icon: 'happy', placeholder: '' },
    { action: 'loved', text: 'Loved', icon: 'loved', placeholder: '' },
    { action: 'excited', text: 'Excited', icon: 'excited', placeholder: '' },
    { action: 'blessed', text: 'Blessed', icon: 'blessed', placeholder: '' },
    { action: 'grateful', text: 'Grateful', icon: 'grateful', placeholder: '' },
    { action: 'motivated', text: 'Motivated', icon: 'motivated', placeholder: '' },
    { action: 'proud', text: 'Proud', icon: 'proud', placeholder: '' },
    { action: 'celebrating', text: 'Celebrating', icon: 'celebrating', placeholder: '' },
    { action: 'strong', text: 'Strong', icon: 'strong', placeholder: '' },
    { action: 'sad', text: 'Sad', icon: 'sad', placeholder: '' },
    { action: 'tired', text: 'Tired', icon: 'tired', placeholder: '' },
];

const FEELING_TYPES = [
    { action: 'watching', text: 'Watching', icon: 'watching', placeholder: 'What are you watching?' },
    { action: 'playing', text: 'Playing', icon: 'playing', placeholder: 'What are you playing?' },
    { action: 'listening', text: 'Listening to', icon: 'listening', placeholder: 'What are you listening to?' },
    { action: 'reading', text: 'Reading', icon: 'reading', placeholder: 'What are you reading?' },
    { action: 'traveling', text: 'Traveling to', icon: 'traveling', placeholder: 'Where are you traveling?' },
    { action: 'attending', text: 'Attending', icon: 'attending', placeholder: 'What are you attending?' },
    { action: 'celebrating', text: 'Celebrating', icon: 'celebrating', placeholder: 'What are you celebrating?' },
];

const CORE_TTL_CACHE = new Map();

async function getCachedCoreData(key, ttlMs, loader) {
    const now = Date.now();
    const hit = CORE_TTL_CACHE.get(key);
    if (hit && hit.expiresAt > now) {
        return hit.value;
    }
    const val = await loader();
    CORE_TTL_CACHE.set(key, { value: val, expiresAt: now + ttlMs });
    return val;
}

function invalidateCoreCache(prefix = '') {
    if (!prefix) {
        CORE_TTL_CACHE.clear();
        return;
    }
    for (const k of CORE_TTL_CACHE.keys()) {
        if (k.startsWith(prefix)) CORE_TTL_CACHE.delete(k);
    }
}

const COUNTRY_BADGE_CATALOG = [
    ['Nigeria', 'NG', '🇳🇬'], ['Ghana', 'GH', '🇬🇭'], ['Kenya', 'KE', '🇰🇪'], ['South Africa', 'ZA', '🇿🇦'],
    ['Egypt', 'EG', '🇪🇬'], ['Morocco', 'MA', '🇲🇦'], ['Ethiopia', 'ET', '🇪🇹'], ['Tanzania', 'TZ', '🇹🇿'],
    ['Uganda', 'UG', '🇺🇬'], ['Rwanda', 'RW', '🇷🇼'], ['Senegal', 'SN', '🇸🇳'], ['Cameroon', 'CM', '🇨🇲'],
    ["Côte d'Ivoire", 'CI', '🇨🇮'], ['Ivory Coast', 'CI', '🇨🇮'], ['Algeria', 'DZ', '🇩🇿'], ['Tunisia', 'TN', '🇹🇳'],
    ['Zimbabwe', 'ZW', '🇿🇼'], ['Zambia', 'ZM', '🇿🇲'], ['Botswana', 'BW', '🇧🇼'], ['Namibia', 'NA', '🇳🇦'],
    ['Angola', 'AO', '🇦🇴'], ['Mozambique', 'MZ', '🇲🇿'], ['Benin', 'BJ', '🇧🇯'], ['Togo', 'TG', '🇹🇬'],
    ['Sierra Leone', 'SL', '🇸🇱'], ['Liberia', 'LR', '🇱🇷'], ['Gambia', 'GM', '🇬🇲'], ['Malawi', 'MW', '🇲🇼'],
    ['Mali', 'ML', '🇲🇱'], ['Niger', 'NE', '🇳🇪'], ['Sudan', 'SD', '🇸🇩'], ['Somalia', 'SO', '🇸🇴'],
    ['DR Congo', 'CD', '🇨🇩'], ['Congo', 'CG', '🇨🇬'], ['Gabon', 'GA', '🇬🇦'], ['Mauritius', 'MU', '🇲🇺'],
    ['United States', 'US', '🇺🇸'], ['USA', 'US', '🇺🇸'], ['United Kingdom', 'GB', '🇬🇧'], ['UK', 'GB', '🇬🇧'],
    ['Canada', 'CA', '🇨🇦'], ['France', 'FR', '🇫🇷'], ['Germany', 'DE', '🇩🇪'], ['Netherlands', 'NL', '🇳🇱'],
    ['Spain', 'ES', '🇪🇸'], ['Italy', 'IT', '🇮🇹'], ['Portugal', 'PT', '🇵🇹'], ['Ireland', 'IE', '🇮🇪'],
    ['United Arab Emirates', 'AE', '🇦🇪'], ['UAE', 'AE', '🇦🇪'], ['Saudi Arabia', 'SA', '🇸🇦'],
    ['India', 'IN', '🇮🇳'], ['China', 'CN', '🇨🇳'], ['Japan', 'JP', '🇯🇵'], ['South Korea', 'KR', '🇰🇷'],
    ['Australia', 'AU', '🇦🇺'], ['Brazil', 'BR', '🇧🇷'], ['Mexico', 'MX', '🇲🇽'], ['Jamaica', 'JM', '🇯🇲'],
    ['Trinidad and Tobago', 'TT', '🇹🇹'], ['Barbados', 'BB', '🇧🇧'],
];

const COUNTRY_BY_KEY = new Map();
for (const [name, code, flag] of COUNTRY_BADGE_CATALOG) {
    COUNTRY_BY_KEY.set(name.toLowerCase(), { name, code, flag });
    COUNTRY_BY_KEY.set(code.toLowerCase(), { name, code, flag });
}

function isoToFlagEmoji(isoCode) {
    const clean = String(isoCode || '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(clean)) return '🌍';
    return String.fromCodePoint(...[...clean].map((c) => 127397 + c.charCodeAt(0)));
}

function resolveCountryBadge(countryRaw, locationRaw = '') {
    const withUrl = (entry) => ({
        ...entry,
        flagUrl: `/images/flags/${/^[A-Z]{2}$/i.test(entry.code || '') ? String(entry.code).toLowerCase() : 'globe'}.svg`,
        label: `${entry.flag} ${entry.name}`,
    });
    const candidates = [String(countryRaw || '').trim(), String(locationRaw || '').trim()].filter(Boolean);
    for (const cand of candidates) {
        const direct = COUNTRY_BY_KEY.get(cand.toLowerCase());
        if (direct) return withUrl(direct);
        const parts = cand.split(',').map((s) => s.trim()).filter(Boolean).reverse();
        for (const p of parts) {
            const hit = COUNTRY_BY_KEY.get(p.toLowerCase());
            if (hit) return withUrl(hit);
        }
        for (const [name, code, flag] of COUNTRY_BADGE_CATALOG) {
            if (cand.toLowerCase().includes(name.toLowerCase())) {
                return withUrl({ name, code, flag });
            }
        }
    }
    if (countryRaw && typeof countryRaw === 'string' && countryRaw.trim() && !isOid(countryRaw.trim())) {
        const clean = countryRaw.trim();
        const isIso = /^[A-Z]{2}$/i.test(clean);
        const flag = isIso ? isoToFlagEmoji(clean) : '🌍';
        return withUrl({ name: clean, code: isIso ? clean.toUpperCase() : '', flag });
    }
    return withUrl({ name: 'Nigeria', code: 'NG', flag: '🇳🇬' });
}

function resolveUserBadges(u) {
    const obj = u && typeof u === 'object' ? u : {};
    const role = String(obj.role || 'user').toLowerCase();
    const isAdmin = role === 'super_admin' || role === 'admin';
    const isModerator = role === 'moderator';
    const isFounder = Boolean(obj.isFounder || isAdmin);
    const isPro = Boolean(obj.planTier === 'pro' || isAdmin);
    const isVerified = Boolean(obj.isVerifiedBadge || isAdmin);
    // Exact PHP v5.1 spam_user_status() rule: admins, moderators, verified, pro, and explicitly trusted accounts are Trusted
    const isTrusted = Boolean(
        obj.isTrusted
        || obj.spamStatus === 'trusted'
        || isAdmin
        || isModerator
        || isFounder
        || isVerified
        || isPro
    );
    const isEmailVerified = obj.emailVerified !== false;
    const spamStatus = (obj.spamStatus === 'spammer' || obj.spamStatus === 'suspected')
        ? obj.spamStatus
        : (isTrusted ? 'trusted' : (obj.spamStatus || 'regular'));
    const country = resolveCountryBadge(obj.country || obj.geo?.country || '', obj.location || '');
    const packageName = isPro ? (obj.packageName || (isAdmin ? 'Pro' : 'Grovia Pro')) : '';

    // Ordered from Highest Authority (Admin: rank 100, permanent, never expires) -> Verified -> Country Flag -> Founder -> Pro -> Trusted -> Email Verified
    const badges = [];
    if (isAdmin) {
        badges.push({
            key: 'admin',
            label: 'Administrator',
            svgIcon: 'admin_badge',
            icon: 'icon-[tabler--shield-check]',
            tone: 'badge-error',
            rank: 100,
            permanent: true,
            expiresAt: null,
            description: 'Grovia Platform Administrator',
        });
    } else if (isModerator) {
        badges.push({
            key: 'moderator',
            label: 'Moderator',
            svgIcon: 'moderator_badge',
            icon: 'icon-[tabler--shield-check]',
            tone: 'badge-secondary',
            rank: 85,
            permanent: false,
            description: 'Grovia Community Moderator',
        });
    }
    if (isVerified) {
        badges.push({
            key: 'verified',
            label: 'Verified User',
            svgIcon: 'verified_badge',
            icon: 'icon-[tabler--circle-check-filled]',
            tone: 'badge-info',
            rank: 80,
            description: 'Verified Account',
        });
    }
    badges.push({
        key: 'country',
        label: country.name,
        flag: country.flag,
        flagUrl: country.flagUrl,
        code: country.code,
        tone: 'badge-neutral',
        rank: 75,
        description: `Member from ${country.name}`,
    });
    if (isFounder) {
        badges.push({
            key: 'founder',
            label: 'Founding Member',
            svgIcon: 'founder_badge',
            icon: 'icon-[tabler--crown]',
            tone: 'badge-warning',
            rank: 70,
            description: 'Grovia Founding Member',
        });
    }
    if (isPro) {
        badges.push({
            key: 'pro',
            label: 'Pro Member',
            svgIcon: 'pro_badge',
            icon: 'icon-[tabler--bolt-filled]',
            tone: 'badge-primary',
            rank: 65,
            description: 'Grovia Pro Member',
        });
    }
    if (isTrusted) {
        badges.push({
            key: 'trusted',
            label: 'Trusted Member',
            svgIcon: 'trusted_badge',
            icon: 'icon-[tabler--rosette-discount-check-filled]',
            tone: 'badge-success',
            rank: 60,
            description: 'Trusted Community Member',
        });
    }
    if (isEmailVerified) {
        badges.push({
            key: 'email_verified',
            label: 'Email Verified',
            svgIcon: 'email_verified_badge',
            icon: 'icon-[tabler--mail-check]',
            tone: 'badge-info',
            rank: 50,
            description: 'Email Address Verified',
        });
    }

    return {
        isAdmin,
        isModerator,
        isFounder,
        isTrusted,
        isPro,
        isVerified,
        isEmailVerified,
        spamStatus,
        country,
        packageName,
        badges,
    };
}

function computeProfileCompletion(u) {
    if (!u || typeof u !== 'object') return 0;
    const wp = Array.isArray(u.workplaces) && u.workplaces[0] ? u.workplaces[0] : {};
    const ed = Array.isArray(u.educations) && u.educations[0] ? u.educations[0] : {};
    const checks = [
        Boolean(u.avatarUrl && !String(u.avatarUrl).includes('placeholder')),
        Boolean(u.coverUrl && !String(u.coverUrl).includes('blank')),
        Boolean(u.bio && String(u.bio).trim()),
        Boolean(u.birthday),
        Boolean(u.relationshipStatus),
        Boolean((u.designation || u.headline || wp.title) && wp.company),
        Boolean(u.location && u.hometown),
        Boolean(ed.school && ed.degree),
    ];
    const done = checks.filter(Boolean).length;
    return Math.round((done / checks.length) * 100);
}

function isOid(v) {
    return mongoose.Types.ObjectId.isValid(String(v || ''));
}

function fmtNumShort(n) {
    const v = Number(n) || 0;
    if (v >= 1e6) return `${(v / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
    if (v >= 1e3) return `${(v / 1e3).toFixed(1).replace(/\.0$/, '')}K`;
    return String(v);
}

function formatCountry(c, idx = 0) {
    const flag = c.icon || '';
    const name = c.name || 'Nigeria';
    return {
        country_id: String(c._id),
        country_code: c.code || '',
        country_name: name,
        country_name_native: name,
        country_flag: flag,
        country_name_with_flag: flag ? `${flag} ${name}` : name,
        phone_code: c.phoneCode || '',
        country_vat: Number(c.vatPercent || 0),
        country_order: c.order || idx + 1,
        default: Boolean(c.isDefault),
        enabled: c.enabled !== false,
    };
}

function formatGender(g, idx = 0) {
    return {
        gender_id: String(g._id),
        gender_code: g.code || String(g.name || '').toLowerCase(),
        gender_name: g.name || 'Other',
        gender_order: g.order || idx + 1,
    };
}

function formatCategory(c, idx = 0) {
    return {
        category_id: String(c._id),
        category_name: c.name || 'General',
        category_url: c.code || String(c.name || 'general').toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        category_description: c.description || '',
        category_image: c.image || '',
        category_parent_id: c.parentId ? String(c.parentId) : '0',
        category_order: c.order || idx + 1,
        sub_categories: null,
    };
}

function toSngineUser(u, opts = {}) {
    if (!u) return null;
    const fullName = [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username || 'Member';
    const uid = String(u._id);
    const onlineCutoff = Date.now() - 10 * 60 * 1000;
    const avatar = u.avatarUrl || '/images/avatar/placeholder.jpg';
    const cover = u.coverUrl || '/images/bg/01.jpg';
    const hasStory = Boolean(opts.storyUserSet && opts.storyUserSet.has(uid));
    const hasUnviewedStory = Boolean(opts.unviewedStorySet && opts.unviewedStorySet.has(uid));
    const followersCnt = Number(u.followersCount || 0);
    const followingCnt = Number(u.followingCount || 0);
    const friendsCnt = Number(u.connectionsCount || 0);
    const edu = (u.educations && u.educations[0]) || {};
    const work = (u.workplaces && u.workplaces[0]) || {};
    const b = resolveUserBadges(u);
    return {
        id: uid,
        user_id: uid,
        user_name: u.username,
        name: fullName,
        user_firstname: u.firstName || '',
        user_lastname: u.lastName || '',
        user_fullname: fullName,
        user_picture: avatar,
        user_picture_full: avatar,
        user_picture_default: avatar.includes('placeholder'),
        user_picture_id: uid,
        user_picture_lightbox: true,
        user_cover: cover,
        user_cover_full: cover,
        user_cover_default: !u.coverUrl || cover.includes('blank'),
        user_cover_id: uid,
        user_cover_position: '50% 50%',
        user_cover_lightbox: true,
        user_verified: b.isVerified,
        user_email_verified: b.isEmailVerified,
        user_subscribed: b.isPro,
        package_name: b.packageName,
        user_group: b.isAdmin ? 1 : (b.isModerator ? 2 : 3),
        user_is_admin: b.isAdmin,
        user_is_moderator: b.isModerator,
        user_is_founder: b.isFounder,
        user_trusted: b.isTrusted,
        user_spam_status: b.spamStatus,
        user_country: b.country.name,
        user_country_flag: b.country.flag,
        user_country_flag_url: b.country.flagUrl,
        user_country_code: b.country.code,
        user_country_badge: b.country,
        user_badges: b.badges,
        user_started: Boolean(u.userStarted),
        user_registered: u.createdAt ? new Date(u.createdAt).toISOString() : '',
        profile_completion: computeProfileCompletion(u),
        user_is_online: Boolean(u.lastActiveAt && new Date(u.lastActiveAt).getTime() >= onlineCutoff),
        user_biography: u.bio || '',
        user_work_title: u.designation || u.headline || work.title || '',
        user_work_place: work.company || '',
        user_work_url: work.url || '',
        user_edu_school: edu.school || '',
        user_edu_major: edu.degree || '',
        user_edu_class: edu.endYear || '',
        user_current_city: u.location || '',
        user_hometown: u.hometown || '',
        user_gender: u.gender || '',
        user_relationship: u.relationshipStatus || '',
        user_birthdate: u.privacyPrefs?.hideBirthday ? '' : (u.birthday ? new Date(u.birthday).toISOString().slice(0, 10) : ''),
        user_website: u.website || '',
        social_links: (() => {
            try {
                const { formatEntitySocialLinks } = require('../middleware/sngineContext');
                return formatEntitySocialLinks(u.socialLinks, opts.sngineOptions);
            } catch {
                return null;
            }
        })(),
        user_privacy_work: 'public',
        user_privacy_location: 'public',
        user_privacy_education: 'public',
        user_privacy_gender: 'public',
        user_privacy_relationship: 'public',
        user_privacy_birthdate: u.privacyPrefs?.hideBirthday ? 'me' : 'public',
        user_privacy_wall: 'public',
        user_privacy_chat: u.privacy?.whoCanMessage || 'public',
        user_privacy_gifts: 'public',
        user_privacy_poke: 'public',
        user_privacy_pages: 'public',
        user_privacy_groups: 'public',
        user_privacy_events: 'public',
        user_profile_locked: Boolean(u.isProfileLocked),
        profile_lock_active: Boolean(u.isProfileLocked),
        locked_to_me: false,
        user_tips_enabled: true,
        can_receive_tips: true,
        followers_count: followersCnt,
        followings_count: followingCnt,
        friends_count: friendsCnt,
        user_followers_count: followersCnt,
        user_following_count: followingCnt,
        user_friends_count: friendsCnt,
        user_posts_count: u.postsCount || 0,
        posts_count: u.postsCount || 0,
        i_follow: Boolean(opts.followingSet && opts.followingSet.has(uid)),
        follows_me: Boolean(opts.followersSet && opts.followersSet.has(uid)),
        we_friends: Boolean(opts.friendsSet && opts.friendsSet.has(uid)),
        i_request: Boolean(opts.sentReqSet && opts.sentReqSet.has(uid)),
        he_request: Boolean(opts.recvReqSet && opts.recvReqSet.has(uid)),
        connection: opts.friendsSet?.has(uid) ? 'remove' : (opts.sentReqSet?.has(uid) ? 'cancel' : (opts.recvReqSet?.has(uid) ? 'request' : 'add')),
        mutual_friends_count: 0,
        mutual_friends: [],
        has_story: hasStory,
        has_unviewed_story: hasUnviewedStory,
        stories: hasStory ? { active: true, seen: !hasUnviewedStory, highlights: null } : null,
    };
}

function buildAuthorBase(author, docId, createdAt, extra = {}, viewerId = null, isAdmin = false) {
    const auth = author && typeof author === 'object' ? author : null;
    const authIdStr = auth ? String(auth._id) : (author ? String(author) : '');
    const authName = auth ? ([auth.firstName, auth.lastName].filter(Boolean).join(' ') || auth.username) : 'Grovia Member';
    const canManage = Boolean(viewerId && (String(viewerId) === authIdStr || isAdmin));
    const b = resolveUserBadges(auth);
    return {
        post_id: String(docId),
        share_link: `/posts/${String(docId)}`,
        can_get_details: true,
        manage_post: canManage,
        can_edit_post: canManage,
        needs_payment: false,
        needs_subscription: false,
        needs_pro_package: false,
        needs_age_verification: false,
        user_type: 'user',
        user_id: authIdStr,
        author_id: authIdStr,
        post_author_id: authIdStr,
        post_author_name: authName,
        post_author_url: auth ? `/${auth.username}` : '/',
        post_author_picture: auth?.avatarUrl || '/images/avatar/placeholder.jpg',
        post_author_verified: b.isVerified,
        user_subscribed: b.isPro,
        package_name: b.packageName,
        post_author_admin: b.isAdmin,
        post_author_moderator: b.isModerator,
        post_author_founder: b.isFounder,
        post_author_trusted: b.isTrusted,
        post_author_country_flag: b.country.flag,
        post_author_country_code: b.country.code,
        post_author_country_name: b.country.name,
        time: createdAt ? new Date(createdAt).toISOString() : new Date().toISOString(),
        privacy: 'public',
        reactions: { like: 0, love: 0, haha: 0, yay: 0, wow: 0, sad: 0, angry: 0 },
        reactions_total_count: 0,
        reactions_total_count_formatted: '0',
        i_react: false,
        i_reaction: '',
        comments: 0,
        comments_count: 0,
        comments_formatted: '0',
        post_comments: [],
        shares: 0,
        shares_formatted: '0',
        views: 0,
        views_count: 0,
        views_formatted: '0',
        comments_disabled: false,
        i_save: false,
        tips_enabled: true,
        ...extra,
    };
}

function formatBlogAsSnginePost(b, viewerId = null, isAdmin = false) {
    const cat = String(b.category || 'General');
    const catSlug = encodeURIComponent(cat.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
    const bodyHtml = b.bodyHtml || b.body || b.excerpt || '';
    const snippet = b.excerpt || String(bodyHtml).replace(/<[^>]*>/g, '').trim().slice(0, 180);
    const cover = b.coverUrl || '/images/post/16by9/big/03.jpg';
    const realViews = Math.max(0, Number(b.viewsCount || b.views || 0));
    const tagsList = Array.isArray(b.tags) ? b.tags.map((t) => String(t).trim()).filter(Boolean) : [];
    const authorIdStr = b.authorId && b.authorId._id ? String(b.authorId._id) : String(b.authorId || '');
    const canManage = Boolean(isAdmin || (viewerId && authorIdStr && String(viewerId) === authorIdStr));
    return buildAuthorBase(b.authorId, b._id, b.createdAt, {
        post_type: 'article',
        text: snippet,
        text_plain: snippet,
        views: realViews,
        views_count: realViews,
        views_formatted: fmtNumShort(realViews),
        comments_disabled: false,
        can_edit_post: canManage,
        manage_post: canManage,
        blog: {
            article_id: String(b._id),
            title: b.title || 'Article',
            title_url: b.slug || String(b._id),
            cover,
            parsed_cover: cover,
            text: bodyHtml,
            parsed_text: bodyHtml,
            text_snippet: snippet,
            category_id: catSlug,
            category_url: catSlug,
            category_name: cat,
            tags: tagsList,
            parsed_tags: tagsList.length ? tagsList : null,
            views: realViews,
        },
    }, viewerId, isAdmin);
}

function formatJobAsSnginePost(j, viewerId = null, isAdmin = false) {
    const apps = Array.isArray(j.applications) ? j.applications : [];
    const qs = Array.isArray(j.questions) ? j.questions : [];
    const curCode = j.currency || 'NGN';
    const curSym = curCode === 'USD' ? '$' : '₦';
    return buildAuthorBase(j.authorId, j._id, j.createdAt, {
        post_type: 'job',
        text: j.description || '',
        text_plain: j.description || '',
        job: {
            job_id: String(j._id),
            title: j.title || 'Job Opening',
            location: j.location || 'Lagos, Nigeria',
            salary_minimum: Number(j.salaryMinimum || 0),
            salary_minimum_currency: { currency_id: curCode, symbol: curSym, code: curCode },
            salary_maximum: Number(j.salaryMaximum || 0),
            salary_maximum_currency: { currency_id: curCode, symbol: curSym, code: curCode },
            pay_salary_per: j.paySalaryPer || 'per_month',
            pay_salary_per_meta: String(j.paySalaryPer || 'per_month').replace(/_/g, ' '),
            type: j.jobType || 'full_time',
            type_meta: String(j.jobType || 'full_time').replace(/_/g, ' '),
            cover_image: j.coverImage || '/images/post/3by2/01.jpg',
            category_id: '',
            category_name: j.category || 'Technology',
            available: j.available !== false,
            candidates_count: apps.length,
            i_applied: Boolean(viewerId && apps.some((a) => String(a.userId) === String(viewerId))),
            question_1_type: qs[0]?.type || 'free_text',
            question_1_title: qs[0]?.title || '',
            question_1_choices: Array.isArray(qs[0]?.choices) ? qs[0].choices.join('\n') : '',
            question_2_type: qs[1]?.type || 'free_text',
            question_2_title: qs[1]?.title || '',
            question_2_choices: Array.isArray(qs[1]?.choices) ? qs[1].choices.join('\n') : '',
            question_3_type: qs[2]?.type || 'free_text',
            question_3_title: qs[2]?.title || '',
            question_3_choices: Array.isArray(qs[2]?.choices) ? qs[2].choices.join('\n') : '',
        },
    }, viewerId, isAdmin);
}

function formatCourseAsSnginePost(c, viewerId = null, isAdmin = false) {
    const apps = Array.isArray(c.applications) ? c.applications : [];
    const curCode = c.currency || 'NGN';
    const curSym = curCode === 'USD' ? '$' : '₦';
    return buildAuthorBase(c.authorId, c._id, c.createdAt, {
        post_type: 'course',
        text: c.description || '',
        text_plain: c.description || '',
        course: {
            course_id: String(c._id),
            title: c.title || 'Course',
            location: c.location || 'Online',
            fees: Number(c.fees || 0),
            fees_currency: { currency_id: curCode, symbol: curSym, code: curCode },
            start_date: c.startDate ? new Date(c.startDate).toISOString().slice(0, 16) : '',
            end_date: c.endDate ? new Date(c.endDate).toISOString().slice(0, 16) : '',
            cover_image: c.coverImage || '/images/events/01.jpg',
            category_id: '',
            category_name: c.category || 'Education',
            available: c.available !== false,
            candidates_count: apps.length,
            i_applied: Boolean(viewerId && apps.some((a) => String(a.userId) === String(viewerId))),
        },
    }, viewerId, isAdmin);
}

function formatFundingAsSnginePost(f, viewerId = null, isAdmin = false) {
    const goal = Math.max(1, Number(f.amount || 1));
    const raised = Number(f.raisedAmount || 0);
    const cat = String(f.category || 'Community Projects');
    const catSlug = encodeURIComponent(cat.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
    return buildAuthorBase(f.authorId, f._id, f.createdAt, {
        post_type: 'funding',
        text: f.description || '',
        text_plain: f.description || '',
        funding: {
            funding_id: String(f._id),
            title: f.title || 'Funding Campaign',
            amount: goal,
            raised_amount: raised,
            funding_completion: Math.min(100, Math.round((raised / goal) * 100)),
            total_donations: (f.donors || []).length,
            cover_image: f.coverImage || '/images/events/03.jpg',
            category_id: catSlug,
            category_url: catSlug,
            category_name: cat,
        },
    }, viewerId, isAdmin);
}

function formatOfferAsSnginePost(o, viewerId = null, isAdmin = false) {
    const discountPct = Number(o.discountPercent || 0);
    const metaTitle = discountPct > 0 ? `${discountPct}% Off — ${o.title}` : (o.title || 'Special Offer');
    return buildAuthorBase(o.authorId, o._id, o.createdAt, {
        post_type: 'offer',
        text: o.description || '',
        text_plain: o.description || '',
        offer: {
            offer_id: String(o._id),
            title: o.title || 'Special Offer',
            meta_title: metaTitle,
            thumbnail: o.thumbnail || '/images/events/04.jpg',
            discount_type: o.discountType || 'discount_percent',
            discount_percent: discountPct,
            discount_amount: Number(o.discountAmount || 0),
            buy_x: Number(o.buyX || 0),
            get_y: Number(o.getY || 0),
            spend_x: Number(o.spendX || 0),
            amount_y: Number(o.amountY || 0),
            price: Number(o.price || 0),
            end_date: o.endDate ? new Date(o.endDate).toISOString().slice(0, 10) : '',
            category_id: '',
            category_name: o.category || 'Student Discounts',
        },
    }, viewerId, isAdmin);
}

function formatProductAsSnginePost(p, viewerId = null, isAdmin = false) {
    const photos = (Array.isArray(p.photos) && p.photos.length ? p.photos : ['/images/post/4by3/01.jpg']).map((s, idx) => ({
        photo_id: `${p._id}_${idx}`,
        source: s,
    }));
    const price = Number(p.price || 0);
    const sym = p.currency === 'USD' ? '$' : '₦';
    return buildAuthorBase(p.sellerId, p._id, p.createdAt, {
        post_type: 'product',
        text: p.description || '',
        text_plain: p.description || '',
        photos,
        photos_num: photos.length,
        product: {
            product_id: String(p._id),
            name: p.name || 'Product',
            price,
            price_formatted: `${sym}${price.toLocaleString('en-US')}`,
            quantity: Number(p.quantity || 1),
            location: p.location || 'Lagos, Nigeria',
            status: p.condition === 'used' ? 'old' : 'new',
            sold: p.status === 'sold',
            is_digital: Boolean(p.isDigital),
            product_download_url: p.digitalUrl || '',
            product_file_source: p.digitalFile || '',
            available: p.status !== 'sold' && Number(p.quantity || 0) > 0,
            category_id: '',
            category_name: p.category || 'General',
            photos,
        },
    }, viewerId, isAdmin);
}

function toSngineComment(c, viewerId, stickers = null, reactionCtx = null) {
    const author = c.authorId && typeof c.authorId === 'object' ? c.authorId : null;
    const fullName = author ? ([author.firstName, author.lastName].filter(Boolean).join(' ') || author.username) : 'Member';
    const rawMedia = String(c.mediaUrl || '').trim();
    const isAudio = Boolean(rawMedia && /\.(mp3|ogg|wav|m4a|opus|aac)(\?|$)/i.test(rawMedia));
    const cid = String(c._id);
    const rxMap = (reactionCtx && reactionCtx.breakdown) || {
        like: Number(c.likesCount || 0),
        love: 0,
        haha: 0,
        yay: 0,
        wow: 0,
        sad: 0,
        angry: 0,
    };
    const totalRx = Math.max(
        Number(c.likesCount || 0),
        Object.values(rxMap).reduce((a, b) => a + (Number(b) || 0), 0)
    );
    const myRx = (reactionCtx && reactionCtx.myReaction) || '';
    const cb = resolveUserBadges(author);
    return {
        comment_id: cid,
        node_id: String(c.targetId || ''),
        node_type: c.targetType || 'post',
        user_id: author ? String(author._id) : String(c.authorId || ''),
        user_type: 'user',
        author_name: fullName,
        author_user_name: author?.username || '',
        author_url: author ? `/${author.username}` : '/',
        author_picture: author?.avatarUrl || '/images/avatar/placeholder.jpg',
        author_verified: cb.isVerified,
        user_subscribed: cb.isPro,
        package_name: cb.packageName,
        author_admin: cb.isAdmin,
        author_founder: cb.isFounder,
        author_trusted: cb.isTrusted,
        author_country_flag: cb.country.flag,
        author_country_code: cb.country.code,
        author_country_name: cb.country.name,
        text: decodeStickersInHtml(c.content || '', { stickers }),
        text_plain: c.content || '',
        image: (!isAudio && rawMedia) ? rawMedia : '',
        voice_note: isAudio ? rawMedia : '',
        gif: '',
        time: c.createdAt ? new Date(c.createdAt).toISOString() : new Date().toISOString(),
        reactions: rxMap,
        reactions_total_count: totalRx,
        reactions_total_count_formatted: fmtNumShort(totalRx),
        reaction_like_count: rxMap.like || 0,
        reaction_love_count: rxMap.love || 0,
        reaction_haha_count: rxMap.haha || 0,
        reaction_yay_count: rxMap.yay || 0,
        reaction_wow_count: rxMap.wow || 0,
        reaction_sad_count: rxMap.sad || 0,
        reaction_angry_count: rxMap.angry || 0,
        i_react: Boolean(myRx),
        i_reaction: myRx,
        replies: 0,
        edit_comment: Boolean(viewerId && author && String(author._id) === String(viewerId)),
        delete_comment: Boolean(viewerId && author && String(author._id) === String(viewerId)),
    };
}

function toSnginePost(p, ctx = {}) {
    const author = p.authorId && typeof p.authorId === 'object' ? p.authorId : null;
    const pid = String(p._id);
    const authorIdStr = author ? String(author._id) : String(p.authorId || '');
    const fullName = author ? ([author.firstName, author.lastName].filter(Boolean).join(' ') || author.username) : 'Grovia Member';
    const viewerId = ctx.viewerId ? String(ctx.viewerId) : null;
    const viewerLang = ctx.viewerLang || 'en';

    // Grovia EN <-> FR auto-translation metadata
    let displayText = p.content || '';
    let translatedFrom = '';
    if (p.translations && viewerLang === 'fr' && p.translations.fr && p.detectedLang === 'en') {
        displayText = p.translations.fr;
        translatedFrom = 'en';
    } else if (p.translations && viewerLang === 'en' && p.translations.en && p.detectedLang === 'fr') {
        displayText = p.translations.en;
        translatedFrom = 'fr';
    }

    const mediaList = Array.isArray(p.media) ? p.media : [];
    const photos = mediaList
        .filter((m) => !String(m.mimeType || '').startsWith('video/'))
        .map((m, idx) => ({
            photo_id: `${pid}_${idx}`,
            post_id: pid,
            source: m.url,
            blur: false,
        }));
    const firstVideo = mediaList.find((m) => String(m.mimeType || '').startsWith('video/'));

    let postType = p.type || '';
    if (postType === 'text') postType = '';
    else if (postType === 'live') postType = 'live';
    else if (postType === 'combo') postType = 'combo';
    else if (postType === 'album') postType = 'album';
    else if (postType === 'colored') postType = 'colored';
    else if (postType === 'rich_text') postType = 'rich_text';
    else if (postType === 'map') postType = 'map';
    else if (postType === 'photo' || (photos.length > 0 && !postType)) postType = 'photos';
    else if (postType === 'video' || (firstVideo && !['reel', 'combo', 'live'].includes(postType))) postType = p.type === 'reel' ? 'reel' : 'video';

    const myReaction = ctx.reactionMap ? ctx.reactionMap.get(pid) : null;
    const isSaved = ctx.savedSet ? ctx.savedSet.has(pid) : false;
    const postComments = (ctx.commentsMap && ctx.commentsMap.get(pid)) || [];

    const rb = p.reactionsBreakdown || {};
    const rbSum = (rb.like || 0) + (rb.love || 0) + (rb.haha || 0) + (rb.yay || 0) + (rb.wow || 0) + (rb.sad || 0) + (rb.angry || 0);
    const reactionsSummary = {
        like: rbSum > 0 ? (rb.like || 0) : (p.likesCount || 0),
        love: rb.love || 0,
        haha: rb.haha || 0,
        yay: rb.yay || 0,
        wow: rb.wow || 0,
        sad: rb.sad || 0,
        angry: rb.angry || 0,
    };
    const totalReactions = rbSum > 0 ? rbSum : (p.likesCount || 0);
    const fmtNum = (n) => {
        const v = Number(n) || 0;
        if (v >= 1e6) return `${(v / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
        if (v >= 1e3) return `${(v / 1e3).toFixed(1).replace(/\.0$/, '')}K`;
        return String(v);
    };
    const safeHtmlText = decodeStickersInHtml(displayText || '', {
        stickers: ctx.stickers || null,
        linkifyHashtags: true,
    });
    const translatedHint = translatedFrom
        ? `<div class="mt-1.5 text-xs text-base-content/50">${viewerLang === 'fr' ? (translatedFrom === 'en' ? 'Traduit de l’anglais' : '') : (translatedFrom === 'fr' ? 'Translated from French' : '')}</div>`
        : '';

    const hasStory = Boolean(ctx.storyUserSet && ctx.storyUserSet.has(authorIdStr));
    const hasUnviewedStory = Boolean(ctx.unviewedStorySet && ctx.unviewedStorySet.has(authorIdStr));
    const commentsTotal = Math.max(p.commentsCount || 0, postComments.length);
    const sharesTotal = p.sharesCount || 0;
    const viewsTotal = p.viewsCount || 0;
    const ab = resolveUserBadges(author);

    const out = {
        post_id: pid,
        share_link: `/posts/${pid}`,
        post_type: postType,
        can_get_details: true,
        needs_pro_package: false,
        needs_permission: false,
        needs_payment: false,
        user_id: authorIdStr,
        user_type: p.pageId ? 'page' : 'user',
        post_author_id: authorIdStr,
        post_author_name: p.sponsoredMeta?.sponsorName || fullName,
        post_author_url: author ? `/${author.username}` : '/',
        post_author_picture: p.sponsoredMeta?.sponsorLogoUrl || author?.avatarUrl || '/images/avatar/placeholder.jpg',
        post_author_verified: ab.isVerified,
        post_author_online: Boolean(author?.lastActiveAt && (Date.now() - new Date(author.lastActiveAt).getTime()) < 600000),
        user_subscribed: ab.isPro,
        package_name: ab.packageName,
        post_author_admin: ab.isAdmin,
        post_author_moderator: ab.isModerator,
        post_author_founder: ab.isFounder,
        post_author_trusted: ab.isTrusted,
        post_author_country_flag: ab.country.flag,
        post_author_country_code: ab.country.code,
        post_author_country_name: ab.country.name,
        i_follow_author: Boolean(!viewerId || viewerId === authorIdStr || (ctx.followingSet && ctx.followingSet.has(authorIdStr))),
        author_story: hasStory ? (hasUnviewedStory ? 'unseen' : 'seen') : '',
        text: postType === 'rich_text' && p.richTextHtml ? '' : (safeHtmlText + translatedHint),
        text_plain: p.content || '',
        translated_from: translatedFrom,
        time: p.createdAt ? new Date(p.createdAt).toISOString() : new Date().toISOString(),
        privacy: p.audience === 'only_me' ? 'me' : (p.audience || 'public'),
        location: p.locationCheckIn || p.geo?.label || '',
        location_latitude: p.geo?.lat ?? '',
        location_longitude: p.geo?.lng ?? '',
        feeling_action: p.feelingAction || (p.feelingActivity ? 'Feeling' : ''),
        feeling_value: p.feelingActivity || '',
        feeling_icon: (p.feelingActivity || '').toLowerCase(),
        colored_pattern: p.coloredPattern || null,
        rich_text: p.richTextHtml ? { parsed_text: p.richTextHtml, text: p.richTextHtml } : null,
        album: postType === 'album' ? { album_id: pid, title: p.albumTitle || 'Album', path: author ? author.username : '' } : null,
        is_anonymous: Boolean(p.isAnonymous),
        for_adult: Boolean(p.isAdult),
        tips_enabled: Boolean(p.tipsEnabled),
        for_subscriptions: Boolean(p.forSubscriptions),
        subscriptions_image: p.subscriptionsImage || '',
        is_paid: Boolean(p.isPaid),
        post_price: Number(p.paidPrice || 0),
        paid_text: p.paidText || '',
        paid_image: p.paidImage || '',
        is_pinned: Boolean(p.isPinned),
        boosted: Boolean(p.isBoosted || p.type === 'sponsored'),
        is_sponsored: p.type === 'sponsored',
        sponsored_meta: p.sponsoredMeta || null,
        photo_layout: p.photoLayout || 'classic',
        photos,
        photos_num: photos.length,
        video: firstVideo ? {
            video_id: pid,
            source: firstVideo.url,
            thumbnail: firstVideo.thumbUrl || '',
            views: viewsTotal,
            width: Number(p.videoWidth || 0) || 1280,
            height: Number(p.videoHeight || 0) || 720,
            category_name: (p.category && p.category !== 'general') ? p.category : '',
            category_id: '',
            category_url: (p.category && p.category !== 'general') ? p.category.toLowerCase().replace(/[^a-z0-9]+/g, '-') : '',
        } : null,
        reel: (postType === 'reel' && firstVideo) ? {
            reel_id: pid,
            source: firstVideo.url,
            thumbnail: firstVideo.thumbUrl || '',
            views: viewsTotal,
        } : null,
        poll: p.poll && p.poll.options && p.poll.options.length ? {
            poll_id: pid,
            votes: p.poll.options.reduce((s, o) => s + (o.votesCount || 0), 0),
            options: p.poll.options.map((o) => {
                const total = p.poll.options.reduce((s, x) => s + (x.votesCount || 0), 0) || 1;
                return {
                    option_id: String(o._id),
                    text: o.text,
                    votes: o.votesCount || 0,
                    percentage: Math.round(((o.votesCount || 0) / total) * 100),
                    checked: Boolean(viewerId && (p.poll.voters || []).some((v) => String(v.userId) === viewerId && String(v.optionId) === String(o._id))),
                };
            }),
        } : null,
        link: p.linkMeta && p.linkMeta.url ? {
            source_url: p.linkMeta.url,
            source_host: p.linkMeta.host || '',
            source_title: p.linkMeta.title || '',
            source_text: p.linkMeta.text || '',
            source_thumbnail: p.linkMeta.thumbnail || '',
        } : null,
        audio: p.audioMeta && p.audioMeta.url ? { audio_id: pid, source: p.audioMeta.url } : null,
        file: p.fileMeta && p.fileMeta.url ? { file_id: pid, source: p.fileMeta.url, name: p.fileMeta.name || 'Attachment', size: p.fileMeta.size || 0 } : null,
        reactions: reactionsSummary,
        reactions_total_count: totalReactions,
        reactions_total_count_formatted: fmtNum(totalReactions),
        i_react: Boolean(myReaction),
        i_reaction: myReaction || '',
        comments: commentsTotal,
        comments_formatted: fmtNum(commentsTotal),
        post_comments: postComments,
        shares: sharesTotal,
        shares_formatted: fmtNum(sharesTotal),
        views: viewsTotal,
        views_formatted: fmtNum(viewsTotal),
        comments_disabled: Boolean(p.commentsDisabled),
        i_save: isSaved,
        is_scheduled: Boolean(p.isScheduled),
        scheduled_date: p.scheduledAt ? new Date(p.scheduledAt).toISOString() : '',
        still_scheduled: Boolean(p.isScheduled && p.scheduledAt && new Date(p.scheduledAt) > new Date()),
        manage_post: Boolean(viewerId && (viewerId === authorIdStr || ctx.isAdmin)),
        author_id: authorIdStr,
        source: ctx.source || 'newsfeed',
        custom_fields: { basic: [] },
        origin: null,
    };

    if (p.repostOfId && typeof p.repostOfId === 'object' && p.repostOfId._id) {
        out.post_type = 'shared';
        out.origin = toSnginePost(p.repostOfId, { ...ctx, commentsMap: null });
    }

    if (postType === 'live') {
        const ls = ctx.liveStreamMap ? ctx.liveStreamMap.get(pid) : null;
        const rawThumb = (ls && ls.videoThumbnail && ls.videoThumbnail !== 'data:,')
            ? ls.videoThumbnail
            : ((photos[0] && photos[0].source && photos[0].source !== 'data:,')
                ? photos[0].source
                : '/images/events/01.jpg');
        const isEnded = ls ? !ls.isLive : !p.isLiveVideo;
        const recordedUrl = (firstVideo && firstVideo.url) || '';
        const catNameRaw = ls ? String(ls.categoryId || ls.category || '').trim() : '';
        const safeCatName = catNameRaw && !isOid(catNameRaw) ? catNameRaw : '';
        out.live = {
            live_id: ls ? String(ls._id) : pid,
            live_title: (ls && ls.title) || p.title || (p.content || '').split('\n')[0] || 'Live on Grovia',
            video_thumbnail: rawThumb,
            live_ended: isEnded,
            live_recorded: Boolean(isEnded && recordedUrl),
            live_viewers: ls ? Math.max(1, (ls.viewers || []).length) : 1,
            live_provider: 'webrtc',
            agora_channel_name: (ls && ls.channelName) || `grovia-live-${pid}`,
            agora_file: recordedUrl,
            video_url: recordedUrl,
            category_name: safeCatName,
        };
    }

    return out;
}

async function getViewerRelations(viewerId) {
    const empty = {
        followingSet: new Set(),
        followersSet: new Set(),
        friendsSet: new Set(),
        sentReqSet: new Set(),
        recvReqSet: new Set(),
        hiddenPostIds: [],
        savedSet: new Set(),
    };
    if (!viewerId || !isOid(viewerId)) return empty;

    const [following, followers, connections, hidden, saved] = await Promise.all([
        Follow.find({ followerId: viewerId, targetType: 'user' }).select('targetId').lean(),
        Follow.find({ targetType: 'user', targetId: viewerId }).select('followerId').lean(),
        Connection.find({ $or: [{ requesterId: viewerId }, { recipientId: viewerId }] }).lean(),
        HiddenPost.find({ userId: viewerId }).select('postId').lean(),
        SavedPost.find({ userId: viewerId }).select('postId').lean(),
    ]);

    for (const f of following) empty.followingSet.add(String(f.targetId));
    for (const f of followers) empty.followersSet.add(String(f.followerId));
    for (const c of connections) {
        const other = String(c.requesterId) === String(viewerId) ? String(c.recipientId) : String(c.requesterId);
        if (c.status === 'accepted') empty.friendsSet.add(other);
        else if (c.status === 'pending') {
            if (String(c.requesterId) === String(viewerId)) empty.sentReqSet.add(other);
            else empty.recvReqSet.add(other);
        }
    }
    empty.hiddenPostIds = hidden.map((h) => h.postId);
    for (const s of saved) empty.savedSet.add(String(s.postId));
    return empty;
}

/**
 * Fetch 24-hour active stories preserving Grovia's rules:
 * - Only active (< 24h) items
 * - Chronological order (oldest first, most recent last!)
 * - Video items carry previewUrl thumbnail
 * - Per-viewer blue vs grey seen ring state
 */
const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v)(\?|$)/i;

async function getActiveStories(viewerId) {
    const now = new Date();
    const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const docs = await Story.find({ $or: [{ updatedAt: { $gte: cutoff } }, { expiresAt: { $gte: now } }] })
        .populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge planTier')
        .sort({ updatedAt: -1 })
        .limit(40)
        .lean();

    const users = [];
    let mine = null;
    const storyUserSet = new Set();
    const unviewedStorySet = new Set();

    for (const doc of docs) {
        if (!doc.authorId) continue;
        const activeItems = (doc.items || [])
            .filter((it) => {
                if (it.isArchived) return false;
                if (it.expiresAt && new Date(it.expiresAt) < now) return false;
                if (it.createdAt && new Date(it.createdAt) < cutoff) return false;
                return true;
            })
            .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0)); // oldest -> recent last!
        if (!activeItems.length) continue;

        const uid = String(doc.authorId._id);
        storyUserSet.add(uid);
        const allSeen = viewerId
            ? activeItems.every((it) => (it.seenByUserIds || []).some((sid) => String(sid) === String(viewerId)))
            : false;
        if (!allSeen) unviewedStorySet.add(uid);

        const latest = activeItems[activeItems.length - 1];
        const fullName = [doc.authorId.firstName, doc.authorId.lastName].filter(Boolean).join(' ') || doc.authorId.username;
        const rawPreview = String(latest.previewUrl || latest.url || '').trim();
        const isVideo = latest.type === 'video' || VIDEO_EXT_RE.test(String(latest.url || ''));
        const isPreviewVideo = VIDEO_EXT_RE.test(rawPreview);
        const imagePreview = !isPreviewVideo ? rawPreview : '';
        const videoPreview = isVideo ? String(latest.url || rawPreview) : '';

        const entry = {
            story_id: String(doc._id),
            user_id: uid,
            user_name: doc.authorId.username,
            user_fullname: fullName,
            user_firstname: doc.authorId.firstName || fullName,
            user_picture: doc.authorId.avatarUrl || '/images/avatar/placeholder.jpg',
            user_verified: Boolean(doc.authorId.isVerifiedBadge || doc.authorId.planTier === 'pro'),
            photo: imagePreview,
            preview: imagePreview,
            video_preview: videoPreview,
            background: latest.background || (isVideo ? 'midnight' : 'aurora'),
            thumb_layers: latest.type === 'text' && Array.isArray(latest.layers) && latest.layers.length ? JSON.stringify(latest.layers) : '',
            thumb_drawing: latest.drawing || '',
            type: latest.type || 'photo',
            is_video: isVideo,
            seen: allSeen,
            unviewed: !allSeen,
            items_count: activeItems.length,
            items: activeItems.map((it) => ({
                item_id: String(it._id),
                type: it.type || 'photo',
                src: it.url,
                preview: !VIDEO_EXT_RE.test(String(it.previewUrl || it.url || '')) ? (it.previewUrl || it.url) : '',
                length: it.durationSec || 5,
                link: it.link || '',
                linkText: it.linkText || '',
                caption: it.caption || '',
                time: it.createdAt ? Math.floor(new Date(it.createdAt).getTime() / 1000) : Math.floor(Date.now() / 1000),
                views_count: Math.max((it.views || []).length, (it.seenByUserIds || []).length),
            })),
        };
        if (viewerId && uid === String(viewerId)) mine = entry;
        else users.push(entry);
    }

    return {
        stories: { mine, users, has_more: false },
        storyUserSet,
        unviewedStorySet,
    };
}

/**
 * Location-aware & recency-aware feed query matching Grovia's Facebook-style ranking + owner's latest post first.
 */
let lastScheduledPublishCheckAt = 0;

async function getNewsfeedPosts(req, opts = {}) {
    const viewerId = req.user ? String(req.user._id) : null;
    if (!req._viewerRelsPromise) req._viewerRelsPromise = getViewerRelations(viewerId);
    if (!req._activeStoriesPromise) req._activeStoriesPromise = getActiveStories(viewerId);
    const rels = await req._viewerRelsPromise;
    const limit = Math.min(Number(opts.limit || 15), 40);
    const offset = Math.max(Number(opts.offset || 0), 0);
    const view = opts.view || 'newsfeed';

    // Throttled non-blocking auto-publish for scheduled posts (avoids a blocking write on every feed load)
    const nowMs = Date.now();
    if (nowMs - lastScheduledPublishCheckAt > 60_000) {
        lastScheduledPublishCheckAt = nowMs;
        Post.updateMany(
            { isScheduled: true, scheduledAt: { $ne: null, $lte: new Date() } },
            { $set: { isScheduled: false } }
        ).catch(() => {});
    }

    const filter = { isHiddenByMod: { $ne: true }, isPending: { $ne: true } };
    if (view !== 'scheduled') {
        filter.isScheduled = { $ne: true };
    }
    if (rels.hiddenPostIds.length) filter._id = { $nin: rels.hiddenPostIds };
    if (opts.authorId && isOid(opts.authorId)) filter.authorId = opts.authorId;
    if (opts.pageId && isOid(opts.pageId)) filter.pageId = opts.pageId;
    if (opts.groupId && isOid(opts.groupId)) filter.groupId = opts.groupId;
    if (opts.eventId && isOid(opts.eventId)) filter.eventId = opts.eventId;
    if (opts.filterType && opts.filterType !== 'all') {
        const ft = String(opts.filterType).toLowerCase();
        if (ft === 'photos' || ft === 'photo') filter.type = { $in: ['photos', 'photo'] };
        else if (ft === 'video' || ft === 'videos') filter.$and = [...(filter.$and || []), { $or: [{ type: 'video' }, { 'media.mimeType': /^video\//i }] }];
        else if (ft === 'reel' || ft === 'reels') filter.type = 'reel';
        else filter.type = ft;
    }
    if (opts.country && String(opts.country).toLowerCase() !== 'all') {
        let countryName = String(opts.country).trim();
        if (isOid(countryName)) {
            const cDoc = await SystemCatalog.findById(countryName).select('name').lean().catch(() => null);
            if (cDoc && cDoc.name) countryName = cDoc.name;
        }
        if (countryName && countryName.toLowerCase() !== 'all') {
            const cRe = new RegExp(countryName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            const matchingUsers = await User.find({
                $or: [{ country: cRe }, { 'geo.country': cRe }, { location: cRe }],
            }).select('_id').limit(300).lean().catch(() => []);
            const authorIds = matchingUsers.map((u) => u._id);
            filter.$and = [
                ...(filter.$and || []),
                {
                    $or: [
                        { 'geo.country': cRe },
                        { locationCheckIn: cRe },
                        ...(authorIds.length ? [{ authorId: { $in: authorIds } }] : []),
                    ],
                },
            ];
        }
    }
    if (opts.hashtag) filter.hashtags = String(opts.hashtag).toLowerCase().replace(/^#/, '');

    if (view === 'saved' && viewerId) {
        filter._id = { $in: [...rels.savedSet].filter(isOid) };
    } else if (view === 'scheduled' && viewerId) {
        filter.authorId = viewerId;
        filter.isScheduled = true;
    } else if (view === 'boosted_posts') {
        filter.$or = [{ isBoosted: true }, { type: 'sponsored' }];
    } else if (view === 'watch') {
        filter.$or = [{ type: 'video' }, { 'media.mimeType': /^video\//i }];
    } else if (view === 'reels') {
        filter.$or = [{ type: 'reel' }, { type: 'video' }];
    }

    const sort = view === 'scheduled'
        ? { scheduledAt: 1, createdAt: -1 }
        : (view === 'popular' ? { engagementScore: -1, likesCount: -1, createdAt: -1 } : { createdAt: -1 });
    const AUTHOR_SELECT = 'firstName lastName username avatarUrl isVerifiedBadge planTier role isFounder isTrusted spamStatus country geo.country location emailVerified lastActiveAt';
    const [rawPosts, activeStoriesMeta] = await Promise.all([
        Post.find(filter)
            .populate('authorId', AUTHOR_SELECT)
            .populate({
                path: 'repostOfId',
                populate: { path: 'authorId', select: AUTHOR_SELECT },
            })
            .sort(sort)
            .skip(offset)
            .limit(limit)
            .lean(),
        req._activeStoriesPromise || getActiveStories(viewerId),
    ]);

    // Soft location-aware boost for Facebook-like relevance (never drops posts, just gently elevates local match when city matches)
    const viewerCity = (req.viewerGeo?.city || req.user?.geo?.city || '').toLowerCase();
    let ordered = rawPosts;
    if (view === 'newsfeed' && viewerCity && offset === 0) {
        const nowMs = Date.now();
        ordered = [...rawPosts].sort((a, b) => {
            const aMineFresh = viewerId && String(a.authorId?._id) === viewerId && (nowMs - new Date(a.createdAt).getTime()) < 120000;
            const bMineFresh = viewerId && String(b.authorId?._id) === viewerId && (nowMs - new Date(b.createdAt).getTime()) < 120000;
            if (aMineFresh !== bMineFresh) return aMineFresh ? -1 : 1;
            const aLocal = String(a.locationCheckIn || a.geo?.city || '').toLowerCase().includes(viewerCity) ? 1 : 0;
            const bLocal = String(b.locationCheckIn || b.geo?.city || '').toLowerCase().includes(viewerCity) ? 1 : 0;
            const aScore = new Date(a.createdAt).getTime() + aLocal * 3600000;
            const bScore = new Date(b.createdAt).getTime() + bLocal * 3600000;
            return bScore - aScore;
        });
    }

    // Interleave sponsored posts so ads never stack back-to-back without dropping any post
    const organic = ordered.filter((p) => p.type !== 'sponsored');
    const sponsored = ordered.filter((p) => p.type === 'sponsored');
    const interleaved = [];
    let sIdx = 0;
    for (let i = 0; i < organic.length; i += 1) {
        interleaved.push(organic[i]);
        if ((i + 1) % 5 === 0 && sIdx < sponsored.length) {
            interleaved.push(sponsored[sIdx++]);
        }
    }
    while (sIdx < sponsored.length) interleaved.push(sponsored[sIdx++]);
    const finalDocs = interleaved;
    const postIds = finalDocs.map((p) => p._id);

    const livePostIds = finalDocs.filter((p) => p.type === 'live').map((p) => p._id);
    const listingRefGroups = { product: [], job: [], course: [], funding: [], offer: [], article: [] };
    for (const p of finalDocs) {
        if (p.listingRef && p.listingRef.kind && p.listingRef.refId && listingRefGroups[p.listingRef.kind]) {
            listingRefGroups[p.listingRef.kind].push(p.listingRef.refId);
        }
    }

    const [
        myReactions,
        recentComments,
        liveStreamDocs,
        refProducts,
        refJobs,
        refCourses,
        refFundings,
        refOffers,
        refBlogs,
    ] = await Promise.all([
        viewerId
            ? Reaction.find({ userId: viewerId, targetType: 'post', targetId: { $in: postIds } }).lean()
            : Promise.resolve([]),
        Comment.find({ targetType: 'post', targetId: { $in: postIds }, parentCommentId: null })
            .populate('authorId', AUTHOR_SELECT)
            .sort({ createdAt: -1 })
            .limit(postIds.length * 3)
            .lean(),
        livePostIds.length
            ? LiveStream.find({ postId: { $in: livePostIds } }).lean().catch(() => [])
            : Promise.resolve([]),
        listingRefGroups.product.length ? MarketProduct.find({ _id: { $in: listingRefGroups.product } }).populate('sellerId', AUTHOR_SELECT).lean().catch(() => []) : Promise.resolve([]),
        listingRefGroups.job.length ? JobListing.find({ _id: { $in: listingRefGroups.job } }).populate('authorId', AUTHOR_SELECT).lean().catch(() => []) : Promise.resolve([]),
        listingRefGroups.course.length ? CourseListing.find({ _id: { $in: listingRefGroups.course } }).populate('authorId', AUTHOR_SELECT).lean().catch(() => []) : Promise.resolve([]),
        listingRefGroups.funding.length ? FundingCampaign.find({ _id: { $in: listingRefGroups.funding } }).populate('authorId', AUTHOR_SELECT).lean().catch(() => []) : Promise.resolve([]),
        listingRefGroups.offer.length ? OfferListing.find({ _id: { $in: listingRefGroups.offer } }).populate('authorId', AUTHOR_SELECT).lean().catch(() => []) : Promise.resolve([]),
        listingRefGroups.article.length ? BlogPost.find({ _id: { $in: listingRefGroups.article } }).populate('authorId', AUTHOR_SELECT).lean().catch(() => []) : Promise.resolve([]),
    ]);

    const liveStreamMap = new Map(liveStreamDocs.map((ls) => [String(ls.postId), ls]));
    const listingMaps = {
        product: new Map(refProducts.map((d) => [String(d._id), d])),
        job: new Map(refJobs.map((d) => [String(d._id), d])),
        course: new Map(refCourses.map((d) => [String(d._id), d])),
        funding: new Map(refFundings.map((d) => [String(d._id), d])),
        offer: new Map(refOffers.map((d) => [String(d._id), d])),
        article: new Map(refBlogs.map((d) => [String(d._id), d])),
    };

    const reactionMap = new Map(myReactions.map((r) => [String(r.targetId), r.type || 'like']));
    const commentsMap = new Map();
    for (const c of recentComments) {
        const k = String(c.targetId);
        if (!commentsMap.has(k)) commentsMap.set(k, []);
        if (commentsMap.get(k).length < 3) commentsMap.get(k).push(toSngineComment(c, viewerId));
    }

    const isAdmin = Boolean(req.user && ['admin', 'super_admin', 'moderator'].includes(req.user.role));
    return finalDocs.map((p) => {
        if (p.listingRef && p.listingRef.kind && p.listingRef.refId) {
            const k = p.listingRef.kind;
            const refDoc = listingMaps[k] ? listingMaps[k].get(String(p.listingRef.refId)) : null;
            if (refDoc) {
                const fmtFn = {
                    product: formatProductAsSnginePost,
                    job: formatJobAsSnginePost,
                    course: formatCourseAsSnginePost,
                    funding: formatFundingAsSnginePost,
                    offer: formatOfferAsSnginePost,
                    article: formatBlogAsSnginePost,
                }[k];
                if (fmtFn) return fmtFn(refDoc, viewerId, isAdmin);
            }
        }
        return toSnginePost(p, {
            viewerId,
            viewerLang: req.viewerLang || 'en',
            reactionMap,
            savedSet: rels.savedSet,
            followingSet: rels.followingSet,
            storyUserSet: activeStoriesMeta.storyUserSet,
            unviewedStorySet: activeStoriesMeta.unviewedStorySet,
            commentsMap,
            liveStreamMap,
            isAdmin,
            source: view,
        });
    });
}

async function getNewsfeedSidebarContext(req) {
    const viewerId = req.user ? String(req.user._id) : null;
    const USER_CARD_SELECT = 'firstName lastName username avatarUrl coverUrl isVerifiedBadge planTier role isFounder isTrusted spamStatus country geo.country location designation headline workplaces educations followersCount followingCount connectionsCount lastActiveAt birthday createdAt';

    // Run viewer-specific queries & cached shared right-sidebar widgets in parallel for near-instant sidebar rendering!
    const [rels, activeStoriesRes, sharedSidebar] = await Promise.all([
        req._viewerRelsPromise || getViewerRelations(viewerId),
        req._activeStoriesPromise || getActiveStories(viewerId),
        getCachedCoreData('newsfeed:shared_sidebar', 45000, async () => {
            const [
                peopleDocs,
                proDocs,
                pagesDocs,
                groupsDocs,
                eventsDocs,
                blogsDocs,
                adsDocs,
                coloredPatterns,
                videoCats,
                hashtagPosts,
                birthdayCandidates,
                recentMerits,
            ] = await Promise.all([
                User.find({ status: 'active' }).select(USER_CARD_SELECT).sort({ followersCount: -1, createdAt: -1 }).limit(14).lean(),
                User.find({ $or: [{ planTier: 'pro' }, { role: { $in: ['admin', 'super_admin'] } }], status: 'active' }).select(USER_CARD_SELECT).limit(8).lean(),
                Page.find().select('displayName pageName name slug avatarUrl coverUrl about description followersCount isVerified').sort({ followersCount: -1 }).limit(6).lean(),
                Group.find().select('name slug avatarUrl coverUrl description about membersCount privacy creatorId').sort({ membersCount: -1 }).limit(6).lean(),
                Event.find().select('title coverUrl startAt startDate isOnline location description interestedCount goingCount').sort({ startAt: 1 }).limit(6).lean(),
                BlogPost.find().select('title slug excerpt coverUrl category tags viewsCount authorId createdAt').populate('authorId', USER_CARD_SELECT).sort({ createdAt: -1 }).limit(6).lean(),
                AdCampaign.find({ status: { $in: ['approved', 'active'] } }).select('advertiserId biddingType title sponsorName content footerNote ctaUrl imageUrl placement').sort({ createdAt: -1 }).limit(4).lean(),
                MediaCatalog.find({ catalogType: 'colored_pattern', active: true }).sort({ order: 1 }).lean(),
                SystemCatalog.find({ catalogType: 'category', domain: 'videos' }).sort({ order: 1 }).lean(),
                Post.find({ hashtags: { $exists: true, $ne: [] } }).select('hashtags').sort({ createdAt: -1 }).limit(80).lean(),
                User.find({ status: 'active', birthday: { $ne: null }, 'privacyPrefs.hideBirthday': { $ne: true } }).select('firstName lastName username avatarUrl birthday country geo.country role isFounder isTrusted isVerifiedBadge planTier').limit(40).lean(),
                Merit.find().populate('recipientIds', USER_CARD_SELECT).sort({ createdAt: -1 }).limit(40).lean().catch(() => []),
            ]);
            return {
                peopleDocs,
                proDocs,
                pagesDocs,
                groupsDocs,
                eventsDocs,
                blogsDocs,
                adsDocs,
                coloredPatterns,
                videoCats,
                hashtagPosts,
                birthdayCandidates,
                recentMerits,
            };
        }),
    ]);

    const { stories, storyUserSet, unviewedStorySet } = activeStoriesRes;
    const {
        peopleDocs,
        proDocs,
        pagesDocs,
        groupsDocs,
        eventsDocs,
        blogsDocs,
        adsDocs,
        coloredPatterns,
        videoCats,
        hashtagPosts,
        birthdayCandidates,
        recentMerits,
    } = sharedSidebar;

    const nonEmptyOrNull = (arr) => (Array.isArray(arr) && arr.length > 0 ? arr : null);

    // Trending hashtags aggregation
    const tagCounts = {};
    for (const p of hashtagPosts) {
        for (const h of p.hashtags || []) {
            const clean = String(h || '').replace(/^#/, '').trim();
            if (clean) tagCounts[clean] = (tagCounts[clean] || 0) + 1;
        }
    }
    const trendingHashtagsList = Object.entries(tagCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([tag, count]) => ({ hashtag: tag, frequency: count }));

    // Top merits users widget
    const meritTally = new Map();
    for (const m of recentMerits || []) {
        for (const rec of (m.recipientIds || [])) {
            if (!rec || !rec._id) continue;
            const rid = String(rec._id);
            const cur = meritTally.get(rid) || { user: rec, count: 0, category: m.category || 'Community' };
            cur.count += 1;
            meritTally.set(rid, cur);
        }
    }
    const topMeritsUsers = [...meritTally.values()]
        .sort((a, b) => b.count - a.count)
        .slice(0, 5)
        .map((entry) => ({
            top_user: { ...toSngineUser(entry.user), count: entry.count },
            category: { category_name: entry.category, category_image: '/nova/images/svg/modules/merits.svg' },
        }));

    // Real birthdays today
    const nowDate = new Date();
    const todayM = nowDate.getMonth();
    const todayD = nowDate.getDate();
    const relOpts = { ...rels, storyUserSet, unviewedStorySet };
    const birthdaysTodayList = birthdayCandidates
        .filter((u) => {
            const b = new Date(u.birthday);
            return !Number.isNaN(b.getTime()) && b.getMonth() === todayM && b.getDate() === todayD && String(u._id) !== viewerId;
        })
        .map((u) => toSngineUser(u, relOpts));

    const formattedPages = pagesDocs.map((p) => {
        const title = p.displayName || p.pageName || p.name || 'Page';
        return {
            page_id: String(p._id),
            page_name: p.slug,
            page_title: title,
            page_picture: p.avatarUrl || '/nova/images/blank/blank_page.png',
            page_cover: p.coverUrl || '',
            page_description: p.about || p.description || '',
            page_likes: p.followersCount || 0,
            page_verified: Boolean(p.isVerified),
            i_like: false,
        };
    });

    const formattedGroups = groupsDocs.map((g) => ({
        group_id: String(g._id),
        group_name: g.slug,
        group_title: g.name || 'Group',
        group_picture: g.avatarUrl || '/nova/images/blank/blank_group.png',
        group_cover: g.coverUrl || '',
        group_description: g.description || g.about || '',
        group_members: g.membersCount || 0,
        group_privacy: g.privacy || 'public',
        group_admin: g.creatorId ? String(g.creatorId) : '',
        i_joined: false,
    }));

    const formattedEvents = eventsDocs.map((e) => ({
        event_id: String(e._id),
        event_title: e.title,
        event_picture: e.coverUrl || '/images/events/01.jpg',
        event_cover: e.coverUrl || '/images/events/01.jpg',
        event_start_date: e.startAt ? new Date(e.startAt).toISOString() : (e.startDate || new Date().toISOString()),
        event_is_online: Boolean(e.isOnline || /online/i.test(String(e.location || ''))),
        event_location: e.location || 'Lagos, Nigeria',
        event_description: e.description || '',
        event_interested: e.interestedCount || 0,
        event_going: e.goingCount || 0,
        i_joined: { is_interested: false },
    }));

    const formattedBlogs = blogsDocs.map((b) => formatBlogAsSnginePost(b));

    const formattedAds = adsDocs.map((a) => ({
        campaign_id: String(a._id),
        campaign_user_id: a.advertiserId ? String(a.advertiserId) : '',
        campaign_bidding: a.biddingType || 'click',
        ads_type: 'sidebar',
        ads_title: a.title || a.sponsorName || 'Sponsored',
        ads_description: a.content || a.footerNote || '',
        ads_url: a.ctaUrl || '/ads',
        ads_image: a.imageUrl || '/images/post/3by2/02.jpg',
    }));

    const newPeopleList = peopleDocs
        .filter((u) => !viewerId || String(u._id) !== viewerId)
        .slice(0, 12)
        .map((u) => toSngineUser(u, relOpts));
    const proMembersList = proDocs.map((u) => toSngineUser(u, relOpts));

    return {
        stories,
        feelings: FEELINGS,
        feelings_types: FEELING_TYPES,
        colored_patterns: coloredPatterns.map((c) => ({
            pattern_id: String(c._id),
            type: c.patternType,
            background_color_1: c.backgroundColor1,
            background_color_2: c.backgroundColor2,
            background_image: c.image,
            text_color: c.textColor,
        })),
        videos_categories: videoCats.map((c) => ({ category_id: String(c._id), category_name: c.name })),
        new_people: nonEmptyOrNull(newPeopleList),
        pro_members: nonEmptyOrNull(proMembersList),
        promoted_pages: nonEmptyOrNull(formattedPages),
        new_pages: nonEmptyOrNull(formattedPages),
        promoted_groups: nonEmptyOrNull(formattedGroups),
        new_groups: nonEmptyOrNull(formattedGroups),
        promoted_events: nonEmptyOrNull(formattedEvents),
        new_events: nonEmptyOrNull(formattedEvents),
        latest_blogs: nonEmptyOrNull(formattedBlogs),
        ads_campaigns: nonEmptyOrNull(formattedAds),
        trending_hashtags: nonEmptyOrNull(trendingHashtagsList),
        birthdays_today: nonEmptyOrNull(birthdaysTodayList),
        boosted_posts: null,
        boosted_pages: null,
        boosted_groups: null,
        boosted_events: null,
        newsfeed_widgets: null,
        top_merits_users: nonEmptyOrNull(topMeritsUsers),
    };
}

module.exports = {
    FEELINGS,
    FEELING_TYPES,
    getCachedCoreData,
    invalidateCoreCache,
    resolveCountryBadge,
    resolveUserBadges,
    computeProfileCompletion,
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
    getViewerRelations,
    getActiveStories,
    getNewsfeedPosts,
    getNewsfeedSidebarContext,
};
