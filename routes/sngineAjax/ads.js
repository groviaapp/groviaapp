'use strict';

const { AdCampaign, Post, User, WalletTransaction } = require('../../models');
const { isOid } = require('../../services/sngineCoreService');

function resolveAdRates(req) {
    const sng = (req.platformConfig && req.platformConfig.sngineOptions) || {};
    const currency = req.viewerCurrency || sng.system_currency || 'NGN';
    const clickRate = Number(sng.ads_cost_click) > 0
        ? Number(sng.ads_cost_click)
        : (currency === 'USD' ? 0.05 : 5);
    const viewRate = Number(sng.ads_cost_view) > 0
        ? Number(sng.ads_cost_view)
        : (currency === 'USD' ? 0.01 : 1);
    return { currency, clickRate, viewRate };
}

/**
 * Handles Sngine includes/ajax/ads/*.php (campaign.php, click.php)
 * blended with Grovia's affordable NGN/USD ad billing & boost-post engine.
 */
async function handleAdsAjax(req, res) {
    const action = String(req.params.action || '').replace(/\.php$/i, '');
    const body = { ...(req.query || {}), ...(req.body || {}) };
    const viewer = req.user || null;
    const { currency, clickRate, viewRate } = resolveAdRates(req);

    try {
        if (action === 'click' || body.do === 'view' || body.do === 'impression') {
            const cid = String(body.id || body.campaign_id || '');
            if (isOid(cid)) {
                const ad = await AdCampaign.findById(cid);
                if (ad && ad.status === 'approved') {
                    const isClick = action === 'click';
                    const isView = !isClick;
                    let cost = 0;
                    if (isClick) {
                        ad.clicks = (ad.clicks || 0) + 1;
                        if (ad.biddingType !== 'view') {
                            cost = Number(ad.billingRates?.costPerClick || clickRate);
                        }
                    } else {
                        ad.impressions = (ad.impressions || 0) + 1;
                        ad.views = (ad.views || 0) + 1;
                        if (ad.biddingType === 'view') {
                            cost = Number(ad.billingRates?.costPerView || viewRate);
                        }
                    }
                    if (cost > 0) {
                        ad.spentAmount = Number(((ad.spentAmount || 0) + cost).toFixed(2));
                        if (ad.budgetAmount > 0 && ad.spentAmount >= ad.budgetAmount) {
                            ad.status = 'completed';
                        }
                        await User.updateOne(
                            { _id: ad.advertiserId, walletBalance: { $gte: cost } },
                            { $inc: { walletBalance: -cost } }
                        ).catch(() => {});
                    }
                    await ad.save();
                }
            }
            return res.json({ ok: true });
        }

        if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });
        const doAct = String(body.do || 'create');
        const id = String(body.id || '');

        if (doAct === 'delete' && isOid(id)) {
            await AdCampaign.deleteOne({ _id: id, advertiserId: viewer._id });
            return res.json({ callback: 'window.location.href = "/ads";' });
        }

        if ((doAct === 'stop' || doAct === 'resume') && isOid(id)) {
            await AdCampaign.updateOne(
                { _id: id, advertiserId: viewer._id },
                { $set: { status: doAct === 'stop' ? 'paused' : 'approved' } }
            );
            return res.json({ callback: 'window.location.reload();' });
        }

        if (doAct === 'potential_reach') {
            const total = await User.countDocuments({ status: 'active' });
            return res.json({ reach: Math.max(total, 50) });
        }

        const title = String(body.campaign_title || body.ads_title || '').trim();
        const sponsorName = String(body.ads_title || title || viewer.fullName || `${viewer.firstName || ''} ${viewer.lastName || ''}`.trim() || 'Grovia Sponsor').trim();
        const content = String(body.ads_description || body.content || title || sponsorName).trim();
        const biddingType = String(body.campaign_bidding || 'click') === 'view' ? 'view' : 'click';
        const budget = Math.max(currency === 'USD' ? 1 : 50, Number(body.campaign_budget || body.budgetAmount || (currency === 'USD' ? 10 : 500)));
        const startsAt = body.campaign_start_date ? new Date(body.campaign_start_date) : new Date();
        const endsAt = body.campaign_end_date ? new Date(body.campaign_end_date) : new Date(Date.now() + 7 * 86400000);
        const adsType = String(body.ads_type || 'url');
        const placement = String(body.ads_placement || 'newsfeed');
        const ctaUrl = String(body.ads_url || (adsType === 'page' && body.ads_page ? `/pages/${body.ads_page}` : (adsType === 'group' && body.ads_group ? `/groups/${body.ads_group}` : (adsType === 'event' && body.ads_event ? `/events/${body.ads_event}` : '/')))).trim();

        if (doAct === 'edit' && isOid(id)) {
            if (!title) return res.json({ error: true, message: 'Please enter a campaign title.' });
            await AdCampaign.updateOne(
                { _id: id, advertiserId: viewer._id },
                {
                    $set: {
                        title,
                        sponsorName,
                        content,
                        imageUrl: String(body.ads_image || ''),
                        ctaUrl: ctaUrl || '/',
                        biddingType,
                        adsType,
                        placement,
                        startsAt: Number.isNaN(startsAt.getTime()) ? new Date() : startsAt,
                        endsAt: Number.isNaN(endsAt.getTime()) ? new Date(Date.now() + 7 * 86400000) : endsAt,
                        budgetAmount: budget,
                        billingRates: {
                            costPerImpression: Number((viewRate / 2).toFixed(3)),
                            costPerView: viewRate,
                            costPerClick: clickRate,
                            costPerEngagement: Number((clickRate / 2).toFixed(2)),
                        },
                    },
                }
            );
            return res.json({ success: true, message: 'Campaign updated successfully!', callback: 'window.location.href = "/ads";' });
        }

        if (!title) {
            return res.json({ error: true, message: 'Please enter a title for your ad campaign.' });
        }

        const requiresApproval = Boolean(req.platformConfig?.sngineOptions?.ads_approval_enabled);
        const initialStatus = requiresApproval ? 'pending_review' : 'approved';
        const placementMap = {
            newsfeed: ['feed'],
            sidebar: ['right_rail'],
            both: ['feed', 'right_rail', 'video_feed', 'discovery'],
        };

        const campaign = await AdCampaign.create({
            advertiserId: viewer._id,
            title,
            sponsorName,
            content,
            imageUrl: String(body.ads_image || ''),
            ctaLabel: String(body.cta_label || 'Learn more'),
            ctaUrl: ctaUrl || '/',
            biddingType,
            adsType,
            placement,
            placements: placementMap[placement] || ['feed', 'right_rail'],
            startsAt: Number.isNaN(startsAt.getTime()) ? new Date() : startsAt,
            endsAt: Number.isNaN(endsAt.getTime()) ? new Date(Date.now() + 7 * 86400000) : endsAt,
            budgetAmount: budget,
            currency,
            billingRates: {
                costPerImpression: Number((viewRate / 2).toFixed(3)),
                costPerView: viewRate,
                costPerClick: clickRate,
                costPerEngagement: Number((clickRate / 2).toFixed(2)),
            },
            paymentStatus: 'paid',
            status: initialStatus,
        });

        if (isOid(body.boost_post_id)) {
            await Post.updateOne({ _id: body.boost_post_id, authorId: viewer._id }, { $set: { isBoosted: true } });
        }

        await WalletTransaction.create({
            userId: viewer._id,
            nodeType: 'ad',
            nodeId: campaign._id,
            type: 'out',
            amount: budget,
            currency: campaign.currency,
            status: requiresApproval ? 'pending' : 'completed',
            note: `Ad campaign: ${campaign.title} (${biddingType === 'view' ? 'Pay Per View' : 'Pay Per Click'})`,
        }).catch(() => {});

        return res.json({
            success: true,
            message: requiresApproval
                ? 'Campaign submitted for admin review!'
                : 'Campaign created and is now live!',
            callback: 'window.location.href = "/ads";',
            campaign_id: String(campaign._id),
        });
    } catch (err) {
        return res.json({ error: true, message: err.message || 'Ads action failed.' });
    }
}

module.exports = { handleAdsAjax };
