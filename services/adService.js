const { AdCampaign, Post, User } = require('../models');
const { createNotification } = require('./notificationService');
const { computeLocationRelevance, isValidCoordPair } = require('./locationService');
const { triggerEvent, CHANNELS } = require('../config/pusher');

const METRIC_FIELDS = {
    impressions: { counter: 'impressions', rateKey: 'costPerImpression', defaultCost: 0.05 },
    views: { counter: 'views', rateKey: 'costPerView', defaultCost: 0.10 },
    clicks: { counter: 'clicks', rateKey: 'costPerClick', defaultCost: 1 },
    engagements: { counter: 'engagements', rateKey: 'costPerEngagement', defaultCost: 0.5 },
};

/**
 * Sync linked Sponsored Post document with AdCampaign state, media (including boosted sourcePostId), and geo targeting.
 */
async function syncCampaignSponsoredPost(campaign) {
    if (!campaign) return null;
    const now = Date.now();
    const budgetRemaining = (Number(campaign.budgetAmount) || 0) - (Number(campaign.spentAmount) || 0);
    const isLive = campaign.status === 'approved'
        && budgetRemaining > 0
        && (!campaign.endsAt || new Date(campaign.endsAt).getTime() > now);

    let mediaArr = [];
    let pollObj = undefined;
    let externalVideoUrl = '';

    if (campaign.sourcePostId) {
        const srcPost = await Post.findById(campaign.sourcePostId).lean();
        if (srcPost) {
            mediaArr = Array.isArray(srcPost.media) ? srcPost.media : [];
            if (srcPost.type === 'poll' && srcPost.poll) pollObj = srcPost.poll;
            if (srcPost.externalVideoUrl) externalVideoUrl = srcPost.externalVideoUrl;
        }
    }
    if (campaign.imageUrl && mediaArr.length === 0) {
        mediaArr = [{ url: campaign.imageUrl, thumbUrl: campaign.imageUrl, mimeType: 'image/jpeg' }];
    }

    const locCheckIn = campaign.targetScope === 'targeted'
        ? (campaign.targetGeo?.label || (campaign.targetLocations || []).join(', '))
        : '';

    const postPayload = {
        authorId: campaign.advertiserId,
        type: 'sponsored',
        title: campaign.title || campaign.sponsorName,
        content: campaign.content,
        media: mediaArr,
        externalVideoUrl,
        ...(pollObj ? { poll: pollObj } : {}),
        audience: 'public',
        locationCheckIn: locCheckIn,
        ...(campaign.targetScope === 'targeted' && isValidCoordPair(campaign.targetGeo?.lat, campaign.targetGeo?.lng)
            ? {
                geo: {
                    lat: Number(campaign.targetGeo.lat),
                    lng: Number(campaign.targetGeo.lng),
                    label: campaign.targetGeo.label || locCheckIn,
                    city: campaign.targetGeo.city || '',
                    state: campaign.targetGeo.state || '',
                    country: campaign.targetGeo.country || '',
                    source: 'manual',
                },
            }
            : {}),
        category: (campaign.targetCategories && campaign.targetCategories[0]) || 'general',
        sponsoredMeta: {
            campaignId: campaign._id,
            sourcePostId: campaign.sourcePostId || null,
            sponsorName: campaign.sponsorName,
            sponsorLogoUrl: campaign.sponsorLogoUrl || '',
            footerNote: campaign.footerNote || campaign.title || '',
            ctaLabel: campaign.ctaLabel || 'Learn more',
            ctaUrl: campaign.ctaUrl || '#',
            targetScope: campaign.targetScope || 'all',
            targetLocations: campaign.targetLocations || [],
            targetGeo: campaign.targetGeo || undefined,
            placements: Array.isArray(campaign.placements) && campaign.placements.length
                ? campaign.placements
                : ['feed', 'right_rail', 'video_feed', 'discovery'],
            impressions: campaign.impressions || 0,
            views: campaign.views || 0,
            clicks: campaign.clicks || 0,
            engagements: campaign.engagements || 0,
            active: isLive,
            endsAt: campaign.endsAt || null,
        },
        isHiddenByMod: !isLive,
    };

    if (campaign.linkedPostId) {
        const updated = await Post.findByIdAndUpdate(
            campaign.linkedPostId,
            { $set: postPayload },
            { new: true }
        );
        if (updated) return updated;
    }

    const created = await Post.create(postPayload);
    campaign.linkedPostId = created._id;
    await campaign.save();
    return created;
}

/**
 * Finalize a paid Paystack ad campaign transaction idempotently.
 */
