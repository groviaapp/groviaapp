const crypto = require('crypto');
const env = require('../config/env');

function getCallbackSigningSecret() {
    return env.sessionSecret || 'social-paystack-callback-secret';
}

/**
 * Resolve Paystack configuration from Admin PlatformConfig first, falling back to environment variables.
 */
function convertAdAmount(amount, fromCurrency = 'NGN', toCurrency = 'NGN', ngnPerUsdRate = 1600, minAmount = 0) {
    const val = Number(amount) || 0;
    const rate = Math.max(100, Number(ngnPerUsdRate) || 1600);
    const from = String(fromCurrency || 'NGN').toUpperCase();
    const to = String(toCurrency || 'NGN').toUpperCase();
    if (from === to) return Math.max(minAmount, val);
    let converted = val;
    if (from === 'NGN' && to === 'USD') {
        converted = val / rate;
    } else if (from === 'USD' && to === 'NGN') {
        converted = val * rate;
    }
    if (to === 'USD') {
        const decimals = converted >= 0.5 ? 2 : 4;
        const factor = Math.pow(10, decimals);
        return Math.max(minAmount, Math.round(converted * factor) / factor);
    }
    const factor = converted >= 10 ? 1 : 2;
    const scale = Math.pow(10, factor);
    return Math.max(minAmount, Math.round(converted * scale) / scale);
}

function getPricingForCurrency(paystackCfg = {}, targetCurrency = null) {
    const baseCurrency = String(paystackCfg.currency || 'NGN').toUpperCase();
    const rate = Math.max(100, Number(paystackCfg.ngnPerUsdRate) || 1600);
    const desired = String(targetCurrency || baseCurrency).toUpperCase();
    const currency = (desired === 'USD' || desired === 'NGN') ? desired : baseCurrency;
    const symbol = currency === 'USD' ? '$' : (currency === 'NGN' ? '₦' : `${currency} `);
    return {
        currency,
        symbol,
        ngnPerUsdRate: rate,
        adDailyRate: convertAdAmount(paystackCfg.adDailyRate || 100, baseCurrency, currency, rate, currency === 'USD' ? 0.5 : 10),
        adCostPerImpression: convertAdAmount(paystackCfg.adCostPerImpression || 0.05, baseCurrency, currency, rate, 0.001),
        adCostPerView: convertAdAmount(paystackCfg.adCostPerView || 0.10, baseCurrency, currency, rate, 0.001),
        adCostPerClick: convertAdAmount(paystackCfg.adCostPerClick || 1, baseCurrency, currency, rate, 0.01),
        adCostPerEngagement: convertAdAmount(paystackCfg.adCostPerEngagement || 0.5, baseCurrency, currency, rate, 0.005),
    };
}

function getPaystackSettings(platformConfig = null) {
    const p = platformConfig?.payments || {};
    const publicKey = String(p.paystackPublicKey || env.paystack?.publicKey || '').trim();
    const secretKey = String(p.paystackSecretKey || env.paystack?.secretKey || '').trim();
    const enabled = Boolean(p.paystackEnabled || (secretKey && !Object.prototype.hasOwnProperty.call(p, 'paystackEnabled')));
    const currency = String(p.currency || 'NGN').toUpperCase();
    const ngnPerUsdRate = Math.max(100, Number(p.ngnPerUsdRate) || 1600);
    const adDailyRate = Math.max(10, Number(p.adDailyRate) || 100);
    const adCostPerImpression = Math.max(0.001, Number(p.adCostPerImpression) || 0.05);
    const adCostPerView = Math.max(0.001, Number(p.adCostPerView) || 0.10);
    const adCostPerClick = Math.max(0.01, Number(p.adCostPerClick) || 1);
    const adCostPerEngagement = Math.max(0.01, Number(p.adCostPerEngagement) || 0.5);
    const adAutoApprovePaid = Boolean(p.adAutoApprovePaid);

    return {
        enabled,
        publicKey,
        secretKey,
        hasSecretKey: Boolean(secretKey),
        isTestMode: publicKey.startsWith('pk_test_') || secretKey.startsWith('sk_test_'),
        currency,
        ngnPerUsdRate,
        adDailyRate,
        adCostPerImpression,
        adCostPerView,
        adCostPerClick,
        adCostPerEngagement,
        adAutoApprovePaid,
    };
}

function signPaystackCallback({ purpose = 'ad_campaign', campaignId, amount, reference = '' }) {
    const payload = `${purpose}|${String(campaignId)}|${Number(amount).toFixed(2)}|${reference}`;
    return crypto.createHmac('sha256', getCallbackSigningSecret()).update(payload).digest('hex').slice(0, 32);
}

function verifyPaystackCallback({ purpose = 'ad_campaign', campaignId, amount, reference = '', sig }) {
    if (!sig || !campaignId) return false;
    const expected = signPaystackCallback({ purpose, campaignId, amount, reference });
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(String(sig), 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Initialize a Paystack Checkout transaction (exact server-to-server flow from DoctorHub).
 */
async function initializePaystackTransaction({
    secretKey,
    email,
    amountMajor,
    currency = 'NGN',
    reference,
    callbackUrl,
    metadata = {},
}) {
    if (!secretKey) {
        return { ok: false, message: 'Paystack secret key is not configured by Admin.' };
    }
    if (!email) {
        return { ok: false, message: 'Advertiser email is required for Paystack checkout.' };
    }
    const amountKobo = Math.round(Number(amountMajor) * 100);
    if (!Number.isFinite(amountKobo) || amountKobo <= 0) {
        return { ok: false, message: 'Invalid payment amount.' };
    }

    const res = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${secretKey}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            email,
            amount: amountKobo,
            currency: String(currency || 'NGN').toUpperCase(),
            reference,
            callback_url: callbackUrl,
            metadata,
        }),
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.status || !json.data?.authorization_url) {
        return {
            ok: false,
            message: json.message || 'Paystack transaction initialization failed.',
        };
    }

    return {
        ok: true,
        authorizationUrl: json.data.authorization_url,
        accessCode: json.data.access_code || '',
        reference: json.data.reference || reference,
    };
}

/**
 * Verify a Paystack transaction directly with Paystack API (/transaction/verify/:reference).
 */
async function verifyPaystackTransaction({ secretKey, reference, expectedAmountMajor = 0 }) {
    if (!secretKey || !reference) {
        return { verified: false, reason: 'Missing Paystack reference or secret key.' };
    }
    const res = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
        headers: {
            Authorization: `Bearer ${secretKey}`,
        },
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.status || json.data?.status !== 'success') {
        return {
            verified: false,
            reason: json.message || 'Paystack transaction was not successful.',
        };
    }
    const paidMajor = Math.round(Number(json.data.amount || 0)) / 100;
    if (expectedAmountMajor > 0 && paidMajor + 0.01 < expectedAmountMajor) {
        return {
            verified: false,
            reason: 'Verified Paystack amount is less than expected campaign budget.',
        };
    }
    return {
        verified: true,
        reference: json.data.reference || reference,
        paidAmount: paidMajor || expectedAmountMajor,
        currency: json.data.currency || 'NGN',
        paidAt: json.data.paid_at ? new Date(json.data.paid_at) : new Date(),
    };
}

module.exports = {
    convertAdAmount,
    getPricingForCurrency,
    getPaystackSettings,
    signPaystackCallback,
    verifyPaystackCallback,
    initializePaystackTransaction,
    verifyPaystackTransaction,
};
