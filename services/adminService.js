const {
    User,
    Role,
    Post,
    Comment,
    Album,
    Group,
    Page,
    Event,
    Report,
    MediaAsset,
    BlogPost,
    HelpArticle,
    AdCampaign,
    PlatformConfig,
    AuditLog,
    SessionActivity,
} = require('../models');
const { DEFAULT_ROLE_PERMISSIONS, ROLE_LEVELS } = require('../config/permissions');
const { canModifyTargetRole } = require('../middleware/rbac');
const { invalidateRoleCache, invalidateConfigCache } = require('../middleware/auth');
const { releaseMediaAsset, cleanupOrphanedMedia } = require('./mediaService');
const { createNotification } = require('./notificationService');
const { syncCampaignSponsoredPost } = require('./adService');
const { CHANNELS, triggerEvent } = require('../config/pusher');

async function logAudit({ actor, action, targetType = '', targetId = '', before = null, after = null, req = null }) {
    return AuditLog.create({
        actorId: actor._id,
        actorRole: actor.role,
        action,
        targetType,
        targetId: String(targetId || ''),
        before,
        after,
        ipHash: req?.ip || '',
        userAgent: req?.get?.('user-agent') || '',
    });
}

async function getDashboardTelemetry({ from = '', to = '', period = 'year' } = {}) {
    const now = new Date();
    const since24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const rangeStart = from ? new Date(from) : (
        period === 'week'
            ? new Date(now.getTime() - 7 * 86400000)
            : period === 'month'
                ? new Date(now.getFullYear(), now.getMonth(), 1)
                : new Date(now.getFullYear(), 0, 1)
    );
    const rangeEnd = to ? new Date(`${to}T23:59:59.999Z`) : now;
    const validStart = !Number.isNaN(rangeStart.getTime()) ? rangeStart : new Date(now.getFullYear(), 0, 1);
    const validEnd = !Number.isNaN(rangeEnd.getTime()) ? rangeEnd : now;
    const dateFilter = { $gte: validStart, $lte: validEnd };

    const [
        totalUsers,
        activeUsers24h,
        posts24h,
        postsInRange,
        openReports,
        totalGroups,
        totalPages,
        totalEvents,
        mediaAgg,
        recentLogs,
        pendingAdsCount,
        activeAdsCount,
        paidAdsDocs,
        postTypeAgg,
        rangePosts,
    ] = await Promise.all([
        User.countDocuments({}),
        User.countDocuments({ lastActiveAt: { $gte: since24h } }),
        Post.countDocuments({ createdAt: { $gte: since24h } }),
        Post.countDocuments({ createdAt: dateFilter }),
        Report.countDocuments({ status: { $in: ['open', 'under_review'] } }),
        Group.countDocuments({}),
        Page.countDocuments({}),
        Event.countDocuments({}),
        MediaAsset.aggregate([
            { $match: { status: 'attached' } },
            { $group: { _id: '$purpose', totalBytes: { $sum: '$sizeBytes' }, count: { $sum: 1 } } },
        ]),
        AuditLog.find({}).sort({ createdAt: -1 }).limit(15).populate('actorId', 'firstName lastName username role').lean(),
        AdCampaign.countDocuments({ status: 'pending_review' }),
        AdCampaign.countDocuments({ status: 'approved' }),
        AdCampaign.find({ paymentStatus: 'paid' })
            .sort({ paidAt: -1, createdAt: -1 })
            .limit(40)
            .populate('advertiserId', 'firstName lastName username avatarUrl')
            .lean(),
        Post.aggregate([
            { $match: { isHiddenByMod: false } },
            { $group: { _id: '$type', count: { $sum: 1 } } },
        ]),
        Post.find({ createdAt: dateFilter }).select('createdAt').lean(),
    ]);

    const totalStorageBytes = mediaAgg.reduce((sum, item) => sum + (item.totalBytes || 0), 0);
    const totalAdRevenue = paidAdsDocs.reduce((sum, ad) => sum + (Number(ad.budgetAmount) || 0), 0);
    const totalAdImpressions = paidAdsDocs.reduce((sum, ad) => sum + (Number(ad.impressions) || 0), 0);
    const totalAdClicks = paidAdsDocs.reduce((sum, ad) => sum + (Number(ad.clicks) || 0), 0);

    const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    let chartLabels = [];
    let chartPosts = [];
    let chartRevenue = [];

    if (period === 'week') {
        for (let i = 6; i >= 0; i--) {
            const d = new Date(validEnd.getTime() - i * 86400000);
            const key = d.toISOString().slice(0, 10);
            chartLabels.push(d.toLocaleDateString('en-US', { weekday: 'short' }));
            chartPosts.push(rangePosts.filter((p) => new Date(p.createdAt).toISOString().slice(0, 10) === key).length);
            chartRevenue.push(paidAdsDocs
                .filter((a) => new Date(a.paidAt || a.createdAt).toISOString().slice(0, 10) === key)
                .reduce((s, a) => s + (Number(a.budgetAmount) || 0), 0));
        }
    } else if (period === 'month') {
        const buckets = [
            { label: 'Wk 1', min: 1, max: 7 },
            { label: 'Wk 2', min: 8, max: 14 },
            { label: 'Wk 3', min: 15, max: 21 },
            { label: 'Wk 4', min: 22, max: 31 },
        ];
        chartLabels = buckets.map((b) => b.label);
        chartPosts = buckets.map((b) => rangePosts.filter((p) => {
            const day = new Date(p.createdAt).getDate();
            return day >= b.min && day <= b.max;
        }).length);
        chartRevenue = buckets.map((b) => paidAdsDocs.filter((a) => {
            const dt = new Date(a.paidAt || a.createdAt);
            const day = dt.getDate();
            return dt >= validStart && dt <= validEnd && day >= b.min && day <= b.max;
        }).reduce((s, a) => s + (Number(a.budgetAmount) || 0), 0));
    } else {
        const yr = validEnd.getFullYear();
        chartLabels = MONTH_NAMES;
        chartPosts = MONTH_NAMES.map((_, mIdx) => rangePosts.filter((p) => {
            const d = new Date(p.createdAt);
            return d.getFullYear() === yr && d.getMonth() === mIdx;
        }).length);
        chartRevenue = MONTH_NAMES.map((_, mIdx) => paidAdsDocs.filter((a) => {
            const d = new Date(a.paidAt || a.createdAt);
            return d.getFullYear() === yr && d.getMonth() === mIdx;
        }).reduce((s, a) => s + (Number(a.budgetAmount) || 0), 0));
    }

    const postBreakdown = { text: 0, photo: 0, video: 0, poll: 0, sponsored: 0, other: 0 };
    for (const row of postTypeAgg) {
        if (row._id in postBreakdown) postBreakdown[row._id] = row.count;
        else postBreakdown.other += row.count;
    }

    return {
        totalUsers,
        activeUsers24h,
        posts24h,
        postsInRange,
        openReports,
        totalGroups,
        totalPages,
        totalEvents,
        totalStorageBytes,
        mediaBreakdown: mediaAgg,
        recentLogs,
        pendingAdsCount,
        activeAdsCount,
        totalAdRevenue,
        totalAdImpressions,
        totalAdClicks,
        recentAdTransactions: paidAdsDocs.slice(0, 8),
        charts: {
            labels: chartLabels,
            postsSeries: chartPosts,
            revenueSeries: chartRevenue,
            postBreakdown,
        },
    };
}

