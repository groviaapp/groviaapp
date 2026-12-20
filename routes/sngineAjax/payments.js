'use strict';

const {
    User,
    Post,
    Movie,
    WalletTransaction,
    ProPackage,
    MonetizationPlan,
    FundingCampaign,
    MarketProduct,
    UserSocialMeta,
    Notification,
} = require('../../models');
const { getPaystackSettings, initializePaystackTransaction } = require('../../services/paystackService');
const { isOid } = require('../../services/sngineCoreService');

async function fulfillMarketplaceCheckout(buyerId, checkoutId = null, gateway = 'wallet', commissionPct = 5) {
    let checkoutMeta = null;
    if (checkoutId && isOid(checkoutId)) {
        checkoutMeta = await UserSocialMeta.findOne({ _id: checkoutId, userId: buyerId, metaType: 'market_checkout' });
    }
    const addr = (checkoutMeta && checkoutMeta.data && checkoutMeta.data.address) || {};
    const shippingSummary = [addr.address, addr.city, addr.country, addr.zip_code, addr.phone].filter(Boolean).join(', ') || 'Lagos, Nigeria';
    const prods = await MarketProduct.find({ 'cartItems.userId': buyerId });
    const createdOrders = [];
    let grandTotal = 0;

    for (const p of prods) {
        const myItem = p.cartItems.find((c) => String(c.userId) === String(buyerId));
        if (!myItem) continue;
        const qty = Math.max(1, Number(myItem.quantity || 1));
        const subTotal = Number((Number(p.price || 0) * qty).toFixed(2));
        const commission = Number(((subTotal * Math.max(0, commissionPct)) / 100).toFixed(2));
        const sellerNet = Math.max(0, Number((subTotal - commission).toFixed(2)));
        grandTotal += subTotal;

        const orderHash = `GRV-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
        p.orders.push({
            orderHash,
            buyerId,
            quantity: qty,
            subTotal,
            commission,
            total: subTotal,
            shippingAddress: shippingSummary,
            shippingAddressDetails: addr,
            status: 'placed',
            createdAt: new Date(),
        });
        if (Number(p.quantity || 0) > 0 && !p.isDigital) {
            p.quantity = Math.max(0, Number(p.quantity) - qty);
            if (p.quantity === 0) p.status = 'out_of_stock';
        }
        p.cartItems = p.cartItems.filter((c) => String(c.userId) !== String(buyerId));
        await p.save();
        createdOrders.push({ productId: String(p._id), orderHash, total: subTotal });

        if (sellerNet > 0 && p.sellerId && String(p.sellerId) !== String(buyerId)) {
            await User.updateOne({ _id: p.sellerId }, { $inc: { marketBalance: sellerNet } }).catch(() => {});
            await Notification.create({
                recipientId: p.sellerId,
                latestActorId: buyerId,
                actorIds: [buyerId],
                type: 'celebration',
                message: `You received a new Marketplace order (#${orderHash}) for ${p.name}!`,
                actionUrl: '/market/sales',
            }).catch(() => {});
        }
    }

    if (checkoutMeta) {
        checkoutMeta.status = 'completed';
        checkoutMeta.data = { ...(checkoutMeta.data || {}), gateway, completedAt: new Date(), orders: createdOrders };
        await checkoutMeta.save();
    }
    return { createdOrders, grandTotal };
}

/**
 * Handles ALL Sngine payments & monetization AJAX actions:
 * paystack, wallet, bank, trial, tips, plans, monetization.
 */
