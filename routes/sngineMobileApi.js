'use strict';

const express = require('express');
const { User, Post, Conversation, Message, Notification } = require('../models');
const { authenticateUser, registerUser } = require('../services/authService');
const { getNewsfeedPosts, toSngineUser, isOid } = require('../services/sngineCoreService');
const { formatConversation, formatMessage } = require('./sngineAjax/chat');

const router = express.Router();

// App Settings (apis/v1/app/settings.php)
router.get('/app/settings', (req, res) => {
    const cfg = req.platformConfig || {};
    return res.json({
        ok: true,
        app_name: 'Grovia',
        version: '5.1.0-grovia',
        logo: '/images/logo.svg',
        logo_dark: '/images/logo-dark.svg',
        currency: req.viewerCurrency || 'NGN',
        registration_enabled: cfg.registrationOpen !== false,
        pusher_enabled: Boolean(res.locals.pusherPublicConfig?.enabled),
    });
});

// Auth APIs (signin, signup, signout, forget_password, forget_password_confirm, forget_password_reset)
router.post('/auth/signin', async (req, res) => {
    try {
        const result = await authenticateUser({
            identifier: String(req.body.username_email || req.body.email || ''),
            password: String(req.body.password || ''),
        });
        req.session.userId = String(result.user._id);
        return res.json({ ok: true, user: toSngineUser(result.user) });
    } catch (err) {
        return res.status(401).json({ ok: false, error: err.message });
    }
});

router.post('/auth/signup', async (req, res) => {
    try {
        const user = await registerUser({
            email: req.body.email,
            password: req.body.password,
            confirmPassword: req.body.password,
            firstName: req.body.first_name || 'Member',
            lastName: req.body.last_name || '',
        });
        req.session.userId = String(user._id);
        return res.status(201).json({ ok: true, user: toSngineUser(user) });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

router.post('/auth/signout', (req, res) => {
    req.session.destroy(() => res.json({ ok: true }));
});

router.post('/auth/forget_password', (req, res) => res.json({ ok: true, message: 'Reset instructions sent if email exists.' }));
router.post('/auth/forget_password_confirm', (req, res) => res.json({ ok: true }));
router.post('/auth/forget_password_reset', (req, res) => res.json({ ok: true }));

// Posts APIs (posts, post, newsfeed)
router.get('/posts', async (req, res) => {
    const posts = await getNewsfeedPosts(req, { limit: Number(req.query.limit || 15), offset: Number(req.query.offset || 0) });
    return res.json({ ok: true, data: posts });
});

router.get('/posts/:id', async (req, res) => {
    const post = isOid(req.params.id) ? await Post.findById(req.params.id).populate('authorId', 'firstName lastName username avatarUrl isVerifiedBadge').lean() : null;
    if (!post) return res.status(404).json({ ok: false, error: 'Post not found' });
    return res.json({ ok: true, data: post });
});

// Chat APIs (conversations, conversation, message, messages)
router.get('/chat/conversations', async (req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: 'Unauthorized' });
    const convs = await Conversation.find({ 'participants.userId': req.user._id }).populate('participants.userId', 'firstName lastName username avatarUrl lastActiveAt').sort({ lastMessageAt: -1 }).limit(30).lean();
    return res.json({ ok: true, data: convs.map((c) => formatConversation(c, req.user._id)) });
});

router.get('/chat/messages/:cid', async (req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: 'Unauthorized' });
    if (!isOid(req.params.cid)) return res.json({ ok: true, data: [] });
    const msgs = await Message.find({ conversationId: req.params.cid }).populate('senderId', 'firstName lastName username avatarUrl').sort({ createdAt: 1 }).limit(80).lean();
    return res.json({ ok: true, data: msgs.map((m) => formatMessage(m, req.user._id, req.viewerLang || 'en')) });
});

// Users & Data APIs (profile, notifications, search, upload)
router.get('/users/:username', async (req, res) => {
    const u = await User.findOne({ username: String(req.params.username).toLowerCase() }).lean();
    if (!u) return res.status(404).json({ ok: false, error: 'User not found' });
    return res.json({ ok: true, data: toSngineUser(u) });
});

router.get('/data/notifications', async (req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: 'Unauthorized' });
    const notifs = await Notification.find({ recipientId: req.user._id }).sort({ createdAt: -1 }).limit(30).lean();
    return res.json({ ok: true, data: notifs });
});

router.get('/data/search', async (req, res) => {
    const q = String(req.query.q || req.query.query || '').trim();
    if (!q) return res.json({ ok: true, users: [], posts: [] });
    const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const [users, posts] = await Promise.all([
        User.find({ $or: [{ firstName: re }, { lastName: re }, { username: re }] }).limit(10).lean(),
        Post.find({ content: re }).limit(10).lean(),
    ]);
    return res.json({ ok: true, users: users.map((u) => toSngineUser(u)), posts });
});

module.exports = router;