async function finalizeCampaignPayment(campaignId, { reference, autoApprove = false } = {}) {
    const campaign = await AdCampaign.findById(campaignId);
    if (!campaign) throw new Error('Ad campaign not found.');

    if (campaign.paymentStatus === 'paid') {
        return { campaign, duplicate: true };
    }

    const now = new Date();
    campaign.paymentStatus = 'paid';
    campaign.paymentReference = reference || campaign.paymentReference;
    campaign.paidAt = now;
    campaign.status = autoApprove ? 'approved' : 'pending_review';
    if (autoApprove) {
        campaign.startsAt = now;
        campaign.endsAt = new Date(now.getTime() + (campaign.durationDays || 7) * 86400000);
    }
    await campaign.save();

    if (autoApprove) {
        await syncCampaignSponsoredPost(campaign);
    } else {
        const admins = await User.find({
            role: { $in: ['admin', 'super_admin'] },
            status: 'active',
        }).select('_id').lean();
        for (const adm of admins) {
            await createNotification({
                recipientId: adm._id,
                actorId: campaign.advertiserId,
                type: 'admin_alert',
                targetType: 'ad_campaign',
                targetId: campaign._id,
                message: `New paid Sponsored Ad "${campaign.sponsorName}" awaits admin approval.`,
                actionUrl: '/admin#admin-tab-ads',
            }).catch(() => {});
        }
        await triggerEvent(CHANNELS.adminOps(), 'ad:pending', {
            campaignId: String(campaign._id),
            sponsorName: campaign.sponsorName,
            sponsorLogoUrl: campaign.sponsorLogoUrl || '',
        }).catch(() => {});
    }

    return { campaign, duplicate: false };
}

/**
 * Atomic Usage-Based Ad Fund Deduction Engine:
 * Deducts cost per impression / view / click / engagement against campaign.budgetAmount.
 * Automatically marks campaign completed & pauses delivery once funds are exhausted.
 */
async function trackAdMetric({ postId = null, campaignId = null, metric = 'impressions', viewerId = null }) {
    const spec = METRIC_FIELDS[metric] || METRIC_FIELDS.impressions;
    let resolvedCampaignId = campaignId;
    let resolvedPostId = postId;

    if (postId && !resolvedCampaignId) {
        const pDoc = await Post.findOne({ _id: postId, type: 'sponsored' })
            .select('_id authorId sponsoredMeta.campaignId')
            .lean();
        if (pDoc?.sponsoredMeta?.campaignId) {
            resolvedCampaignId = pDoc.sponsoredMeta.campaignId;
        }
    }

    if (!resolvedCampaignId) {
        if (resolvedPostId) {
            await Post.updateOne(
                { _id: resolvedPostId, type: 'sponsored' },
                { $inc: { [`sponsoredMeta.${spec.counter}`]: 1 } }
            );
        }
        return { billed: false, cost: 0 };
    }

    const campaign = await AdCampaign.findById(resolvedCampaignId);
    if (!campaign) return { billed: false, cost: 0 };

    if (!resolvedPostId && campaign.linkedPostId) {
        resolvedPostId = campaign.linkedPostId;
    }

    // Do not bill self-views/clicks by advertiser, and do not bill paused/completed campaigns
    if (viewerId && String(campaign.advertiserId) === String(viewerId)) {
        return { billed: false, cost: 0, remainingBalance: Math.max(0, (campaign.budgetAmount || 0) - (campaign.spentAmount || 0)) };
    }

    const now = new Date();
    if (campaign.status !== 'approved' || (campaign.endsAt && new Date(campaign.endsAt) <= now)) {
        return { billed: false, cost: 0, remainingBalance: Math.max(0, (campaign.budgetAmount || 0) - (campaign.spentAmount || 0)) };
    }

    const currentBudget = Number(campaign.budgetAmount) || 0;
    const currentSpent = Number(campaign.spentAmount) || 0;
    const remainingBefore = Math.max(0, currentBudget - currentSpent);
    if (remainingBefore <= 0) {
        campaign.status = 'completed';
        await campaign.save();
        await syncCampaignSponsoredPost(campaign);
        return { billed: false, cost: 0, exhausted: true, remainingBalance: 0 };
    }

    const unitCost = Math.max(0.001, Number(campaign.billingRates?.[spec.rateKey]) || spec.defaultCost);
    const charge = Math.round(Math.min(remainingBefore, unitCost) * 10000) / 10000;
    const nextSpent = Math.round((currentSpent + charge) * 10000) / 10000;
    const exhaustedNow = nextSpent >= currentBudget;

    const updated = await AdCampaign.findOneAndUpdate(
        {
            _id: campaign._id,
            status: 'approved',
            spentAmount: { $lt: currentBudget },
        },
        {
            $inc: {
                [spec.counter]: 1,
                spentAmount: charge,
            },
            ...(exhaustedNow ? { $set: { status: 'completed' } } : {}),
        },
        { new: true }
    );

    if (!updated) {
        return { billed: false, cost: 0, remainingBalance: 0 };
    }

    if (resolvedPostId) {
        await Post.updateOne(
            { _id: resolvedPostId, type: 'sponsored' },
            {
                $inc: { [`sponsoredMeta.${spec.counter}`]: 1 },
                ...(exhaustedNow ? { $set: { 'sponsoredMeta.active': false, isHiddenByMod: true } } : {}),
            }
        );
    }

    if (exhaustedNow) {
        await createNotification({
            recipientId: updated.advertiserId,
            actorId: updated.advertiserId,
            type: 'admin_alert',
            targetType: 'ad_campaign',
            targetId: updated._id,
            message: `Your ad "${updated.sponsorName}" has used 100% of its budget and completed.`,
            actionUrl: '/ads',
        }).catch(() => {});
    }

    return {
        billed: true,
        cost: charge,
        spentAmount: updated.spentAmount,
        remainingBalance: Math.max(0, updated.budgetAmount - updated.spentAmount),
        exhausted: exhaustedNow,
    };
}

