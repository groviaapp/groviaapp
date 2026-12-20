const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const {
    User,
    Role,
    Group,
    GroupMember,
    Page,
    Event,
    EventRsvp,
    Post,
    Comment,
    Reaction,
    SavedPost,
    Connection,
    Follow,
    Report,
    MediaAsset,
    BlogPost,
    HelpArticle,
    AdCampaign,
    AuditLog,
    PlatformConfig,
    SessionActivity,
} = require('../models');
const { requireAuth } = require('../middleware/auth');
const { requirePermission, canModifyTargetRole } = require('../middleware/rbac');
const { PERMISSIONS, ALL_PERMISSIONS, ROLE_LEVELS } = require('../config/permissions');
const { invalidateRoleCache } = require('../middleware/auth');
const { releaseMediaAsset } = require('../services/mediaService');
const {
    logAudit,
    getDashboardTelemetry,
    resolveReport,
    updateUserGovernance,
    ensureRoleDefinitionsSeeded,
    updatePlatformConfiguration,
    moderateAdCampaign,
    cleanupOrphanedMedia,
} = require('../services/adminService');
const { getPaystackSettings } = require('../services/paystackService');
const { CHANNELS, triggerEvent } = require('../config/pusher');
const { sanitizePlain, sanitizeRichHtml, slugify } = require('../utils/text');

router.use(requireAuth, requirePermission(PERMISSIONS.ADMIN_DASHBOARD_VIEW));

router.get('/', async (req, res, next) => {
    try {
        await ensureRoleDefinitionsSeeded();
        const from = String(req.query.from || '');
        const to = String(req.query.to || '');
        const period = ['week', 'month', 'year'].includes(req.query.period) ? req.query.period : 'year';
        const [
            telemetry,
            reports,
            users,
            roles,
            groups,
            pages,
            events,
            blogs,
            helpArticles,
            sponsoredPosts,
            recentPosts,
            adCampaigns,
            mediaAssets,
            platformConfig,
        ] = await Promise.all([
            getDashboardTelemetry({ from, to, period }),
            Report.find({}).sort({ status: 1, severityScore: -1, createdAt: -1 }).limit(50)
                .populate('reporterId', 'firstName lastName username avatarUrl')
                .populate('targetOwnerId', 'firstName lastName username status')
                .lean(),
            User.find({}).sort({ createdAt: -1 }).limit(100)
                .select('firstName lastName username email role status statusReason suspendedUntil avatarUrl coverUrl headline designation bio location isVerifiedBadge planTier preferredLanguage customPermissions deniedPermissions postsCount followersCount followingCount connectionsCount lastActiveAt createdAt')
                .lean(),
            Role.find({}).sort({ level: 1 }).lean(),
            Group.find({}).sort({ createdAt: -1 }).limit(40).lean(),
            Page.find({}).sort({ createdAt: -1 }).limit(40).lean(),
            Event.find({}).sort({ startAt: -1 }).limit(40).lean(),
            BlogPost.find({}).sort({ createdAt: -1 }).limit(40).lean(),
            HelpArticle.find({}).sort({ createdAt: -1 }).limit(40).lean(),
            Post.find({ type: 'sponsored' }).sort({ createdAt: -1 }).limit(20).lean(),
            Post.find({}).sort({ createdAt: -1 }).limit(40)
                .populate('authorId', 'firstName lastName username avatarUrl')
                .lean(),
            AdCampaign.find({}).sort({ createdAt: -1 }).limit(60)
                .populate('advertiserId', 'firstName lastName username email avatarUrl')
                .lean(),
            MediaAsset.find({ status: { $ne: 'deleted' } }).sort({ sizeBytes: -1 }).limit(40)
                .populate('uploaderId', 'firstName lastName username')
                .lean(),
            PlatformConfig.findOne({ key: 'global' }).lean(),
        ]);

        const effectiveCfg = platformConfig || req.platformConfig;
        const paystackCfg = getPaystackSettings(effectiveCfg);
        const secretMasked = paystackCfg.secretKey
            ? `${paystackCfg.secretKey.slice(0, 7)}••••${paystackCfg.secretKey.slice(-4)}`
            : '';

        return res.render('admin', {
            telemetry,
            filterFrom: from,
            filterTo: to,
            filterPeriod: period,
            reports,
            users,
            roles,
            allPermissions: ALL_PERMISSIONS,
            roleLevels: ROLE_LEVELS,
            groups,
            pages,
            events,
            blogs,
            helpArticles,
            sponsoredPosts,
            recentPosts,
            adCampaigns,
            mediaAssets,
            paystackCfg: { ...paystackCfg, secretKey: undefined, secretMasked },
            configDoc: effectiveCfg,
        });
    } catch (err) {
        return next(err);
    }
});

router.get('/telemetry', async (req, res) => {
    try {
        const from = String(req.query.from || '');
        const to = String(req.query.to || '');
        const period = ['week', 'month', 'year'].includes(req.query.period) ? req.query.period : 'year';
        const telemetry = await getDashboardTelemetry({ from, to, period });
        return res.json({ ok: true, telemetry });
    } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
    }
});