async function handlePaymentsAjax(req, res) {
    const action = String(req.params.action || '').replace(/\.php$/i, '');
    const body = { ...(req.query || {}), ...(req.body || {}) };
    const viewer = req.user || null;
    if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });

    try {
        // 1. Free package activation (Try Now)
        if (action === 'trial' || body.do === 'try_package') {
            const pid = String(body.package_id || body.id || '');
            const pkg = isOid(pid) ? await ProPackage.findById(pid) : null;
            if (!pkg) return res.json({ error: true, message: 'Package not found.' });
            if (Number(pkg.price || 0) > 0) return res.json({ error: true, message: 'This package requires payment.' });
            await User.updateOne(
                { _id: viewer._id },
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
            return res.json({ callback: 'window.location.href = "/settings/membership";' });
        }

        // 2. Bank Transfer submission (goes to AdminCP -> /admincp/bank for approval!)
        if (action === 'bank') {
            const amount = Math.max(100, Number(body.price || body.amount || 1000));
            const receipt = String(body.bank_receipt || body.receipt || body.reference || body.photo || '').trim();
            if (!receipt) return res.json({ error: true, message: 'Please provide your transfer reference or receipt.' });
            await WalletTransaction.create({
                userId: viewer._id,
                nodeType: 'bank_transfer',
                nodeId: isOid(body.id) ? body.id : null,
                type: 'in',
                amount,
                currency: req.viewerCurrency || 'NGN',
                gateway: 'bank',
                bankReceiptUrl: receipt,
                reference: `GRV-BNK-${Date.now().toString(36).toUpperCase()}`,
                status: 'pending',
                note: `Bank transfer (${body.handle || 'wallet'})`,
            });
            return res.json({ success: true, message: 'Bank transfer submitted! An administrator will verify and credit your account shortly.' });
        }

        // 3. Paystack online checkout
        if (action === 'paystack' || body.method === 'paystack') {
            const ps = getPaystackSettings(req.platformConfig);
            const rawHandle = String(body.handle || 'wallet');
            const nodeTypeMap = {
                wallet: 'recharge',
                packages: 'package',
                package: 'package',
                marketplace: 'marketplace',
                donate: 'donate',
                movies: 'movie',
                paid_post: 'paid_post',
                monetization: 'subscribe',
            };
            const amount = Math.max(1, Number(body.price || body.amount || 1000));
            const currency = String(req.viewerCurrency || ps.currency || 'NGN').toUpperCase();
            if (!ps.secretKey) {
                return res.json({
                    error: true,
                    message: 'Paystack keys are not configured yet. Please pay with your Grovia Wallet, submit a Bank Transfer, or configure Paystack in AdminCP -> Payments.',
                });
            }
            const ref = `GRV-PAY-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
            await WalletTransaction.create({
                userId: viewer._id,
                nodeType: nodeTypeMap[rawHandle] || 'recharge',
                nodeId: isOid(body.id) ? body.id : null,
                type: 'in',
                amount,
                currency,
                gateway: 'paystack',
                reference: ref,
                status: 'pending',
                meta: { handle: rawHandle, targetId: String(body.id || '') },
            });
            try {
                const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
                const host = req.headers['x-forwarded-host'] || req.get('host');
                const init = await initializePaystackTransaction({
                    secretKey: ps.secretKey,
                    email: viewer.email,
                    amountMajor: amount,
                    currency,
                    reference: ref,
                    callbackUrl: `${proto}://${host}/wallet?ref=${encodeURIComponent(ref)}`,
                    metadata: { handle: rawHandle, id: String(body.id || ''), userId: String(viewer._id) },
                });
                if (!init || !init.ok || !init.authorizationUrl) {
                    await WalletTransaction.updateOne({ reference: ref }, { $set: { status: 'failed' } }).catch(() => {});
                    return res.json({
                        error: true,
                        message: (init && init.message) || 'Paystack transaction initialization failed. Please try again or use Wallet / Bank Transfer.',
                    });
                }
                return res.json({ callback: `window.location.href = ${JSON.stringify(init.authorizationUrl)};` });
            } catch (payErr) {
                await WalletTransaction.updateOne({ reference: ref }, { $set: { status: 'failed' } }).catch(() => {});
                return res.json({
                    error: true,
                    message: payErr.message || 'Paystack checkout connection failed. Please use Wallet or Bank Transfer.',
                });
            }
        }

        // 4. Tips to creators (atomic debit)
        if (action === 'tips' || body.do === 'send_tip') {
            const amount = Number(body.amount || body.price || 0);
            const targetId = String(body.id || body.user_id || '');
            if (amount <= 0 || !isOid(targetId)) return res.json({ error: true, message: 'Enter a valid tip amount.' });
            const debited = await User.findOneAndUpdate(
                { _id: viewer._id, walletBalance: { $gte: amount } },
                { $inc: { walletBalance: -amount } },
                { returnDocument: 'after' }
            );
            if (!debited) return res.json({ error: true, message: 'Insufficient wallet balance. Add funds to your wallet first.' });
            const commissionPct = Number(req.platformConfig?.sngineOptions?.tips_commission || 5);
            const creatorNet = Number((amount * (1 - commissionPct / 100)).toFixed(2));
            await User.updateOne({ _id: targetId }, { $inc: { monetizationBalance: creatorNet } });
            await WalletTransaction.create({ userId: viewer._id, counterpartyId: targetId, nodeType: 'tip', type: 'out', amount, gateway: 'wallet', status: 'completed' });
            return res.json({ success: true, message: `Tip sent successfully!` });
        }

        // 5. Wallet operations (transfer, package buy, donate, paid post, movie buy, monetization subscribe, marketplace, credit withdrawals)
        if (action === 'wallet' || action === 'wallet_transfer') {
            const doAct = String(body.do || action);
            const freshMe = await User.findById(viewer._id);
            const amount = Number(body.amount || body.price || 0);

            if (doAct === 'wallet_transfer') {
                if (amount <= 0) return res.json({ error: true, message: 'Enter a valid amount.' });
                let targetUser = isOid(body.send_to_id) ? await User.findById(body.send_to_id) : null;
                if (!targetUser && body.send_to) {
                    const q = String(body.send_to).trim().toLowerCase();
                    targetUser = await User.findOne({ $or: [{ username: q }, { email: q }] });
                }
                if (!targetUser) return res.json({ error: true, message: 'Recipient user not found.' });
                if (String(targetUser._id) === String(viewer._id)) return res.json({ error: true, message: 'You cannot transfer to yourself.' });
                const debited = await User.findOneAndUpdate(
                    { _id: viewer._id, walletBalance: { $gte: amount } },
                    { $inc: { walletBalance: -amount } },
                    { returnDocument: 'after' }
                );
                if (!debited) return res.json({ error: true, message: 'Insufficient wallet balance.' });
                await User.updateOne({ _id: targetUser._id }, { $inc: { walletBalance: amount } });
                await WalletTransaction.create([
                    { userId: viewer._id, counterpartyId: targetUser._id, nodeType: 'transfer', type: 'out', amount, gateway: 'wallet', status: 'completed' },
                    { userId: targetUser._id, counterpartyId: viewer._id, nodeType: 'transfer', type: 'in', amount, gateway: 'wallet', status: 'completed' },
                ]);
                return res.json({ callback: `window.location.href = "/wallet?transferred=${amount}";` });
            }

            if (doAct === 'wallet_package_payment' && isOid(body.package_id || body.id)) {
                const pkg = await ProPackage.findById(body.package_id || body.id);
                if (!pkg) return res.json({ error: true, message: 'Package not found.' });
                const total = Number(pkg.price || 0);
                const debited = await User.findOneAndUpdate(
                    { _id: viewer._id, walletBalance: { $gte: total } },
                    {
                        $inc: { walletBalance: -total, pointsBalance: Number(pkg.pointsBonus || 0) },
                        $set: {
                            planTier: 'pro',
                            packageId: pkg._id,
                            isVerifiedBadge: Boolean(pkg.verificationBadgeEnabled),
                            packageSubscribedAt: new Date(),
                        },
                    },
                    { returnDocument: 'after' }
                );
                if (!debited) {
                    return res.json({ error: true, message: 'Insufficient wallet balance. Recharge via Paystack or Bank Transfer first.' });
                }
                await WalletTransaction.create({ userId: viewer._id, nodeType: 'package', nodeId: pkg._id, type: 'out', amount: total, gateway: 'wallet', status: 'completed' });
                return res.json({ callback: `window.location.href = "/wallet?pkg_paid=${total}";` });
            }

            if (doAct === 'wallet_donate' && isOid(body.post_id || body.id)) {
                if (amount <= 0) return res.json({ error: true, message: 'Invalid donation amount.' });
                const debited = await User.findOneAndUpdate(
                    { _id: viewer._id, walletBalance: { $gte: amount } },
                    { $inc: { walletBalance: -amount } },
                    { returnDocument: 'after' }
                );
                if (!debited) return res.json({ error: true, message: 'Insufficient wallet balance.' });
                await FundingCampaign.updateOne(
                    { _id: body.post_id || body.id },
                    { $inc: { raisedAmount: amount }, $push: { donors: { userId: viewer._id, amount } } }
                );
                await WalletTransaction.create({ userId: viewer._id, nodeType: 'donate', nodeId: body.post_id || body.id, type: 'out', amount, gateway: 'wallet', status: 'completed' });
                return res.json({ callback: 'window.location.reload();' });
            }

            if (doAct === 'wallet_movie_payment' && isOid(body.id)) {
                const movie = await Movie.findById(body.id);
                if (!movie) return res.json({ error: true, message: 'Movie not found.' });
                const price = Number(movie.price || 0);
                const debited = await User.findOneAndUpdate(
                    { _id: viewer._id, walletBalance: { $gte: price } },
                    { $inc: { walletBalance: -price } },
                    { returnDocument: 'after' }
                );
                if (!debited) return res.json({ error: true, message: 'Insufficient wallet balance.' });
                movie.purchasedBy.push({ userId: viewer._id, purchasedAt: new Date() });
                await movie.save();
                await WalletTransaction.create({ userId: viewer._id, nodeType: 'movie', nodeId: movie._id, type: 'out', amount: price, gateway: 'wallet', status: 'completed' });
                return res.json({ callback: 'window.location.reload();' });
            }

            if (doAct === 'wallet_paid_post' && isOid(body.id || body.post_id)) {
                const post = await Post.findById(body.id || body.post_id);
                if (!post) return res.json({ error: true, message: 'Post not found.' });
                const price = Number(post.paidPrice || amount || 0);
                const debited = await User.findOneAndUpdate(
                    { _id: viewer._id, walletBalance: { $gte: price } },
                    { $inc: { walletBalance: -price } },
                    { returnDocument: 'after' }
                );
                if (!debited) return res.json({ error: true, message: 'Insufficient wallet balance.' });
                await User.updateOne({ _id: post.authorId }, { $inc: { monetizationBalance: price } });
                await WalletTransaction.create({ userId: viewer._id, counterpartyId: post.authorId, nodeType: 'paid_post', nodeId: post._id, type: 'out', amount: price, gateway: 'wallet', status: 'completed' });
                return res.json({ callback: 'window.location.reload();' });
            }

            if (doAct === 'wallet_monetization_payment' && isOid(body.id)) {
                const plan = await MonetizationPlan.findById(body.id);
                if (!plan) return res.json({ error: true, message: 'Subscription plan not found.' });
                const price = Number(plan.price || 0);
                const debited = await User.findOneAndUpdate(
                    { _id: viewer._id, walletBalance: { $gte: price } },
                    { $inc: { walletBalance: -price } },
                    { returnDocument: 'after' }
                );
                if (!debited) return res.json({ error: true, message: 'Insufficient wallet balance.' });
                await User.updateOne({ _id: plan.creatorId }, { $inc: { monetizationBalance: price } });
                await WalletTransaction.create({ userId: viewer._id, counterpartyId: plan.creatorId, nodeType: 'subscribe', nodeId: plan._id, type: 'out', amount: price, gateway: 'wallet', status: 'completed' });
                return res.json({ callback: 'window.location.reload();' });
            }

            if (doAct === 'wallet_marketplace') {
                const prods = await MarketProduct.find({ 'cartItems.userId': viewer._id });
                if (!prods.length) {
                    return res.json({ error: true, message: 'Your shopping cart is empty.' });
                }
                const checkoutMeta = isOid(body.id)
                    ? await UserSocialMeta.findOne({ _id: body.id, userId: viewer._id, metaType: 'market_checkout' }).lean()
                    : null;
                const computedTotal = prods.reduce((s, p) => {
                    const it = p.cartItems.find((c) => String(c.userId) === String(viewer._id));
                    return s + Number(p.price || 0) * Math.max(1, Number(it ? it.quantity : 1));
                }, 0);
                const total = Number(checkoutMeta?.data?.total ?? computedTotal);
                if (total > 0) {
                    const debited = await User.findOneAndUpdate(
                        { _id: viewer._id, walletBalance: { $gte: total } },
                        { $inc: { walletBalance: -total } },
                        { returnDocument: 'after' }
                    );
                    if (!debited) {
                        return res.json({ error: true, message: 'Insufficient wallet balance. Recharge your wallet via Paystack or Bank Transfer first.' });
                    }
                    await WalletTransaction.create({
                        userId: viewer._id,
                        nodeType: 'marketplace',
                        nodeId: isOid(body.id) ? body.id : null,
                        type: 'out',
                        amount: total,
                        gateway: 'wallet',
                        status: 'completed',
                    });
                }
                const commissionPct = Number(req.platformConfig?.sngineOptions?.market_commission || 5);
                await fulfillMarketplaceCheckout(viewer._id, isOid(body.id) ? body.id : null, 'wallet', commissionPct);
                return res.json({ callback: 'window.location.href = "/market/orders";' });
            }

            // Credit-to-Wallet transfers (atomic debit from source balance)
            const creditMap = {
                wallet_withdraw_affiliates: { field: 'affiliateBalance', node: 'affiliates', rate: 1 },
                wallet_withdraw_points: { field: 'pointsBalance', node: 'points', rate: 1 / Math.max(1, Number(req.platformConfig?.sngineOptions?.points_per_currency || 100)) },
                wallet_withdraw_market: { field: 'marketBalance', node: 'market', rate: 1 },
                wallet_withdraw_funding: { field: 'fundingBalance', node: 'funding', rate: 1 },
                wallet_withdraw_monetization: { field: 'monetizationBalance', node: 'monetization', rate: 1 },
            };
            if (creditMap[doAct]) {
                const cfg = creditMap[doAct];
                if (amount <= 0) return res.json({ error: true, message: 'Enter a valid amount.' });
                const credited = Number((amount * cfg.rate).toFixed(2));
                const debited = await User.findOneAndUpdate(
                    { _id: viewer._id, [cfg.field]: { $gte: amount } },
                    { $inc: { [cfg.field]: -amount, walletBalance: credited } },
                    { returnDocument: 'after' }
                );
                if (!debited) return res.json({ error: true, message: 'Insufficient credit balance.' });
                await WalletTransaction.create({ userId: viewer._id, nodeType: cfg.node, type: 'in', amount: credited, gateway: 'wallet', status: 'completed' });
                return res.json({ callback: `window.location.href = "/wallet?replenished=${credited}";` });
            }

            return res.json({ success: true, message: 'Wallet transaction processed.' });
        }

        // 6. Creator Monetization Plans CRUD
        if (action === 'plans' || action === 'monetization' || action === 'controller') {
            if (body.do === 'add') {
                await MonetizationPlan.create({
                    creatorId: viewer._id,
                    nodeId: viewer._id,
                    nodeType: body.node_type || 'user',
                    title: String(body.title || 'VIP Supporter').trim(),
                    price: Number(body.price || 1000),
                    periodNum: Number(body.period_num || 1),
                    period: body.period || 'month',
                    customDescription: String(body.custom_description || ''),
                });
                return res.json({ callback: 'window.location.reload();' });
            }
            if (body.do === 'edit' && isOid(body.id)) {
                await MonetizationPlan.updateOne(
                    { _id: body.id, creatorId: viewer._id },
                    {
                        $set: {
                            title: String(body.title || 'VIP Supporter').trim(),
                            price: Number(body.price || 1000),
                            periodNum: Number(body.period_num || 1),
                            period: body.period || 'month',
                            customDescription: String(body.custom_description || ''),
                        },
                    }
                );
                return res.json({ callback: 'window.location.reload();' });
            }
            if (body.do === 'delete' && isOid(body.id)) {
                await MonetizationPlan.deleteOne({ _id: body.id, creatorId: viewer._id });
                return res.json({ callback: 'window.location.reload();' });
            }
            const plans = await MonetizationPlan.find({ active: true }).limit(20).lean();
            const modal = res.renderNovaHtml('ajax.monetization.plans.tpl', {
                monetization_plans: plans.map((p) => ({
                    plan_id: String(p._id),
                    title: p.title,
                    price: p.price,
                    discounted_price: p.discountedPrice || 0,
                    period_num: p.periodNum,
                    period: p.period,
                    custom_description: p.customDescription,
                })),
            });
            return res.json({ modal });
        }

        return res.json({ ok: true });
    } catch (err) {
        return res.json({ error: true, message: err.message || 'Payment action failed.' });
    }
}

module.exports = { handlePaymentsAjax, fulfillMarketplaceCheckout };
