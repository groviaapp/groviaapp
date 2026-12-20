const { isDbConnected } = require('../config/db');
const env = require('../config/env');
const { User, Role, SessionActivity, PlatformConfig } = require('../models');
const { can, hasMinRole, resolveEffectivePermissions } = require('../config/permissions');
const { ensureCsrfToken } = require('./csrf');
const {
    sanitizePlain,
    timeAgo,
    formatLocalDateTime,
    formatCompactNumber,
} = require('../utils/text');
const {
    resolveViewerGeo,
    resolveViewerTimeZone,
    isViewerInNigeria,
} = require('../services/locationService');
const { normalizeLanguage, createTranslator } = require('../config/i18n');

let roleCache = { map: null, loadedAt: 0 };
let configCache = { doc: null, loadedAt: 0 };
const authUserCache = new Map();
const AUTH_CACHE_TTL_MS = 20000;

function invalidateAuthCache(userId) {
    if (!userId) {
        authUserCache.clear();
        return;
    }
    const prefix = `${String(userId)}:`;
    for (const key of authUserCache.keys()) {
        if (key.startsWith(prefix)) authUserCache.delete(key);
    }
}

async function getRoleDefinitionsMap() {
    if (!isDbConnected()) return null;
    if (roleCache.map && Date.now() - roleCache.loadedAt < 300_000) {
        return roleCache.map;
    }
    const roles = await Role.find({}).lean();
    const map = new Map();
    for (const r of roles) {
        map.set(r.name, r.permissions || []);
    }
    roleCache = { map, loadedAt: Date.now() };
    return map;
}

function invalidateRoleCache() {
    roleCache = { map: null, loadedAt: 0 };
}

const DEFAULT_CATEGORIES = {
    event: ['Technology', 'Business', 'Music & Arts', 'Education', 'Spa & Wellness', 'Gaming', 'Comedy', 'Sports', 'Food & Drink'],
    group: ['General', 'Technology', 'Education', 'Design & UI', 'Business & Startups', 'Health & Wellness', 'Entertainment', 'Sports'],
    page: ['Technology', 'Comedy', 'Education', 'Entertainment', 'Hotel', 'Travel', 'Business', 'Design & UI', 'News & Media'],
    blog: ['Technology', 'Lifestyle', 'Community', 'Design & UI', 'Business', 'News'],
};

function normalizeCategories(raw) {
    const src = raw || {};
    return {
        event: Array.isArray(src.event) && src.event.length ? src.event : DEFAULT_CATEGORIES.event,
        group: Array.isArray(src.group) && src.group.length ? src.group : DEFAULT_CATEGORIES.group,
        page: Array.isArray(src.page) && src.page.length ? src.page : DEFAULT_CATEGORIES.page,
        blog: Array.isArray(src.blog) && src.blog.length ? src.blog : DEFAULT_CATEGORIES.blog,
    };
}

async function getPlatformConfig() {
    if (!isDbConnected()) {
        return {
            maintenanceMode: false,
            maintenanceMessage: 'Hang on! We are under maintenance!',
            registrationOpen: true,
            readOnlyMode: false,
            allowUnfollowAdmin: false,
            showLandingPage: false,
            showAppDownloadPage: false,
            maxUploadMb: 25,
            maxVideoUploadMb: 200,
            chatSettings: { allowOtherFileTypes: false, maxChatFileMb: 5 },
            bannedKeywords: [],
            feedWeights: { affinityWeight: 1.5, engagementWeight: 1.2, gravityDecay: 1.4, sponsoredFrequency: 6 },
            categories: DEFAULT_CATEGORIES,
            activeBroadcast: { active: false, message: '', level: 'info' },
        };
    }
    if (configCache.doc && Date.now() - configCache.loadedAt < 60_000) {
        return configCache.doc;
    }
    let cfg = await PlatformConfig.findOne({ key: 'global' }).lean();
    if (!cfg) {
        cfg = await PlatformConfig.create({ key: 'global' });
        cfg = cfg.toObject();
    }
    cfg.categories = normalizeCategories(cfg.categories);
    configCache = { doc: cfg, loadedAt: Date.now() };
    return cfg;
}

function invalidateConfigCache() {
    configCache = { doc: null, loadedAt: 0 };
}