/**
 * Multi-Placement Facebook-Style Ad Selector:
 * Filters active approved ads by placement (`feed`, `right_rail`, `video_feed`, `discovery`),
 * remaining funds, schedule, and location targeting (`all` vs city/state/country/Haversine).
 */
async function selectPlacementAds({ placement = 'right_rail', viewerId = null, viewerGeo = null, limit = 2 } = {}) {
    const now = new Date();
    const candidates = await AdCampaign.find({
        status: 'approved',
        paymentStatus: 'paid',
        $expr: { $lt: ['$spentAmount', '$budgetAmount'] },
        $or: [{ endsAt: null }, { endsAt: { $gt: now } }],
        placements: placement,
    })
        .sort({ updatedAt: -1 })
        .limit(20)
        .populate('advertiserId', 'firstName lastName username avatarUrl')
        .lean();

    if (!candidates.length) return [];

    const scored = [];
    for (const c of candidates) {
        if (viewerId && String(c.advertiserId?._id || c.advertiserId) === String(viewerId)) {
            // Still allow previewing in feed, slightly lower priority
        }
        let locBoost = 1.0;
        let matchesTarget = true;

        if (c.targetScope === 'targeted') {
            if (!viewerGeo) {
                matchesTarget = true;
                locBoost = 0.85;
            } else {
                const pseudoEntity = {
                    location: (c.targetLocations || []).join(' '),
                    geo: c.targetGeo || null,
                };
                const rel = computeLocationRelevance(pseudoEntity, viewerGeo);
                const locTokens = [
                    c.targetGeo?.city,
                    c.targetGeo?.state,
                    c.targetGeo?.country,
                    ...(c.targetLocations || []),
                ]
                    .filter(Boolean)
                    .map((s) => s.toLowerCase());
                const vHay = [viewerGeo.city, viewerGeo.state, viewerGeo.country, viewerGeo.label]
                    .filter(Boolean)
                    .join(' ')
                    .toLowerCase();
                const textMatch = locTokens.some((tok) => vHay.includes(tok));
                const geoClose = rel.distanceKm !== null && rel.distanceKm <= 120;
                matchesTarget = textMatch || geoClose || rel.boost > 1.0;
                locBoost = matchesTarget ? Math.max(rel.boost, 2.0) : 0;
            }
        }

        if (!matchesTarget) continue;

        const remainingRatio = c.budgetAmount > 0 ? Math.max(0.05, (c.budgetAmount - (c.spentAmount || 0)) / c.budgetAmount) : 1;
        const ctr = c.impressions > 0 ? (c.clicks || 0) / c.impressions : 0.02;
        const score = locBoost * (1 + remainingRatio) * (1 + ctr * 5);
        scored.push({ campaign: c, score });
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((s) => ({
        ...s.campaign,
        postId: s.campaign.linkedPostId ? String(s.campaign.linkedPostId) : '',
    }));
}

module.exports = {
    METRIC_FIELDS,
    syncCampaignSponsoredPost,
    finalizeCampaignPayment,
    trackAdMetric,
    selectPlacementAds,
};
