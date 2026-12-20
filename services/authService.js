const bcrypt = require('bcryptjs');
const { UAParser } = require('ua-parser-js');
const { User, SessionActivity, Follow } = require('../models');

function getTwoFactorTools() {
    const { authenticator } = require('otplib');
    authenticator.options = { window: 1 };
    const QRCode = require('qrcode');
    return { authenticator, QRCode };
}
const { sha256Hex, randomTokenHex, encryptSecret, decryptSecret } = require('../utils/crypto');
const { slugify } = require('../utils/text');
const { sendVerificationEmail, sendPasswordResetEmail } = require('./emailService');

const PASSWORD_POLICY_RE = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;

async function generateUniqueUsername(baseName) {
    const base = slugify(baseName).replace(/-/g, '') || 'member';
    let candidate = base;
    let attempt = 0;
    while (await User.exists({ username: candidate })) {
        attempt += 1;
        candidate = `${base}${Math.floor(100 + Math.random() * 900) + attempt}`;
    }
    return candidate;
}

function parseSessionMeta(req) {
    const parser = new UAParser(req.get('user-agent') || '');
    const browser = parser.getBrowser();
    const os = parser.getOS();
    const device = parser.getDevice();
    const ip = req.ip || req.socket?.remoteAddress || '127.0.0.1';
    return {
        browser: browser.name ? `${browser.name} ${browser.version || ''}`.trim() : 'Browser',
        os: os.name ? `${os.name} ${os.version || ''}`.trim() : 'Desktop',
        deviceLabel: device.model || (os.name ? `This ${os.name}` : 'Web Device'),
        ipHash: sha256Hex(ip).slice(0, 16),
        locationLabel: ip === '127.0.0.1' || ip === '::1' ? 'Localhost' : 'Remote Session',
    };
}

async function recordSessionActivity(req, userId, maxAgeMs) {
    if (!req.sessionID) return null;
    const meta = parseSessionMeta(req);
    const expiresAt = new Date(Date.now() + maxAgeMs);
    return SessionActivity.findOneAndUpdate(
        { sessionId: req.sessionID },
        {
            $set: {
                userId,
                ...meta,
                lastActiveAt: new Date(),
                revokedAt: null,
                expiresAt,
            },
        },
        { upsert: true, new: true }
    );
}

async function followFounderForUser(userId) {
    if (!userId) return false;
    const founder = await User.findOne({
        $or: [{ isFounder: true }, { role: 'super_admin' }],
        status: 'active',
    }).sort({ isFounder: -1, createdAt: 1 }).select('_id').lean();
    if (!founder || String(founder._id) === String(userId)) return false;

    const already = await Follow.exists({ followerId: userId, targetType: 'user', targetId: founder._id });
    if (already) return false;

    await Follow.create({ followerId: userId, targetType: 'user', targetId: founder._id });
    const [founderFollowers, userFollowing] = await Promise.all([
        Follow.countDocuments({ targetType: 'user', targetId: founder._id }),
        Follow.countDocuments({ followerId: userId, targetType: 'user' }),
    ]);
    await Promise.all([
        User.updateOne({ _id: founder._id }, { $set: { followersCount: founderFollowers } }),
        User.updateOne({ _id: userId }, { $set: { followingCount: userFollowing } }),
    ]);
    return true;
}

async function syncAllUsersFollowFounder() {
    const founder = await User.findOne({
        $or: [{ isFounder: true }, { role: 'super_admin' }],
        status: 'active',
    }).sort({ isFounder: -1, createdAt: 1 }).select('_id').lean();
    if (!founder) return 0;

    const existingFollowers = await Follow.distinct('followerId', {
        targetType: 'user',
        targetId: founder._id,
    });
    const excludeIds = [founder._id, ...existingFollowers];
    const missingUsers = await User.find({
        _id: { $nin: excludeIds },
        status: 'active',
    }).select('_id').lean();

    if (missingUsers.length) {
        await Follow.insertMany(
            missingUsers.map((u) => ({
                followerId: u._id,
                targetType: 'user',
                targetId: founder._id,
            })),
            { ordered: false }
        ).catch(() => {});

        await Promise.all(
            missingUsers.map(async (u) => {
                const cnt = await Follow.countDocuments({ followerId: u._id, targetType: 'user' });
                await User.updateOne({ _id: u._id }, { $set: { followingCount: cnt } });
            })
        );
    }

    const totalFounderFollowers = await Follow.countDocuments({ targetType: 'user', targetId: founder._id });
    await User.updateOne({ _id: founder._id }, { $set: { followersCount: totalFounderFollowers } });
    return missingUsers.length;
}