router.post('/ads/:id/review', requirePermission(PERMISSIONS.CMS_SPONSORED_MANAGE), async (req, res) => {
    try {
        const { action, reason } = req.body;
        const campaign = await moderateAdCampaign({
            campaignId: req.params.id,
            actor: req.user,
            action,
            reason: sanitizePlain(reason || '', 300),
            req,
        });
        return res.json({ ok: true, campaign });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

router.post('/payments/config', requirePermission(PERMISSIONS.ADMIN_CONFIG_EDIT), async (req, res) => {
    try {
        const existingCfg = await PlatformConfig.findOne({ key: 'global' }).lean();
        const existingPayments = existingCfg?.payments || {};
        const publicKey = sanitizePlain(req.body.paystackPublicKey || '', 120);
        const rawSecret = String(req.body.paystackSecretKey || '').trim();
        const currency = ['NGN', 'USD', 'GHS', 'ZAR', 'KES'].includes(String(req.body.currency || '').toUpperCase())
            ? String(req.body.currency).toUpperCase()
            : 'NGN';
        const ngnPerUsdRate = Math.max(100, Math.min(100000, Number(req.body.ngnPerUsdRate) || 1600));
        const adDailyRate = Math.max(10, Math.min(10000000, Number(req.body.adDailyRate) || 100));
        const adCostPerImpression = Math.max(0.01, Math.min(50000, Number(req.body.adCostPerImpression) || 0.05));
        const adCostPerView = Math.max(0.01, Math.min(50000, Number(req.body.adCostPerView) || 0.10));
        const adCostPerClick = Math.max(0.05, Math.min(100000, Number(req.body.adCostPerClick) || 1));
        const adCostPerEngagement = Math.max(0.05, Math.min(100000, Number(req.body.adCostPerEngagement) || 0.5));

        const nextPayments = {
            paystackEnabled: req.body.paystackEnabled === true || req.body.paystackEnabled === 'true' || req.body.paystackEnabled === '1',
            paystackPublicKey: publicKey,
            paystackSecretKey: (rawSecret && !rawSecret.includes('••••'))
                ? rawSecret
                : (existingPayments.paystackSecretKey || ''),
            currency,
            ngnPerUsdRate,
            adDailyRate,
            adCostPerImpression,
            adCostPerView,
            adCostPerClick,
            adCostPerEngagement,
            adAutoApprovePaid: req.body.adAutoApprovePaid === true || req.body.adAutoApprovePaid === 'true' || req.body.adAutoApprovePaid === '1',
        };

        await PlatformConfig.findOneAndUpdate(
            { key: 'global' },
            { $set: { payments: nextPayments } },
            { upsert: true, new: true }
        );
        const { invalidateConfigCache } = require('../middleware/auth');
        invalidateConfigCache();

        await logAudit({
            actor: req.user,
            action: 'payments:paystack:update',
            targetType: 'platform_config',
            targetId: 'global',
            after: {
                paystackEnabled: nextPayments.paystackEnabled,
                paystackPublicKey: nextPayments.paystackPublicKey ? `${nextPayments.paystackPublicKey.slice(0, 8)}...` : '',
                hasSecretKey: Boolean(nextPayments.paystackSecretKey),
                currency: nextPayments.currency,
                adDailyRate: nextPayments.adDailyRate,
                adAutoApprovePaid: nextPayments.adAutoApprovePaid,
            },
            req,
        });

        return res.json({
            ok: true,
            paystackEnabled: nextPayments.paystackEnabled,
            hasSecretKey: Boolean(nextPayments.paystackSecretKey),
            secretMasked: nextPayments.paystackSecretKey
                ? `${nextPayments.paystackSecretKey.slice(0, 7)}••••${nextPayments.paystackSecretKey.slice(-4)}`
                : '',
        });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

// Moderation queue resolution
router.post('/reports/:id/resolve', requirePermission(PERMISSIONS.REPORT_RESOLVE), async (req, res) => {
    try {
        const { action, note } = req.body;
        const report = await resolveReport({
            reportId: req.params.id,
            actor: req.user,
            action,
            note: sanitizePlain(note, 500),
            req,
        });
        return res.json({ ok: true, report });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

// User Governance + Full Profile CRUD + Ban/Delete
router.get('/users/:id', requirePermission(PERMISSIONS.USER_SUSPEND), async (req, res) => {
    try {
        const [user, postsCount, activeSessions] = await Promise.all([
            User.findById(req.params.id)
                .select('firstName lastName additionalName username email role status statusReason suspendedUntil avatarUrl coverUrl headline designation bio location preferredLanguage isVerifiedBadge isFounder planTier postsCount followersCount followingCount connectionsCount lastActiveAt createdAt')
                .lean(),
            Post.countDocuments({ authorId: req.params.id }),
            SessionActivity.find({ userId: req.params.id, revokedAt: null }).sort({ lastActiveAt: -1 }).limit(10).lean(),
        ]);
        if (!user) return res.status(404).json({ ok: false, error: 'User not found.' });
        return res.json({ ok: true, user: { ...user, postsCount }, activeSessions });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

router.post('/users', requirePermission(PERMISSIONS.USER_ROLE_ASSIGN), async (req, res) => {
    try {
        const firstName = sanitizePlain(req.body.firstName || '', 60);
        const lastName = sanitizePlain(req.body.lastName || '', 60);
        const email = sanitizePlain(req.body.email || '', 140).toLowerCase();
        const password = String(req.body.password || 'Social@1234');
        const requestedRole = ['user', 'editor', 'moderator', 'admin'].includes(req.body.role) ? req.body.role : 'user';

        if (!firstName || !email || !email.includes('@')) {
            return res.status(400).json({ ok: false, error: 'Valid first name and email are required.' });
        }
        if ((ROLE_LEVELS[requestedRole] || 0) >= (ROLE_LEVELS[req.user.role] || 0) && req.user.role !== 'super_admin') {
            return res.status(403).json({ ok: false, error: 'Cannot create user with equal or higher role.' });
        }
        const exists = await User.exists({ email });
        if (exists) return res.status(409).json({ ok: false, error: 'Email already exists.' });

        const cleanBase = slugify(req.body.username || `${firstName}${lastName}` || 'member').replace(/-/g, '') || 'member';
        let username = cleanBase;
        let idx = 1;
        while (await User.exists({ username })) {
            username = `${cleanBase}${idx++}`;
        }

        const passwordHash = await bcrypt.hash(password, 12);
        const user = await User.create({
            firstName,
            lastName,
            username,
            email,
            passwordHash,
            role: requestedRole,
            planTier: req.body.planTier === 'pro' ? 'pro' : 'free',
            isVerifiedBadge: Boolean(req.body.isVerifiedBadge),
            headline: sanitizePlain(req.body.headline || '', 140),
            designation: sanitizePlain(req.body.designation || '', 120),
            location: sanitizePlain(req.body.location || '', 120),
            bio: sanitizePlain(req.body.bio || '', 500),
            avatarUrl: sanitizePlain(req.body.avatarUrl || '/images/avatar/placeholder.jpg', 400),
            emailVerifiedAt: new Date(),
            status: 'active',
        });

        await logAudit({ actor: req.user, action: 'user:create', targetType: 'user', targetId: user._id, after: { email, username, role: requestedRole }, req });
        return res.status(201).json({ ok: true, user });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

router.patch('/users/:id', requirePermission(PERMISSIONS.USER_SUSPEND), async (req, res) => {
    try {
        const target = await User.findById(req.params.id);
        if (!target) return res.status(404).json({ ok: false, error: 'User not found.' });
        if (target.role === 'super_admin' && req.user.role !== 'super_admin') {
            return res.status(403).json({ ok: false, error: 'Cannot modify a super_admin account.' });
        }

        const before = {
            firstName: target.firstName,
            lastName: target.lastName,
            username: target.username,
            email: target.email,
            role: target.role,
            status: target.status,
            planTier: target.planTier,
            isVerifiedBadge: target.isVerifiedBadge,
        };

        if (typeof req.body.firstName === 'string' && req.body.firstName.trim()) {
            target.firstName = sanitizePlain(req.body.firstName, 60);
        }
        if (typeof req.body.lastName === 'string') target.lastName = sanitizePlain(req.body.lastName, 60);
        if (typeof req.body.headline === 'string') target.headline = sanitizePlain(req.body.headline, 140);
        if (typeof req.body.designation === 'string') target.designation = sanitizePlain(req.body.designation, 120);
        if (typeof req.body.location === 'string') target.location = sanitizePlain(req.body.location, 120);
        if (typeof req.body.bio === 'string') target.bio = sanitizePlain(req.body.bio, 500);
        if (typeof req.body.avatarUrl === 'string' && req.body.avatarUrl.trim()) {
            target.avatarUrl = sanitizePlain(req.body.avatarUrl, 400);
        }
        if (typeof req.body.username === 'string' && req.body.username.trim()) {
            const cleanU = slugify(req.body.username.replace(/^@+/, '')).replace(/-/g, '');
            if (cleanU && cleanU !== target.username) {
                const dup = await User.exists({ username: cleanU, _id: { $ne: target._id } });
                if (dup) return res.status(409).json({ ok: false, error: 'Username already taken.' });
                target.username = cleanU;
            }
        }
        if (typeof req.body.email === 'string' && req.body.email.trim()) {
            const cleanE = sanitizePlain(req.body.email, 140).toLowerCase();
            if (cleanE && cleanE !== target.email) {
                const dupE = await User.exists({ email: cleanE, _id: { $ne: target._id } });
                if (dupE) return res.status(409).json({ ok: false, error: 'Email already taken.' });
                target.email = cleanE;
            }
        }

        if (req.body.role && req.body.role !== target.role) {
            if (!req.effectivePermissions.has(PERMISSIONS.USER_ROLE_ASSIGN) || !canModifyTargetRole(req.user, target, req.body.role)) {
                return res.status(403).json({ ok: false, error: 'Not authorized to assign this role.' });
            }
            target.role = req.body.role;
        }
        if (typeof req.body.isVerifiedBadge === 'boolean' && req.effectivePermissions.has(PERMISSIONS.USER_VERIFY)) {
            target.isVerifiedBadge = req.body.isVerifiedBadge;
        }
        if (req.body.planTier && ['free', 'pro'].includes(req.body.planTier) && req.effectivePermissions.has(PERMISSIONS.USER_PRO_GRANT)) {
            target.planTier = req.body.planTier;
        }
        if (req.body.status && ['active', 'suspended', 'banned'].includes(req.body.status)) {
            if (req.body.status === 'banned' && !req.effectivePermissions.has(PERMISSIONS.USER_BAN)) {
                return res.status(403).json({ ok: false, error: 'Missing user:ban permission.' });
            }
            target.status = req.body.status;
            target.statusReason = sanitizePlain(req.body.statusReason || '', 300);
            target.suspendedUntil = req.body.status === 'suspended' ? new Date(Date.now() + 7 * 86400000) : null;
            if (req.body.status !== 'active') {
                await SessionActivity.updateMany({ userId: target._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
                await triggerEvent(CHANNELS.userPrivate(String(target._id)), 'account:force-logout', {
                    reason: target.statusReason || `Account ${target.status} by administrator.`,
                }).catch(() => {});
            }
        }

        await target.save();
        await logAudit({
            actor: req.user,
            action: 'user:crud:update',
            targetType: 'user',
            targetId: target._id,
            before,
            after: { firstName: target.firstName, lastName: target.lastName, username: target.username, role: target.role, status: target.status },
            req,
        });
        return res.json({ ok: true, user: target });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

router.delete('/users/:id', requirePermission(PERMISSIONS.USER_BAN), async (req, res) => {
    try {
        const target = await User.findById(req.params.id);
        if (!target) return res.status(404).json({ ok: false, error: 'User not found.' });
        if (String(target._id) === String(req.user._id)) {
            return res.status(400).json({ ok: false, error: 'You cannot delete your own active admin account.' });
        }
        if (target.role === 'super_admin' || target.isFounder) {
            return res.status(403).json({ ok: false, error: 'Cannot delete super_admin or Founder account.' });
        }

        const userPosts = await Post.find({ authorId: target._id }).select('_id media').lean();
        for (const p of userPosts) {
            for (const m of p.media || []) {
                if (m.assetId) await releaseMediaAsset(m.assetId).catch(() => {});
            }
        }
        await Promise.all([
            Post.deleteMany({ authorId: target._id }),
            Comment.deleteMany({ authorId: target._id }),
            Reaction.deleteMany({ userId: target._id }),
            SavedPost.deleteMany({ userId: target._id }),
            Connection.deleteMany({ $or: [{ requesterId: target._id }, { recipientId: target._id }] }),
            Follow.deleteMany({ $or: [{ followerId: target._id }, { targetId: target._id }] }),
            SessionActivity.deleteMany({ userId: target._id }),
            User.deleteOne({ _id: target._id }),
        ]);

        await logAudit({
            actor: req.user,
            action: 'user:delete',
            targetType: 'user',
            targetId: target._id,
            before: { username: target.username, email: target.email, role: target.role },
            req,
        });
        return res.json({ ok: true });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

// User governance & RBAC assignment
router.post('/users/:id/governance', requirePermission(PERMISSIONS.USER_SUSPEND), async (req, res) => {
    try {
        const { role, status, isVerifiedBadge, planTier, customPermissions, deniedPermissions, statusReason } = req.body;
        const updates = {};

        if (role !== undefined) {
            if (!req.effectivePermissions.has(PERMISSIONS.USER_ROLE_ASSIGN)) {
                return res.status(403).json({ ok: false, error: 'Missing user:role:assign permission.' });
            }
            updates.role = role;
        }
        if (typeof isVerifiedBadge === 'boolean') {
            if (!req.effectivePermissions.has(PERMISSIONS.USER_VERIFY)) {
                return res.status(403).json({ ok: false, error: 'Missing user:verify permission.' });
            }
            updates.isVerifiedBadge = isVerifiedBadge;
        }
        if (planTier !== undefined) {
            if (!req.effectivePermissions.has(PERMISSIONS.USER_PRO_GRANT)) {
                return res.status(403).json({ ok: false, error: 'Missing user:pro:grant permission.' });
            }
            updates.planTier = planTier;
        }
        if (status === 'banned' && !req.effectivePermissions.has(PERMISSIONS.USER_BAN)) {
            return res.status(403).json({ ok: false, error: 'Missing user:ban permission.' });
        }
        if (status !== undefined) updates.status = status;
        if (statusReason !== undefined) updates.statusReason = sanitizePlain(statusReason, 300);

        if (Array.isArray(customPermissions) || Array.isArray(deniedPermissions)) {
            if (!req.effectivePermissions.has(PERMISSIONS.ADMIN_RBAC_MANAGE)) {
                return res.status(403).json({ ok: false, error: 'Only super_admin or RBAC managers can set per-user permission overrides.' });
            }
            if (Array.isArray(customPermissions)) updates.customPermissions = customPermissions;
            if (Array.isArray(deniedPermissions)) updates.deniedPermissions = deniedPermissions;
        }

        const user = await updateUserGovernance({
            actor: req.user,
            targetUserId: req.params.id,
            updates,
            req,
        });
        return res.json({ ok: true, user });
    } catch (err) {
        return res.status(403).json({ ok: false, error: err.message });
    }
});

// Update Role permission matrix (super_admin / admin:rbac:manage only)
router.post('/roles/:roleName', requirePermission(PERMISSIONS.ADMIN_RBAC_MANAGE), async (req, res) => {
    try {
        const { roleName } = req.params;
        if (roleName === 'super_admin') {
            return res.status(400).json({ ok: false, error: 'super_admin permissions are immutable.' });
        }
        const permissions = Array.isArray(req.body.permissions)
            ? req.body.permissions.filter((p) => ALL_PERMISSIONS.includes(p))
            : [];
        const before = await Role.findOne({ name: roleName }).lean();
        const role = await Role.findOneAndUpdate(
            { name: roleName },
            { $set: { permissions } },
            { new: true }
        );
        if (!role) return res.status(404).json({ ok: false, error: 'Role not found.' });
        invalidateRoleCache();
        await logAudit({
            actor: req.user,
            action: 'rbac:role:update',
            targetType: 'role',
            targetId: roleName,
            before: before?.permissions || [],
            after: permissions,
            req,
        });
        return res.json({ ok: true, role });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

// Community governance
router.post('/groups/:id/toggle-verify', requirePermission(PERMISSIONS.GROUP_VERIFY), async (req, res) => {
    const group = await Group.findById(req.params.id);
    if (!group) return res.status(404).json({ ok: false, error: 'Group not found.' });
    group.isVerified = !group.isVerified;
    await group.save();
    await logAudit({ actor: req.user, action: 'group:verify:toggle', targetType: 'group', targetId: group._id, after: { isVerified: group.isVerified }, req });
    return res.json({ ok: true, isVerified: group.isVerified });
});

router.post('/pages/:id/toggle-verify', requirePermission(PERMISSIONS.PAGE_VERIFY), async (req, res) => {
    const page = await Page.findById(req.params.id);
    if (!page) return res.status(404).json({ ok: false, error: 'Page not found.' });
    page.isVerified = !page.isVerified;
    await page.save();
    await logAudit({ actor: req.user, action: 'page:verify:toggle', targetType: 'page', targetId: page._id, after: { isVerified: page.isVerified }, req });
    return res.json({ ok: true, isVerified: page.isVerified });
});

router.patch('/groups/:id', requirePermission(PERMISSIONS.GROUP_MODERATE_ANY), async (req, res) => {
    const group = await Group.findById(req.params.id);
    if (!group) return res.status(404).json({ ok: false, error: 'Group not found.' });
    if (typeof req.body.name === 'string' && req.body.name.trim()) group.name = sanitizePlain(req.body.name, 140);
    if (typeof req.body.isSuspended === 'boolean') group.isSuspended = req.body.isSuspended;
    if (['public', 'private'].includes(req.body.privacy)) group.privacy = req.body.privacy;
    await group.save();
    await logAudit({ actor: req.user, action: 'group:update', targetType: 'group', targetId: group._id, after: { name: group.name, isSuspended: group.isSuspended }, req });
    return res.json({ ok: true, group });
});

router.delete('/groups/:id', requirePermission(PERMISSIONS.GROUP_MODERATE_ANY), async (req, res) => {
    const group = await Group.findByIdAndDelete(req.params.id);
    if (!group) return res.status(404).json({ ok: false, error: 'Group not found.' });
    await GroupMember.deleteMany({ groupId: group._id });
    await logAudit({ actor: req.user, action: 'group:delete', targetType: 'group', targetId: group._id, before: { name: group.name }, req });
    return res.json({ ok: true });
});

router.patch('/pages/:id', requirePermission(PERMISSIONS.PAGE_MODERATE_ANY), async (req, res) => {
    const page = await Page.findById(req.params.id);
    if (!page) return res.status(404).json({ ok: false, error: 'Page not found.' });
    if (typeof req.body.displayName === 'string' && req.body.displayName.trim()) page.displayName = sanitizePlain(req.body.displayName, 140);
    if (typeof req.body.isSuspended === 'boolean') page.isSuspended = req.body.isSuspended;
    await page.save();
    await logAudit({ actor: req.user, action: 'page:update', targetType: 'page', targetId: page._id, after: { displayName: page.displayName, isSuspended: page.isSuspended }, req });
    return res.json({ ok: true, page });
});

router.delete('/pages/:id', requirePermission(PERMISSIONS.PAGE_MODERATE_ANY), async (req, res) => {
    const page = await Page.findByIdAndDelete(req.params.id);
    if (!page) return res.status(404).json({ ok: false, error: 'Page not found.' });
    await logAudit({ actor: req.user, action: 'page:delete', targetType: 'page', targetId: page._id, before: { displayName: page.displayName }, req });
    return res.json({ ok: true });
});

router.patch('/events/:id', requirePermission(PERMISSIONS.EVENT_MODERATE_ANY), async (req, res) => {
    const ev = await Event.findById(req.params.id);
    if (!ev) return res.status(404).json({ ok: false, error: 'Event not found.' });
    if (typeof req.body.title === 'string' && req.body.title.trim()) ev.title = sanitizePlain(req.body.title, 180);
    if (typeof req.body.isCancelled === 'boolean') ev.isCancelled = req.body.isCancelled;
    await ev.save();
    await logAudit({ actor: req.user, action: 'event:update', targetType: 'event', targetId: ev._id, after: { title: ev.title, isCancelled: ev.isCancelled }, req });
    return res.json({ ok: true, event: ev });
});

router.delete('/events/:id', requirePermission(PERMISSIONS.EVENT_MODERATE_ANY), async (req, res) => {
    const ev = await Event.findByIdAndDelete(req.params.id);
    if (!ev) return res.status(404).json({ ok: false, error: 'Event not found.' });
    await EventRsvp.deleteMany({ eventId: ev._id });
    await logAudit({ actor: req.user, action: 'event:delete', targetType: 'event', targetId: ev._id, before: { title: ev.title }, req });
    return res.json({ ok: true });
});

router.patch('/posts/:id', requirePermission(PERMISSIONS.POST_MODERATE_ANY), async (req, res) => {
    const post = await Post.findById(req.params.id);
    if (!post) return res.status(404).json({ ok: false, error: 'Post not found.' });
    if (typeof req.body.content === 'string') post.content = sanitizePlain(req.body.content, 5000);
    if (typeof req.body.title === 'string') post.title = sanitizePlain(req.body.title, 220);
    if (typeof req.body.isHiddenByMod === 'boolean') post.isHiddenByMod = req.body.isHiddenByMod;
    await post.save();
    await logAudit({ actor: req.user, action: 'post:update', targetType: 'post', targetId: post._id, after: { isHiddenByMod: post.isHiddenByMod }, req });
    return res.json({ ok: true, post });
});

router.delete('/posts/:id', requirePermission(PERMISSIONS.POST_MODERATE_ANY), async (req, res) => {
    const post = await Post.findByIdAndDelete(req.params.id);
    if (!post) return res.status(404).json({ ok: false, error: 'Post not found.' });
    for (const m of post.media || []) {
        if (m.assetId) await releaseMediaAsset(m.assetId).catch(() => {});
    }
    await Promise.all([
        Comment.deleteMany({ targetType: 'post', targetId: post._id }),
        Reaction.deleteMany({ targetType: 'post', targetId: post._id }),
        SavedPost.deleteMany({ postId: post._id }),
    ]);
    await logAudit({ actor: req.user, action: 'post:delete', targetType: 'post', targetId: post._id, req });
    return res.json({ ok: true });
});

// R2 orphan sweep
router.post('/r2/cleanup-orphans', requirePermission(PERMISSIONS.R2_MANAGE), async (req, res) => {
    const result = await cleanupOrphanedMedia();
    await logAudit({ actor: req.user, action: 'r2:cleanup_orphans', targetType: 'media', after: result, req });
    return res.json({ ok: true, ...result });
});

// CMS: Blog, Help, Legal, Sponsored
router.post('/cms/blog', requirePermission(PERMISSIONS.CMS_BLOG_MANAGE), async (req, res) => {
    const title = sanitizePlain(req.body.title, 200);
    if (!title) return res.status(400).json({ ok: false, error: 'Title is required.' });
    const slug = `${slugify(title)}-${Date.now().toString(36)}`;
    const blog = await BlogPost.create({
        authorId: req.user._id,
        title,
        slug,
        category: sanitizePlain(req.body.category || 'Lifestyle', 60),
        tags: String(req.body.tags || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
        excerpt: sanitizePlain(req.body.excerpt || '', 500),
        bodyHtml: sanitizeRichHtml(req.body.bodyHtml || `<p>${sanitizePlain(req.body.excerpt || title)}</p>`),
        coverUrl: req.body.coverUrl || '/images/post/16by9/big/03.jpg',
        isPublished: req.body.isPublished !== false,
        isFeaturedNews: req.body.isFeaturedNews !== false,
    });
    await logAudit({ actor: req.user, action: 'cms:blog:create', targetType: 'blog', targetId: blog._id, req });
    return res.json({ ok: true, blog });
});

router.patch('/cms/blog/:id', requirePermission(PERMISSIONS.CMS_BLOG_MANAGE), async (req, res) => {
    const blog = await BlogPost.findById(req.params.id);
    if (!blog) return res.status(404).json({ ok: false, error: 'Blog post not found.' });
    if (typeof req.body.title === 'string' && req.body.title.trim()) blog.title = sanitizePlain(req.body.title, 200);
    if (typeof req.body.category === 'string' && req.body.category.trim()) blog.category = sanitizePlain(req.body.category, 60);
    if (typeof req.body.excerpt === 'string') blog.excerpt = sanitizePlain(req.body.excerpt, 500);
    if (typeof req.body.bodyHtml === 'string' && req.body.bodyHtml.trim()) blog.bodyHtml = sanitizeRichHtml(req.body.bodyHtml);
    if (typeof req.body.isPublished === 'boolean') blog.isPublished = req.body.isPublished;
    await blog.save();
    await logAudit({ actor: req.user, action: 'cms:blog:update', targetType: 'blog', targetId: blog._id, req });
    return res.json({ ok: true, blog });
});

router.delete('/cms/blog/:id', requirePermission(PERMISSIONS.CMS_BLOG_MANAGE), async (req, res) => {
    const blog = await BlogPost.findByIdAndDelete(req.params.id);
    if (!blog) return res.status(404).json({ ok: false, error: 'Blog post not found.' });
    await logAudit({ actor: req.user, action: 'cms:blog:delete', targetType: 'blog', targetId: blog._id, req });
    return res.json({ ok: true });
});

router.post('/cms/help', requirePermission(PERMISSIONS.CMS_HELP_MANAGE), async (req, res) => {
    const title = sanitizePlain(req.body.title, 200);
    if (!title) return res.status(400).json({ ok: false, error: 'Title is required.' });
    const slug = `${slugify(title)}-${Date.now().toString(36)}`;
    const article = await HelpArticle.create({
        authorId: req.user._id,
        title,
        slug,
        section: ['get_started', 'account_setup', 'other_topics'].includes(req.body.section) ? req.body.section : 'get_started',
        summary: sanitizePlain(req.body.summary || '', 400),
        bodyHtml: sanitizeRichHtml(req.body.bodyHtml || `<p>${sanitizePlain(req.body.summary || title)}</p>`),
    });
    await logAudit({ actor: req.user, action: 'cms:help:create', targetType: 'help', targetId: article._id, req });
    return res.json({ ok: true, article });
});

router.patch('/cms/help/:id', requirePermission(PERMISSIONS.CMS_HELP_MANAGE), async (req, res) => {
    const article = await HelpArticle.findById(req.params.id);
    if (!article) return res.status(404).json({ ok: false, error: 'Help article not found.' });
    if (typeof req.body.title === 'string' && req.body.title.trim()) article.title = sanitizePlain(req.body.title, 200);
    if (['get_started', 'account_setup', 'other_topics'].includes(req.body.section)) article.section = req.body.section;
    if (typeof req.body.summary === 'string') article.summary = sanitizePlain(req.body.summary, 400);
    await article.save();
    await logAudit({ actor: req.user, action: 'cms:help:update', targetType: 'help', targetId: article._id, req });
    return res.json({ ok: true, article });
});

router.delete('/cms/help/:id', requirePermission(PERMISSIONS.CMS_HELP_MANAGE), async (req, res) => {
    const article = await HelpArticle.findByIdAndDelete(req.params.id);
    if (!article) return res.status(404).json({ ok: false, error: 'Help article not found.' });
    await logAudit({ actor: req.user, action: 'cms:help:delete', targetType: 'help', targetId: article._id, req });
    return res.json({ ok: true });
});

router.post('/cms/sponsored', requirePermission(PERMISSIONS.CMS_SPONSORED_MANAGE), async (req, res) => {
    const sponsorName = sanitizePlain(req.body.sponsorName || 'Grovia Partner', 100);
    const content = sanitizePlain(req.body.content, 1000);
    if (!content) return res.status(400).json({ ok: false, error: 'Sponsored content required.' });
    const post = await Post.create({
        authorId: req.user._id,
        type: 'sponsored',
        title: sponsorName,
        content,
        media: req.body.imageUrl ? [{ url: req.body.imageUrl, mimeType: 'image/jpeg' }] : [],
        audience: 'public',
        sponsoredMeta: {
            sponsorName,
            ctaLabel: sanitizePlain(req.body.ctaLabel || 'Learn more', 40),
            ctaUrl: sanitizePlain(req.body.ctaUrl || '#', 300),
            placements: ['feed', 'right_rail', 'video_feed', 'discovery'],
            active: true,
        },
    });
    await logAudit({ actor: req.user, action: 'cms:sponsored:create', targetType: 'post', targetId: post._id, req });
    return res.json({ ok: true, post });
});

router.post('/cms/privacy', requirePermission(PERMISSIONS.CMS_LEGAL_MANAGE), async (req, res) => {
    const privacyTermsHtml = sanitizeRichHtml(req.body.privacyTermsHtml || '');
    const cfg = await updatePlatformConfiguration({
        actor: req.user,
        patch: { privacyTermsHtml, privacyUpdatedAt: new Date() },
        req,
    });
    return res.json({ ok: true, config: cfg });
});

// Platform config & Maintenance Mode
router.post('/config', requirePermission(PERMISSIONS.ADMIN_CONFIG_EDIT), async (req, res) => {
    const patch = {};
    if (typeof req.body.maintenanceMode === 'boolean') {
        if (!req.effectivePermissions.has(PERMISSIONS.ADMIN_MAINTENANCE_TOGGLE)) {
            return res.status(403).json({ ok: false, error: 'Missing admin:maintenance:toggle permission.' });
        }
        patch.maintenanceMode = req.body.maintenanceMode;
    }
    if (typeof req.body.maintenanceMessage === 'string') patch.maintenanceMessage = sanitizePlain(req.body.maintenanceMessage, 240);
    if (typeof req.body.registrationOpen === 'boolean') patch.registrationOpen = req.body.registrationOpen;
    if (typeof req.body.readOnlyMode === 'boolean') patch.readOnlyMode = req.body.readOnlyMode;
    if (typeof req.body.allowUnfollowAdmin === 'boolean') patch.allowUnfollowAdmin = req.body.allowUnfollowAdmin;
    if (typeof req.body.showLandingPage === 'boolean') patch.showLandingPage = req.body.showLandingPage;
    if (typeof req.body.showAppDownloadPage === 'boolean') patch.showAppDownloadPage = req.body.showAppDownloadPage;
    if (req.body.maxUploadMb) patch.maxUploadMb = Math.min(100, Math.max(1, Number(req.body.maxUploadMb)));
    if (req.body.maxVideoUploadMb) patch.maxVideoUploadMb = Math.min(500, Math.max(5, Number(req.body.maxVideoUploadMb)));
    if (typeof req.body.chatAllowOtherFiles === 'boolean') {
        patch['chatSettings.allowOtherFileTypes'] = req.body.chatAllowOtherFiles;
    }
    if (req.body.maxChatFileMb !== undefined) {
        patch['chatSettings.maxChatFileMb'] = Math.min(50, Math.max(1, Number(req.body.maxChatFileMb) || 5));
    }
    if (req.body.feedWeights) {
        patch.feedWeights = {
            affinityWeight: Number(req.body.feedWeights.affinityWeight) || 1.5,
            engagementWeight: Number(req.body.feedWeights.engagementWeight) || 1.2,
            gravityDecay: Number(req.body.feedWeights.gravityDecay) || 1.4,
            sponsoredFrequency: Number(req.body.feedWeights.sponsoredFrequency) || 6,
        };
    }

    const cfg = await updatePlatformConfiguration({ actor: req.user, patch, req });
    return res.json({ ok: true, config: cfg });
});

// Category management (event, group, page, blog)
router.post('/categories', requirePermission(PERMISSIONS.ADMIN_CONFIG_EDIT), async (req, res) => {
    const scope = ['event', 'group', 'page', 'blog'].includes(req.body.scope) ? req.body.scope : '';
    const action = ['add', 'remove'].includes(req.body.action) ? req.body.action : 'add';
    const name = sanitizePlain(req.body.name || '', 60);
    if (!scope || !name) {
        return res.status(400).json({ ok: false, error: 'Valid scope and category name required.' });
    }

    const current = (req.platformConfig?.categories && req.platformConfig.categories[scope])
        ? [...req.platformConfig.categories[scope]]
        : [];

    let updated = current;
    if (action === 'add') {
        if (!current.some((c) => c.toLowerCase() === name.toLowerCase())) {
            updated = [...current, name];
        }
    } else {
        updated = current.filter((c) => c.toLowerCase() !== name.toLowerCase());
    }

    const cfg = await updatePlatformConfiguration({
        actor: req.user,
        patch: { [`categories.${scope}`]: updated },
        req,
    });
    return res.json({ ok: true, scope, categories: updated, config: cfg });
});

// Pusher Broadcast
router.post('/broadcast', requirePermission(PERMISSIONS.ADMIN_BROADCAST_SEND), async (req, res) => {
    const message = sanitizePlain(req.body.message, 300);
    const level = ['info', 'warning', 'danger', 'success'].includes(req.body.level) ? req.body.level : 'info';
    const active = req.body.active !== false && Boolean(message);

    const cfg = await updatePlatformConfiguration({
        actor: req.user,
        patch: { activeBroadcast: { message, level, active, updatedAt: new Date() } },
        req,
    });

    if (active) {
        await triggerEvent(CHANNELS.presenceNetwork(), 'system:broadcast', { message, level });
    }
    return res.json({ ok: true, config: cfg });
});

router.get('/audit-logs', requirePermission(PERMISSIONS.ADMIN_AUDIT_READ), async (req, res) => {
    const logs = await AuditLog.find({})
        .sort({ createdAt: -1 })
        .limit(100)
        .populate('actorId', 'firstName lastName username role')
        .lean();
    return res.json({ ok: true, logs });
});

module.exports = router;