async function attachUser(req, res, next) {
    try {
        const csrfToken = ensureCsrfToken(req);
        const [roleMap, platformConfig] = await Promise.all([
            getRoleDefinitionsMap(),
            getPlatformConfig(),
        ]);

        req.roleDefinitionsMap = roleMap;
        req.platformConfig = platformConfig;

        res.locals.csrfToken = csrfToken;
        res.locals.platformConfig = platformConfig;
        res.locals.platformCategories = normalizeCategories(platformConfig?.categories);
        res.locals.chatUploadConfig = {
            allowOtherFileTypes: Boolean(platformConfig?.chatSettings?.allowOtherFileTypes),
            maxChatFileMb: Math.max(1, Math.min(50, Number(platformConfig?.chatSettings?.maxChatFileMb) || 5)),
        };
        res.locals.currentPath = req.path;
        res.locals.currentYear = new Date().getFullYear();
        res.locals.formatCompact = formatCompactNumber;
        res.locals.isVerifiedUser = (u) => Boolean(u && (u.isVerifiedBadge || u.planTier === 'pro'));
        res.locals.pusherPublicConfig = {
            enabled: env.flags.hasPusher,
            key: env.pusher.key,
            cluster: env.pusher.cluster,
        };
        const guestLang = normalizeLanguage(req.cookies?.social_lang || 'en');
        req.viewerLang = guestLang;
        res.locals.viewerLang = guestLang;
        res.locals.t = createTranslator(guestLang);
        res.locals.currentUser = null;
        res.locals.effectivePermissions = [];
        res.locals.can = (perm) => can(null, perm, roleMap);
        res.locals.hasMinRole = (minRole) => hasMinRole(null, minRole);

        const applyViewerContext = (userDoc = null) => {
            const lang = userDoc
                ? normalizeLanguage(req.cookies?.social_lang || userDoc.preferredLanguage || 'en')
                : guestLang;
            const geo = resolveViewerGeo(req);
            const tz = resolveViewerTimeZone(req, geo);
            const inNigeria = isViewerInNigeria(req, geo, tz);
            const explicitCur = String(req.cookies?.social_currency || userDoc?.preferredCurrency || '').toUpperCase();
            const viewerCurrency = (explicitCur === 'NGN' || explicitCur === 'USD')
                ? explicitCur
                : (inNigeria ? 'NGN' : 'USD');

            req.viewerLang = lang;
            req.viewerGeo = geo;
            req.viewerTimeZone = tz;
            req.isOutsideNigeria = !inNigeria;
            req.viewerCurrency = viewerCurrency;

            res.locals.viewerLang = lang;
            res.locals.t = createTranslator(lang);
            res.locals.viewerGeo = geo;
            res.locals.viewerTimeZone = tz;
            res.locals.isOutsideNigeria = !inNigeria;
            res.locals.viewerCurrency = viewerCurrency;
            res.locals.timeAgo = (dt) => timeAgo(dt, { timeZone: tz, lang });
            res.locals.formatLocalDateTime = (dt, opts = {}) => formatLocalDateTime(dt, { timeZone: tz, lang, ...opts });
        };

        if (!isDbConnected() || !req.session || !req.session.userId) {
            applyViewerContext(null);
            return next();
        }

        const sessKey = `${String(req.session.userId)}:${req.sessionID || 'nosess'}`;
        const isReadMethod = req.method === 'GET' || req.method === 'HEAD';
        let user = null;
        let activeSession = null;

        const cachedAuth = isReadMethod ? authUserCache.get(sessKey) : null;
        if (cachedAuth && Date.now() - cachedAuth.at < AUTH_CACHE_TTL_MS) {
            user = cachedAuth.user;
            activeSession = cachedAuth.activeSession;
        } else {
            [user, activeSession] = await Promise.all([
                User.findById(req.session.userId)
                    .select('-passwordHash -twoFactorSecretEncrypted -twoFactorBackupCodes -passwordResetTokenHash -searchHistory')
                    .lean(),
                req.sessionID
                    ? SessionActivity.findOne({ sessionId: req.sessionID }).lean()
                    : Promise.resolve(null),
            ]);
            if (isReadMethod && user) {
                if (authUserCache.size > 400) authUserCache.clear();
                authUserCache.set(sessKey, { user, activeSession, at: Date.now() });
            } else if (!isReadMethod) {
                invalidateAuthCache(req.session.userId);
            }
        }

        if (!user || (activeSession && activeSession.revokedAt)) {
            req.session.userId = null;
            applyViewerContext(null);
            return next();
        }

        if (user.status === 'suspended' && user.suspendedUntil && new Date(user.suspendedUntil) <= new Date()) {
            await User.updateOne({ _id: user._id }, { $set: { status: 'active', suspendedUntil: null, statusReason: '' } });
            user.status = 'active';
        }

        if (user.status !== 'active') {
            req.session.userId = null;
            applyViewerContext(null);
            return next();
        }

        // Throttled lastActiveAt update (every 45s)
        if (!user.lastActiveAt || Date.now() - new Date(user.lastActiveAt).getTime() > 45_000) {
            User.updateOne({ _id: user._id }, { $set: { lastActiveAt: new Date() } }).catch(() => {});
            if (activeSession) {
                SessionActivity.updateOne({ _id: activeSession._id }, { $set: { lastActiveAt: new Date() } }).catch(() => {});
            }
        }

        const fullName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
        user.fullName = fullName;
        req.user = user;
        req.effectivePermissions = resolveEffectivePermissions(user, roleMap);
        applyViewerContext(user);

        res.locals.currentUser = user;
        res.locals.effectivePermissions = Array.from(req.effectivePermissions);
        res.locals.can = (perm) => req.effectivePermissions.has(perm);
        res.locals.hasMinRole = (minRole) => hasMinRole(user, minRole);

        return next();
    } catch (err) {
        return next(err);
    }
}

function isJsonRequest(req) {
    return req.originalUrl.startsWith('/api/')
        || req.originalUrl.startsWith('/pusher/')
        || req.xhr
        || (req.headers.accept && req.headers.accept.includes('application/json') && !req.headers.accept.includes('text/html'));
}

function requireAuth(req, res, next) {
    if (req.user) return next();
    if (isJsonRequest(req)) {
        return res.status(401).json({ ok: false, error: 'Authentication required.' });
    }
    const nextUrl = encodeURIComponent(req.originalUrl || '/');
    return res.redirect(`/sign-in?next=${nextUrl}`);
}

function requireGuest(req, res, next) {
    if (!req.user) return next();
    return res.redirect('/');
}

module.exports = {
    attachUser,
    requireAuth,
    requireGuest,
    getRoleDefinitionsMap,
    invalidateRoleCache,
    getPlatformConfig,
    invalidateConfigCache,
    invalidateAuthCache,
    isJsonRequest,
};