async function registerUser({ email, password, confirmPassword, firstName, lastName, username: requestedUsername }) {
    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (!normalizedEmail) throw new Error('Email is required.');
    if (!PASSWORD_POLICY_RE.test(password || '')) {
        throw new Error('Password must be 8+ characters with uppercase, lowercase, number, and special character.');
    }
    if (confirmPassword !== undefined && password !== confirmPassword) {
        throw new Error('Passwords do not match.');
    }

    const existing = await User.findOne({ email: normalizedEmail }).lean();
    if (existing) {
        throw new Error('An account with that email already exists.');
    }

    const derivedFirst = (firstName || normalizedEmail.split('@')[0] || 'Member').trim();
    const derivedLast = (lastName || '').trim();
    const cleanRequested = String(requestedUsername || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
    let username = '';
    if (cleanRequested && cleanRequested.length >= 3) {
        const taken = await User.exists({ username: cleanRequested });
        if (taken) throw new Error('That username is already taken.');
        username = cleanRequested;
    } else {
        username = await generateUniqueUsername(`${derivedFirst}${derivedLast}`);
    }
    const passwordHash = await bcrypt.hash(password, 12);
    const verifyToken = randomTokenHex(24);

    const user = await User.create({
        firstName: derivedFirst,
        lastName: derivedLast,
        username,
        email: normalizedEmail,
        passwordHash,
        emailVerifyTokenHash: sha256Hex(verifyToken),
        role: 'user',
        status: 'active',
    });

    await followFounderForUser(user._id).catch(() => {});
    await sendVerificationEmail(user, verifyToken).catch(() => {});
    return user;
}

async function authenticateUser({ identifier, password, totpCode }) {
    const clean = String(identifier || '').trim().toLowerCase();
    const user = await User.findOne({
        $or: [{ email: clean }, { username: clean.replace(/^@/, '') }],
    }).select('+passwordHash +failedLoginAttempts +lockUntil +privacyPrefs.twoFactorSecretEncrypted +privacyPrefs.twoFactorBackupCodes');

    if (!user) throw new Error('Invalid credentials.');
    if (user.status === 'banned') {
        throw new Error(user.statusReason
            ? `Your account has been banned: ${user.statusReason}`
            : 'Your account has been permanently banned by an administrator.');
    }
    if (user.status === 'deactivated') {
        throw new Error('This account is not active.');
    }
    if (user.status === 'suspended' && user.suspendedUntil && user.suspendedUntil > new Date()) {
        throw new Error(`Account suspended until ${user.suspendedUntil.toDateString()}.`);
    }
    if (user.lockUntil && user.lockUntil > new Date()) {
        throw new Error('Account temporarily locked due to failed logins. Try again shortly.');
    }

    const valid = await bcrypt.compare(password || '', user.passwordHash);
    if (!valid) {
        user.failedLoginAttempts = (user.failedLoginAttempts || 0) + 1;
        if (user.failedLoginAttempts >= 5) {
            user.lockUntil = new Date(Date.now() + 15 * 60 * 1000);
        }
        await user.save();
        throw new Error('Invalid credentials.');
    }

    if (user.privacyPrefs?.twoFactorEnabled) {
        if (!totpCode) {
            return { requires2FA: true, userId: String(user._id) };
        }
        const secret = decryptSecret(user.privacyPrefs.twoFactorSecretEncrypted);
        const { authenticator } = getTwoFactorTools();
        const isValidTotp = authenticator.verify({ secret, token: String(totpCode).trim() });
        if (!isValidTotp) {
            const backupHash = sha256Hex(String(totpCode).trim());
            const idx = (user.privacyPrefs.twoFactorBackupCodes || []).indexOf(backupHash);
            if (idx === -1) {
                throw new Error('Invalid 2FA verification code.');
            }
            user.privacyPrefs.twoFactorBackupCodes.splice(idx, 1);
        }
    }

    user.failedLoginAttempts = 0;
    user.lockUntil = null;
    user.lastActiveAt = new Date();
    await user.save();

    return { requires2FA: false, user };
}

async function beginTwoFactorSetup(userId) {
    const user = await User.findById(userId);
    if (!user) throw new Error('User not found.');
    const { authenticator, QRCode } = getTwoFactorTools();
    const secret = authenticator.generateSecret();
    const otpauthUri = authenticator.keyuri(user.email, 'Grovia', secret);
    const qrDataUrl = await QRCode.toDataURL(otpauthUri);
    return { secret, otpauthUri, qrDataUrl };
}

async function confirmTwoFactorSetup(userId, secret, token) {
    const { authenticator } = getTwoFactorTools();
    const isValidTotp = authenticator.verify({ secret, token: String(token || '').trim() });
    if (!isValidTotp) throw new Error('Invalid authenticator code.');

    const rawBackupCodes = Array.from({ length: 6 }, () => randomTokenHex(4).toUpperCase());
    const hashedBackupCodes = rawBackupCodes.map((c) => sha256Hex(c));

    await User.updateOne(
        { _id: userId },
        {
            $set: {
                'privacyPrefs.twoFactorEnabled': true,
                'privacyPrefs.twoFactorSecretEncrypted': encryptSecret(secret),
                'privacyPrefs.twoFactorBackupCodes': hashedBackupCodes,
            },
        }
    );

    return { backupCodes: rawBackupCodes };
}

async function disableTwoFactor(userId) {
    await User.updateOne(
        { _id: userId },
        {
            $set: {
                'privacyPrefs.twoFactorEnabled': false,
                'privacyPrefs.twoFactorSecretEncrypted': '',
                'privacyPrefs.twoFactorBackupCodes': [],
            },
        }
    );
}

async function initiatePasswordReset(email) {
    const user = await User.findOne({ email: String(email || '').trim().toLowerCase() });
    if (!user) return { ok: true }; // Prevent user enumeration
    const token = randomTokenHex(24);
    user.passwordResetTokenHash = sha256Hex(token);
    user.passwordResetExpiresAt = new Date(Date.now() + 60 * 60 * 1000);
    await user.save();
    await sendPasswordResetEmail(user, token).catch(() => {});
    return { ok: true, devToken: token };
}

async function completePasswordReset(token, newPassword) {
    if (!PASSWORD_POLICY_RE.test(newPassword || '')) {
        throw new Error('Password must be 8+ characters with uppercase, lowercase, number, and special character.');
    }
    const tokenHash = sha256Hex(String(token || ''));
    const user = await User.findOne({
        passwordResetTokenHash: tokenHash,
        passwordResetExpiresAt: { $gt: new Date() },
    });
    if (!user) throw new Error('Invalid or expired password reset link.');

    user.passwordHash = await bcrypt.hash(newPassword, 12);
    user.passwordResetTokenHash = '';
    user.passwordResetExpiresAt = null;
    await user.save();
    await SessionActivity.updateMany({ userId: user._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
    return user;
}

module.exports = {
    PASSWORD_POLICY_RE,
    generateUniqueUsername,
    recordSessionActivity,
    followFounderForUser,
    syncAllUsersFollowFounder,
    registerUser,
    authenticateUser,
    beginTwoFactorSetup,
    confirmTwoFactorSetup,
    disableTwoFactor,
    initiatePasswordReset,
    completePasswordReset,
};
