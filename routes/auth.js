const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const { User, SessionActivity } = require('../models');
const { requireAuth, isJsonRequest } = require('../middleware/auth');
const { authLimiter } = require('../middleware/rateLimit');
const { validateBody } = require('../middleware/validate');
const { sha256Hex } = require('../utils/crypto');
const {
    PASSWORD_POLICY_RE,
    recordSessionActivity,
    registerUser,
    authenticateUser,
    beginTwoFactorSetup,
    confirmTwoFactorSetup,
    disableTwoFactor,
    initiatePasswordReset,
    completePasswordReset,
} = require('../services/authService');

const signUpSchema = z.object({
    email: z.string().email(),
    password: z.string().min(8),
    confirmPassword: z.string().optional(),
    firstName: z.string().max(60).optional(),
    lastName: z.string().max(60).optional(),
    keepSignedIn: z.union([z.boolean(), z.string()]).optional(),
});

const signInSchema = z.object({
    email: z.string().min(2),
    password: z.string().min(1),
    rememberMe: z.union([z.boolean(), z.string()]).optional(),
    totpCode: z.string().optional(),
});

function respondSuccess(req, res, payload, redirectPath = '/') {
    if (isJsonRequest(req)) {
        return res.json({ ok: true, ...payload });
    }
    return res.redirect(redirectPath);
}

function respondError(req, res, status, message, viewName = null) {
    if (isJsonRequest(req)) {
        return res.status(status).json({ ok: false, error: message });
    }
    if (viewName) {
        return res.status(status).render(viewName, {
            authError: message,
            emailValue: req.body?.email || '',
            nextUrl: typeof req.body?.next === 'string' && req.body.next.startsWith('/') ? req.body.next : '',
        });
    }
    return res.status(status).send(message);
}

router.post('/sign-up', authLimiter, validateBody(signUpSchema), async (req, res) => {
    try {
        if (req.platformConfig && !req.platformConfig.registrationOpen) {
            return respondError(req, res, 403, 'New registrations are currently closed by administrator.', 'sign-up-advance');
        }
        const user = await registerUser(req.validated);
        const remember = Boolean(req.validated.keepSignedIn);
        const maxAge = remember ? 30 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
        req.session.cookie.maxAge = maxAge;
        req.session.userId = String(user._id);
        await recordSessionActivity(req, user._id, maxAge);
        return respondSuccess(req, res, { redirect: '/', userId: String(user._id) }, '/');
    } catch (err) {
        return respondError(req, res, 400, err.message, 'sign-up-advance');
    }
});

router.post('/sign-in', authLimiter, validateBody(signInSchema), async (req, res) => {
    try {
        const result = await authenticateUser({
            identifier: req.validated.email,
            password: req.validated.password,
            totpCode: req.validated.totpCode,
        });

        if (result.requires2FA) {
            if (isJsonRequest(req)) {
                return res.status(200).json({ ok: true, requires2FA: true });
            }
            const nextUrl = typeof req.body.next === 'string' && req.body.next.startsWith('/') ? req.body.next : '';
            return res.status(200).render('sign-in-advance', { requires2FA: true, emailValue: req.validated.email, nextUrl });
        }

        const remember = Boolean(req.validated.rememberMe);
        const maxAge = remember ? 30 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
        req.session.cookie.maxAge = maxAge;
        req.session.userId = String(result.user._id);
        req.session.stepUpVerifiedAt = Date.now();
        await recordSessionActivity(req, result.user._id, maxAge);

        const nextUrl = typeof req.body.next === 'string' && req.body.next.startsWith('/') ? req.body.next : '/';
        return respondSuccess(req, res, { redirect: nextUrl }, nextUrl);
    } catch (err) {
        return respondError(req, res, 401, err.message, 'sign-in-advance');
    }
});

router.post('/logout', async (req, res) => {
    if (req.sessionID) {
        await SessionActivity.updateOne({ sessionId: req.sessionID }, { $set: { revokedAt: new Date() } }).catch(() => {});
    }
    req.session.destroy(() => {
        res.clearCookie('connect.sid');
        if (isJsonRequest(req)) return res.json({ ok: true, redirect: '/sign-in' });
        return res.redirect('/sign-in');
    });
});