async function moderateAdCampaign({ campaignId, actor, action, reason = '', req = null }) {
    const campaign = await AdCampaign.findById(campaignId);
    if (!campaign) throw new Error('Ad campaign not found.');

    const now = new Date();
    const before = { status: campaign.status, rejectionReason: campaign.rejectionReason };

    if (action === 'approve' || action === 'resume') {
        campaign.status = 'approved';
        campaign.reviewedBy = actor._id;
        campaign.reviewedAt = now;
        campaign.rejectionReason = '';
        if (!campaign.startsAt) campaign.startsAt = now;
        if (!campaign.endsAt || action === 'approve') {
            campaign.endsAt = new Date(now.getTime() + (campaign.durationDays || 7) * 86400000);
        }
        await campaign.save();
        await syncCampaignSponsoredPost(campaign);
        await createNotification({
            recipientId: campaign.advertiserId,
            actorId: actor._id,
            type: 'admin_alert',
            targetType: 'ad_campaign',
            targetId: campaign._id,
            message: `Your sponsored ad "${campaign.sponsorName}" was approved and is now live!`,
            actionUrl: '/ads',
        }).catch(() => {});
    } else if (action === 'reject') {
        campaign.status = 'rejected';
        campaign.rejectionReason = reason || 'Did not meet community ad guidelines.';
        campaign.reviewedBy = actor._id;
        campaign.reviewedAt = now;
        await campaign.save();
        await syncCampaignSponsoredPost(campaign);
        await createNotification({
            recipientId: campaign.advertiserId,
            actorId: actor._id,
            type: 'admin_alert',
            targetType: 'ad_campaign',
            targetId: campaign._id,
            message: `Sponsored ad "${campaign.sponsorName}" was rejected: ${campaign.rejectionReason}`,
            actionUrl: '/ads',
        }).catch(() => {});
    } else if (action === 'pause') {
        campaign.status = 'paused';
        await campaign.save();
        await syncCampaignSponsoredPost(campaign);
    } else if (action === 'delete') {
        if (campaign.linkedPostId) await Post.deleteOne({ _id: campaign.linkedPostId });
        if (campaign.mediaAssetId) await releaseMediaAsset(campaign.mediaAssetId).catch(() => {});
        await AdCampaign.deleteOne({ _id: campaign._id });
    } else {
        throw new Error('Unsupported ad moderation action.');
    }

    await logAudit({
        actor,
        action: `ad:${action}`,
        targetType: 'ad_campaign',
        targetId: campaign._id,
        before,
        after: { status: campaign.status, rejectionReason: campaign.rejectionReason },
        req,
    });

    return campaign;
}

