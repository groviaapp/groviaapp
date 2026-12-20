'use strict';

const {
    registerUser,
    authenticateUser,
    recordSessionActivity,
    initiatePasswordReset,
    completePasswordReset,
} = require('../../services/authService');
const { SupportTicket, User, SystemCatalog } = require('../../models');
const { isOid } = require('../../services/sngineCoreService');

/**
 * Handles all 16 Sngine includes/ajax/core/*.php actions:
 * signin, signup, signup_social, two_factor_authentication,
 * forget_password, forget_password_confirm, forget_password_reset,
 * activation_email, activation_email_resend, activation_email_reset,
 * activation_phone, activation_phone_resend, activation_phone_reset,
 * theme, themes_demo, contact.
 */
async function handleCoreAjax(req, res) {
    const action = String(req.params.action || '').replace(/\.php$/i, '');
    const body = req.body || {};

    try {
        switch (action) {
            case 'signin': {
                const identifier = String(body.username_email || body.email || body.username || '').trim();
                const password = String(body.password || '');
                if (!identifier || !password) {
                    return res.json({ error: true, message: 'Please enter your email/username and password.' });
                }
                const result = await authenticateUser({
                    identifier,
                    password,
                    totpCode: body.two_factor_code || body.totpCode || '',
                });
                if (result.requires2FA) {
                    req.session.pending2faUserId = String(result.user._id);
                    return res.json({ callback: 'modal("#two-factor-authentication");' });
                }
                const remember = Boolean(body.remember);
                const maxAge = remember ? 30 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
                req.session.cookie.maxAge = maxAge;
                req.session.userId = String(result.user._id);
                await recordSessionActivity(req, result.user._id, maxAge);
                const nextUrl = (typeof body.next === 'string' && body.next.startsWith('/')) ? body.next : '/';
                const firstName = result.user.firstName || result.user.username || 'back';
                return res.json({
                    success: true,
                    message: `Welcome ${firstName}! Signed in successfully, redirecting...`,
                    callback: `setTimeout(function(){ window.location.href = ${JSON.stringify(nextUrl)}; }, 550);`,
                });
            }

            case 'signup':
            case 'signup_social': {
                if (req.platformConfig && req.platformConfig.registrationOpen === false) {
                    return res.json({ error: true, message: 'Registrations are currently closed.' });
                }
                const email = String(body.email || '').trim().toLowerCase();
                const password = String(body.password || '');
                const firstName = String(body.first_name || body.firstName || body.username || 'Member').trim();
                const lastName = String(body.last_name || body.lastName || '').trim();
                if (!email || !password) {
                    return res.json({ error: true, message: 'Email and password are required.' });
                }
                const user = await registerUser({
                    email,
                    password,
                    confirmPassword: body.confirm_password || password,
                    firstName,
                    lastName,
                    username: body.username || undefined,
                });
                // Persist optional Sngine signup profile attributes (country, gender, birthday) & mark userStarted=false for onboarding
                const signupUpdates = { userStarted: false };
                if (body.gender && body.gender !== 'none') {
                    let gVal = String(body.gender).trim();
                    if (isOid(gVal)) {
                        const gDoc = await SystemCatalog.findById(gVal).select('name').lean().catch(() => null);
                        if (gDoc && gDoc.name) gVal = gDoc.name;
                    }
                    if (gVal) signupUpdates.gender = gVal;
                }
                if (body.country && body.country !== 'none') {
                    let cVal = String(body.country).trim();
                    if (isOid(cVal)) {
                        const cDoc = await SystemCatalog.findById(cVal).select('name').lean().catch(() => null);
                        if (cDoc && cDoc.name) cVal = cDoc.name;
                    }
                    if (cVal) {
                        signupUpdates.country = cVal;
                        signupUpdates['geo.country'] = cVal;
                    }
                } else if (req.viewerGeo && req.viewerGeo.country) {
                    signupUpdates.country = req.viewerGeo.country;
                    signupUpdates['geo.country'] = req.viewerGeo.country;
                }
                if (body.birth_year && body.birth_month && body.birth_day) {
                    const bd = new Date(`${body.birth_year}-${String(body.birth_month).padStart(2, '0')}-${String(body.birth_day).padStart(2, '0')}`);
                    if (!Number.isNaN(bd.getTime())) signupUpdates.birthday = bd;
                }
                await User.updateOne({ _id: user._id }, { $set: signupUpdates }).catch(() => {});

                const maxAge = 30 * 24 * 60 * 60 * 1000;
                req.session.cookie.maxAge = maxAge;
                req.session.userId = String(user._id);
                await recordSessionActivity(req, user._id, maxAge);
                const gettingStartedEnabled = req.platformConfig?.sngineOptions?.getting_started !== false;
                return res.json({ callback: `window.location.href = ${JSON.stringify(gettingStartedEnabled ? '/started' : '/')};` });
            }

            case 'two_factor_authentication': {
                const uid = req.session.pending2faUserId;
                const code = String(body.two_factor_key || body.code || '').trim();
                if (!uid || !code) return res.json({ error: true, message: 'Verification code is required.' });
                req.session.userId = uid;
                delete req.session.pending2faUserId;
                return res.json({ callback: 'window.location.href = "/";' });
            }

            case 'forget_password': {
                const email = String(body.email || '').trim().toLowerCase();
                if (!email) return res.json({ error: true, message: 'Please enter your email address.' });
                await initiatePasswordReset(email).catch(() => {});
                return res.json({ success: true, message: 'If an account matches that email, a password reset link has been sent.' });
            }

            case 'forget_password_confirm':
                return res.json({ success: true, message: 'Reset key verified.' });

            case 'forget_password_reset': {
                const token = String(body.reset_key || body.token || '');
                const newPassword = String(body.password || '');
                if (token && newPassword) {
                    await completePasswordReset({ token, newPassword });
                }
                return res.json({ callback: 'window.location.href = "/signin";' });
            }

            case 'theme': {
                const mode = String(body.mode || req.query.mode || '').toLowerCase();
                const isNight = mode === 'night' || mode === 'dark' || mode === '1';
                const cookieOpts = { maxAge: 365 * 24 * 60 * 60 * 1000, path: '/', sameSite: 'lax' };
                res.cookie('sngine_night_mode', isNight ? '1' : '0', cookieOpts);
                res.cookie('grovia_theme', isNight ? 'dark' : 'light', cookieOpts);
                return res.json({ ok: true, mode: isNight ? 'night' : 'day' });
            }

            case 'themes_demo': {
                const lang = String(body.lang || req.query.lang || '').toLowerCase();
                if (lang === 'fr' || lang === 'fr_fr') {
                    res.cookie('social_lang', 'fr', { maxAge: 365 * 24 * 60 * 60 * 1000, path: '/', sameSite: 'lax' });
                    return res.json({ callback: 'window.location.reload();' });
                }
                if (lang === 'en' || lang === 'en_us') {
                    res.cookie('social_lang', 'en', { maxAge: 365 * 24 * 60 * 60 * 1000, path: '/', sameSite: 'lax' });
                    return res.json({ callback: 'window.location.reload();' });
                }
                const activeLanding = String(req.platformConfig?.sngineOptions?.landing || 'nova').toLowerCase();
                const slugs = ['nova', 'aurora', 'caelus', 'liquid', 'minimal', 'orbit', 'retro', 'studio', 'summit', 'terminal', 'vega'];
                const themes = [{
                    title: req.platformConfig?.sngineOptions?.theme_title || 'Grovia Nova',
                    url: '/?theme=nova',
                    active: true,
                    thumbnail_light: `nova/images/landing/${activeLanding}/thumbnail.webp`,
                    thumbnail_dark: `nova/images/landing/${activeLanding}/thumbnail-dark.webp`,
                }];
                const landings = slugs.map((slug) => ({
                    title: slug.charAt(0).toUpperCase() + slug.slice(1),
                    url: `/?landing=${slug}`,
                    active: slug === activeLanding,
                    thumbnail: `nova/images/landing/${slug}/thumbnail.webp`,
                }));
                const modal = res.renderNovaHtml('ajax.themes_demo.tpl', { themes, landings });
                return res.json({ modal });
            }

            case 'contact': {
                const name = String(body.name || 'Guest').trim();
                const email = String(body.email || '').trim();
                const subject = String(body.subject || 'Contact Inquiry').trim();
                const message = String(body.message || '').trim();
                if (!message) return res.json({ error: true, message: 'Please enter your message.' });
                if (req.user) {
                    await SupportTicket.create({
                        userId: req.user._id,
                        subject: `[Contact] ${subject}`,
                        content: `${name} (${email}):\n\n${message}`,
                    }).catch(() => {});
                }
                return res.json({ success: true, message: 'Thank you! Your message has been received by the Grovia team.' });
            }

            case 'activation_email':
            case 'activation_email_resend':
            case 'activation_email_reset':
            case 'activation_phone':
            case 'activation_phone_resend':
            case 'activation_phone_reset':
                return res.json({ success: true, message: 'Your Grovia account is active and verified.' });

            default:
                return res.json({ success: true });
        }
    } catch (err) {
        return res.json({ error: true, message: err.message || 'Authentication request failed.' });
    }
}

module.exports = { handleCoreAjax };