router.get('/verify-email/:token', async (req, res) => {
    const tokenHash = sha256Hex(String(req.params.token || ''));
    const user = await User.findOne({ emailVerifyTokenHash: tokenHash });
    if (!user) return res.status(400).render('sign-in-advance', { authError: 'Verification link is invalid or expired.' });
    user.emailVerifiedAt = new Date();
    user.emailVerifyTokenHash = '';
    await user.save();
    return res.redirect('/sign-in?verified=1');
});

router.post('/forgot-password', authLimiter, async (req, res) => {
    try {
        const email = String(req.body.email || '').trim();
        if (!email) return respondError(req, res, 400, 'Please enter your account email.', 'forgot-password-advance');
        const out = await initiatePasswordReset(email);
        const message = 'If that email exists, a password reset link has been sent.';
        if (isJsonRequest(req)) return res.json({ ok: true, message, devToken: out.devToken });
        return res.render('forgot-password-advance', { authSuccess: message, devToken: out.devToken });
    } catch (err) {
        return respondError(req, res, 400, err.message, 'forgot-password-advance');
    }
});

router.post('/reset-password/:token', authLimiter, async (req, res) => {
    try {
        await completePasswordReset(req.params.token, req.body.password);
        if (isJsonRequest(req)) return res.json({ ok: true, redirect: '/sign-in' });
        return res.redirect('/sign-in?reset=1');
    } catch (err) {
        return respondError(req, res, 400, err.message, 'forgot-password-advance');
    }
});

router.post('/change-password', requireAuth, async (req, res) => {
    try {
        const { currentPassword, newPassword, confirmPassword } = req.body;
        if (!PASSWORD_POLICY_RE.test(newPassword || '')) {
            throw new Error('New password must be 8+ chars with uppercase, lowercase, number, and special character.');
        }
        if (newPassword !== confirmPassword) {
            throw new Error('New passwords do not match.');
        }
        const user = await User.findById(req.user._id).select('+passwordHash');
        const valid = await bcrypt.compare(currentPassword || '', user.passwordHash);
        if (!valid) throw new Error('Current password is incorrect.');
        user.passwordHash = await bcrypt.hash(newPassword, 12);
        await user.save();
        req.session.stepUpVerifiedAt = Date.now();
        return res.json({ ok: true, message: 'Password updated successfully.' });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

router.get('/sessions', requireAuth, async (req, res) => {
    const sessions = await SessionActivity.find({ userId: req.user._id, revokedAt: null })
        .sort({ lastActiveAt: -1 })
        .lean();
    return res.json({
        ok: true,
        sessions: sessions.map((s) => ({
            ...s,
            isCurrent: s.sessionId === req.sessionID,
        })),
    });
});

router.post('/sessions/:sessionId/revoke', requireAuth, async (req, res) => {
    const sessionDoc = await SessionActivity.findOne({
        _id: req.params.sessionId,
        userId: req.user._id,
    });
    if (!sessionDoc) return res.status(404).json({ ok: false, error: 'Session not found.' });
    sessionDoc.revokedAt = new Date();
    await sessionDoc.save();
    return res.json({ ok: true });
});

router.post('/2fa/setup', requireAuth, async (req, res) => {
    try {
        const data = await beginTwoFactorSetup(req.user._id);
        req.session.pending2FASecret = data.secret;
        return res.json({ ok: true, qrDataUrl: data.qrDataUrl, secret: data.secret });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

router.post('/2fa/verify', requireAuth, async (req, res) => {
    try {
        const secret = req.session.pending2FASecret || req.body.secret;
        if (!secret) throw new Error('No pending 2FA setup found.');
        const out = await confirmTwoFactorSetup(req.user._id, secret, req.body.code);
        req.session.pending2FASecret = null;
        req.session.stepUpVerifiedAt = Date.now();
        return res.json({ ok: true, backupCodes: out.backupCodes });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

router.post('/2fa/disable', requireAuth, async (req, res) => {
    try {
        const user = await User.findById(req.user._id).select('+passwordHash');
        const valid = await bcrypt.compare(req.body.password || '', user.passwordHash);
        if (!valid) throw new Error('Password confirmation required to disable 2FA.');
        await disableTwoFactor(req.user._id);
        return res.json({ ok: true });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

module.exports = router;