async function resolveReport({ reportId, actor, action, note = '', req = null }) {
    const report = await Report.findById(reportId);
    if (!report) throw new Error('Report not found.');

    const before = { status: report.status, resolutionAction: report.resolutionAction };

    if (action === 'dismiss') {
        report.status = 'dismissed';
    } else {
        report.status = 'resolved';
    }
    report.resolutionAction = `${action}${note ? `: ${note}` : ''}`;
    report.resolvedBy = actor._id;
    report.resolvedAt = new Date();
    await report.save();

    if (action === 'hide_content') {
        if (report.targetType === 'post') await Post.updateOne({ _id: report.targetId }, { $set: { isHiddenByMod: true } });
        if (report.targetType === 'comment') await Comment.updateOne({ _id: report.targetId }, { $set: { isHiddenByMod: true } });
        if (report.targetType === 'album') await Album.updateOne({ _id: report.targetId }, { $set: { isHiddenByMod: true } });
    } else if (action === 'delete_content') {
        if (report.targetType === 'post') {
            const post = await Post.findByIdAndDelete(report.targetId);
            if (post?.media?.length) {
                for (const m of post.media) await releaseMediaAsset(m.assetId);
            }
        } else if (report.targetType === 'comment') {
            await Comment.findByIdAndDelete(report.targetId);
        } else if (report.targetType === 'album') {
            const album = await Album.findByIdAndDelete(report.targetId);
            if (album?.media?.length) {
                for (const m of album.media) await releaseMediaAsset(m.assetId);
            }
        } else if (report.targetType === 'group') {
            await Group.updateOne({ _id: report.targetId }, { $set: { isSuspended: true } });
        } else if (report.targetType === 'page') {
            await Page.updateOne({ _id: report.targetId }, { $set: { isSuspended: true } });
        } else if (report.targetType === 'event') {
            await Event.updateOne({ _id: report.targetId }, { $set: { isCancelled: true } });
        }
    } else if (action === 'warn_user' && report.targetOwnerId) {
        await createNotification({
            recipientId: report.targetOwnerId,
            actorId: actor._id,
            type: 'admin_alert',
            message: `Safety Warning: ${note || report.reason}`,
            actionUrl: '/privacy-and-terms',
        });
    } else if ((action === 'suspend_user' || action === 'ban_user') && report.targetOwnerId) {
        const target = await User.findById(report.targetOwnerId);
        if (target && target.role !== 'super_admin') {
            target.status = action === 'ban_user' ? 'banned' : 'suspended';
            target.suspendedUntil = action === 'suspend_user' ? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) : null;
            target.statusReason = note || report.reason;
            await target.save();
            await SessionActivity.updateMany({ userId: target._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
            await triggerEvent(CHANNELS.userPrivate(String(target._id)), 'account:force-logout', {
                reason: target.statusReason,
            });
        }
    }

    await logAudit({
        actor,
        action: `report:${action}`,
        targetType: report.targetType,
        targetId: report.targetId,
        before,
        after: { status: report.status, resolutionAction: report.resolutionAction },
        req,
    });

    const openReportsCount = await Report.countDocuments({ status: { $in: ['open', 'under_review'] } });
    await triggerEvent(CHANNELS.adminOps(), 'report:resolved', {
        reportId: String(report._id),
        status: report.status,
        action,
        openReportsCount,
    });

    return report;
}

async function updateUserGovernance({ actor, targetUserId, updates, req = null }) {
    const target = await User.findById(targetUserId);
    if (!target) throw new Error('Target user not found.');
    if (target.role === 'super_admin' && actor.role !== 'super_admin') {
        throw new Error('Cannot modify a super_admin account.');
    }

    const before = {
        role: target.role,
        status: target.status,
        isVerifiedBadge: target.isVerifiedBadge,
        planTier: target.planTier,
        customPermissions: target.customPermissions,
        deniedPermissions: target.deniedPermissions,
    };

    if (updates.role && updates.role !== target.role) {
        if (!canModifyTargetRole(actor, target, updates.role)) {
            throw new Error('Role escalation or peer-admin modification denied by RBAC policy.');
        }
        target.role = updates.role;
    }
    if (typeof updates.isVerifiedBadge === 'boolean') target.isVerifiedBadge = updates.isVerifiedBadge;
    if (updates.planTier && ['free', 'pro'].includes(updates.planTier)) target.planTier = updates.planTier;
    if (updates.status && ['active', 'suspended', 'banned'].includes(updates.status)) {
        target.status = updates.status;
        if (updates.status !== 'active') {
            await SessionActivity.updateMany({ userId: target._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
            await triggerEvent(CHANNELS.userPrivate(String(target._id)), 'account:force-logout', {
                reason: updates.statusReason || 'Account status updated by administrator.',
            });
        }
    }
    if (Array.isArray(updates.customPermissions)) target.customPermissions = updates.customPermissions;
    if (Array.isArray(updates.deniedPermissions)) target.deniedPermissions = updates.deniedPermissions;

    await target.save();

    await logAudit({
        actor,
        action: 'user:governance:update',
        targetType: 'user',
        targetId: target._id,
        before,
        after: {
            role: target.role,
            status: target.status,
            isVerifiedBadge: target.isVerifiedBadge,
            planTier: target.planTier,
            customPermissions: target.customPermissions,
            deniedPermissions: target.deniedPermissions,
        },
        req,
    });

    return target;
}

async function ensureRoleDefinitionsSeeded() {
    const entries = Object.entries(DEFAULT_ROLE_PERMISSIONS);
    for (const [name, permissions] of entries) {
        await Role.updateOne(
            { name },
            {
                $setOnInsert: {
                    name,
                    level: ROLE_LEVELS[name] || 0,
                    permissions,
                    isSystem: true,
                },
            },
            { upsert: true }
        );
    }
    invalidateRoleCache();
}

async function updatePlatformConfiguration({ actor, patch, req = null }) {
    const current = await PlatformConfig.findOneAndUpdate(
        { key: 'global' },
        { $set: patch },
        { upsert: true, new: true }
    );
    invalidateConfigCache();
    await logAudit({
        actor,
        action: 'platform:config:update',
        targetType: 'platform_config',
        targetId: 'global',
        after: patch,
        req,
    });
    return current;
}

module.exports = {
    logAudit,
    getDashboardTelemetry,
    resolveReport,
    updateUserGovernance,
    ensureRoleDefinitionsSeeded,
    updatePlatformConfiguration,
    moderateAdCampaign,
    cleanupOrphanedMedia,
    BlogPost,
    HelpArticle,
    ROLE_LEVELS,
};
