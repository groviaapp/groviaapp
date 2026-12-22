'use strict';

const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const { hasMinRole } = require('../../config/permissions');
const { invalidateLanguageCache, DEFAULT_SOCIAL_LINKS, resolveSocialLinksConfig } = require('../../middleware/sngineContext');
const { invalidateStickersCache } = require('../../services/stickerService');
const {
    User,
    Role,
    Post,
    Story,
    Page,
    Group,
    Event,
    BlogPost,
    Report,
    AdCampaign,
    PlatformConfig,
    AuditLog,
    WalletTransaction,
    PayoutRequest,
    ProPackage,
    MonetizationPlan,
    MarketProduct,
    JobListing,
    CourseListing,
    FundingCampaign,
    OfferListing,
    Forum,
    Movie,
    Game,
    DatingProfile,
    Merit,
    Gift,
    DeveloperApp,
    SpamControl,
    CustomField,
    StaticPage,
    MediaCatalog,
    SystemCatalog,
    UserSocialMeta,
} = require('../../models');

const ADMIN_SEARCH_INDEX = [
    { title: 'General Settings', section: 'Settings', url: '/admincp/settings', keywords: 'site title logo maintenance grovia brand' },
    { title: 'Registration & Login', section: 'Settings', url: '/admincp/settings/registration', keywords: 'signup oauth verification approval' },
    { title: 'Payments & Paystack', section: 'Settings', url: '/admincp/settings/payments', keywords: 'paystack ngn usd currency vat fees wallet' },
    { title: 'Uploads & Cloudflare R2', section: 'Settings', url: '/admincp/settings/uploads', keywords: 'r2 s3 storage image video audio file upload' },
    { title: 'Chat & Calls (Pusher / WebRTC)', section: 'Settings', url: '/admincp/settings/chat', keywords: 'chat messaging voice video call attachments' },
    { title: 'Real-Time Socket / Pusher', section: 'Settings', url: '/admincp/settings/socket', keywords: 'pusher websocket realtime' },
    { title: 'Posts & Publisher', section: 'Settings', url: '/admincp/settings/posts', keywords: 'feed stories reels polls colored posts' },
    { title: 'Security & Privacy', section: 'Settings', url: '/admincp/settings/security', keywords: '2fa csrf ban unfollow admin lock' },
    { title: 'AI Assistant', section: 'Settings', url: '/admincp/settings/ai', keywords: 'ai assistant openai gemini prompt' },
    { title: 'Live Streaming', section: 'Settings', url: '/admincp/settings/live', keywords: 'live webrtc stream' },
    { title: 'Email / SMTP', section: 'Settings', url: '/admincp/settings/email', keywords: 'email smtp notifications' },
    { title: 'SMS Gateway', section: 'Settings', url: '/admincp/settings/sms', keywords: 'sms otp twilio' },
    { title: 'Notifications', section: 'Settings', url: '/admincp/settings/notifications', keywords: 'push onesignal alerts' },
    { title: 'Limits & Quotas', section: 'Settings', url: '/admincp/settings/limits', keywords: 'rate limit upload size' },
    { title: 'Analytics', section: 'Settings', url: '/admincp/settings/analytics', keywords: 'google analytics tracking' },
    { title: 'Users Directory', section: 'Users', url: '/admincp/users', keywords: 'members ban verify impersonate' },
    { title: 'Pro Packages', section: 'Monetization', url: '/admincp/pro/packages', keywords: 'pro subscription plans verified' },
    { title: 'Ads Manager', section: 'Monetization', url: '/admincp/ads/users_ads', keywords: 'sponsored ads approve budget' },
    { title: 'Payouts & Withdrawals', section: 'Monetization', url: '/admincp/payouts', keywords: 'withdraw bank paystack' },
    { title: 'Reports & Moderation', section: 'Moderation', url: '/admincp/reports', keywords: 'abuse moderation reports' },
    { title: 'Anti-Spam & Blacklist', section: 'Moderation', url: '/admincp/spam/rules', keywords: 'spam rules appeals ip blacklist' },
    { title: 'Verification Requests', section: 'Moderation', url: '/admincp/verification/users', keywords: 'blue tick verified badge' },
    { title: 'Jobs & Courses', section: 'Modules', url: '/admincp/jobs', keywords: 'jobs internships courses africa' },
    { title: 'Marketplace & Orders', section: 'Modules', url: '/admincp/market/products', keywords: 'shop products orders cart' },
    { title: 'Pages, Groups & Events', section: 'Modules', url: '/admincp/pages', keywords: 'communities groups events' },
    { title: 'PWA Settings', section: 'System', url: '/admincp/pwa', keywords: 'pwa service worker manifest install' },
    { title: 'Design & Theme', section: 'System', url: '/admincp/design', keywords: 'theme nova dark mode colors css' },
];

const MODS_PERMISSION_KEYS = [
    'mods_users_permission', 'mods_posts_permission', 'mods_pages_permission', 'mods_groups_permission',
    'mods_events_permission', 'mods_blogs_permission', 'mods_offers_permission', 'mods_jobs_permission',
    'mods_courses_permission', 'mods_forums_permission', 'mods_movies_permission', 'mods_games_permission',
    'mods_ads_permission', 'mods_wallet_permission', 'mods_pro_permission', 'mods_affiliates_permission',
    'mods_points_permission', 'mods_marketplace_permission', 'mods_funding_permission', 'mods_monetization_permission',
    'mods_dating_permission', 'mods_stories_permission', 'mods_tips_permission', 'mods_payments_permission',
    'mods_reports_permission', 'mods_spam_permission', 'mods_blacklist_permission', 'mods_verifications_permission',
    'mods_developers_permission', 'mods_customization_permission', 'mods_reach_permission',
];

const GROUP_PERMISSION_KEYS = [
    'invitation_permission', 'pages_permission', 'groups_permission', 'events_permission',
    'reels_permission', 'watch_permission', 'blogs_permission', 'blogs_permission_read',
    'market_permission', 'offers_permission', 'offers_permission_read', 'jobs_permission',
    'courses_permission', 'forums_permission', 'movies_permission', 'games_permission',
    'posts_permission', 'comments_permission', 'schedule_posts_permission', 'anonymous_posts_permission',
    'collaborative_posts_permission', 'rich_text_posts_permission', 'colored_posts_permission', 'activity_posts_permission',
    'polls_posts_permission', 'geolocation_posts_permission', 'gif_posts_permission', 'stories_permission',
    'gifts_permission', 'ai_posts_permission', 'ai_blogs_permission', 'ai_images_permission',
    'audio_call_permission', 'video_call_permission', 'live_permission', 'videos_upload_permission',
    'audios_upload_permission', 'files_upload_permission', 'ads_permission', 'funding_permission',
    'monetization_permission', 'dating_permission', 'tips_permission',
];

function isOid(v) {
    return mongoose.Types.ObjectId.isValid(String(v || ''));
}

function parseBool(v) {
    return v === true || v === 'true' || v === 'on' || v === '1' || v === 1;
}

async function saveAdminSettings(req) {
    const body = req.body || {};
    const editMode = String(req.query?.edit || body.edit || '').trim();
    const cfg = await PlatformConfig.findOneAndUpdate(
        { key: 'global' },
        { $setOnInsert: { key: 'global' } },
        { upsert: true, new: true }
    );
    const merged = { ...(cfg.sngineOptions || {}) };

    // Handle AdminCP -> AI Settings -> AI Providers card save
    if (editMode === 'ai_provider') {
        const { AI_PROVIDER_DEFS } = require('../../services/aiProviders');
        const providerId = String(body.provider || '').trim().toLowerCase();
        const def = AI_PROVIDER_DEFS[providerId];
        if (!def) return { error: true, message: 'Unknown AI provider.' };
        const aiProviders = { ...(merged.ai_providers && typeof merged.ai_providers === 'object' ? merged.ai_providers : {}) };
        const current = { ...(aiProviders[providerId] && typeof aiProviders[providerId] === 'object' ? aiProviders[providerId] : {}) };

        if (parseBool(body.clear_key)) {
            current.api_key = '';
        } else if (body.api_key && String(body.api_key).trim() && !String(body.api_key).includes('•')) {
            current.api_key = String(body.api_key).trim();
        }
        if (def.text && 'text_model' in body) {
            const { normalizeModelId } = require('../../services/aiProviders');
            const tm = String(body.text_model || '').trim();
            current.text_model = normalizeModelId(providerId, tm === 'other' ? String(body.text_custom || '').trim() : tm);
        }
        if (def.image && 'image_model' in body) {
            const { normalizeModelId } = require('../../services/aiProviders');
            const im = String(body.image_model || '').trim();
            current.image_model = normalizeModelId(providerId, im === 'other' ? String(body.image_custom || '').trim() : im);
        }
        if (providerId === 'replicate') {
            merged.replicate_denoising_steps = String(body.replicate_denoising_steps || '').trim();
            merged.replicate_guidance_scale = String(body.replicate_guidance_scale || '').trim();
            merged.replicate_seed = String(body.replicate_seed || '').trim();
        }
        aiProviders[providerId] = current;
        merged.ai_providers = aiProviders;
        cfg.sngineOptions = merged;
        cfg.markModified('sngineOptions');
        await cfg.save();
        const { invalidateConfigCache } = require('../../middleware/auth');
        invalidateConfigCache();
        return { success: true, message: `${def.title} settings saved successfully.` };
    }

    for (const [k, raw] of Object.entries(body)) {
        if (k === '_csrf' || k === 'secret') continue;
        // Brand lock: never let Sngine overwrite Grovia title
        if (k === 'system_title' && /sngine/i.test(String(raw))) continue;
        if (raw === 'on' || raw === 'true') merged[k] = true;
        else if (raw === 'off' || raw === 'false') merged[k] = false;
        else merged[k] = raw;
    }

    // Sync core Grovia PlatformConfig fields seamlessly
    if ('system_live' in body) cfg.maintenanceMode = !parseBool(body.system_live);
    if ('system_message' in body) cfg.maintenanceMessage = String(body.system_message || '');
    if ('registration_enabled' in body) cfg.registrationOpen = parseBool(body.registration_enabled);
    if ('allow_unfollow_admin' in body) cfg.allowUnfollowAdmin = parseBool(body.allow_unfollow_admin);
    if ('newsfeed_public' in body) {
        const pub = parseBool(body.newsfeed_public);
        merged.newsfeed_public = pub;
        cfg.showLandingPage = !pub;
    }
    if ('show_landing_page' in body) {
        const showLanding = parseBool(body.show_landing_page);
        cfg.showLandingPage = showLanding;
        merged.newsfeed_public = !showLanding;
    }
    if ('show_app_download_page' in body) cfg.showAppDownloadPage = parseBool(body.show_app_download_page);
    if ('paystack_enabled' in body) cfg.payments.paystackEnabled = parseBool(body.paystack_enabled);
    if ('paystack_key' in body && body.paystack_key) cfg.payments.paystackPublicKey = String(body.paystack_key).trim();
    if ('paystack_secret' in body && body.paystack_secret) cfg.payments.paystackSecretKey = String(body.paystack_secret).trim();
    if ('chat_allow_files' in body) cfg.chatSettings.allowOtherFileTypes = parseBool(body.chat_allow_files);

    // Normalize & sync upload size limits and allowed extensions
    const normalizeExts = (val, fallback) => {
        const parts = String(val || '')
            .split(/[,\s]+/)
            .map((e) => e.trim().replace(/^\.+/, '').toLowerCase())
            .filter((e) => /^[a-z0-9]+$/.test(e));
        return parts.length ? [...new Set(parts)].join(', ') : fallback;
    };
    if ('video_extensions' in body) {
        merged.video_extensions = normalizeExts(body.video_extensions, 'mp4, mov, webm, m4v, ogg, mkv, avi, 3gp');
    }
    if ('audio_extensions' in body) {
        merged.audio_extensions = normalizeExts(body.audio_extensions, 'mp3, wav, ogg, m4a, aac, flac, opus');
    }
    if ('file_extensions' in body) {
        merged.file_extensions = normalizeExts(body.file_extensions, 'pdf, doc, docx, xls, xlsx, ppt, pptx, zip, rar, txt, csv');
    }
    for (const sizeKey of ['max_daily_upload_size', 'max_photo_size', 'max_cover_size', 'max_avatar_size', 'max_video_size', 'max_audio_size', 'max_file_size']) {
        if (sizeKey in body) {
            const kb = Math.max(0, Number(body[sizeKey]) || 0);
            merged[sizeKey] = kb;
        }
    }
    if ('max_video_size' in body && Number(body.max_video_size) > 0) {
        cfg.maxVideoUploadMb = Math.max(1, Math.round(Number(body.max_video_size) / 1024));
    }
    if ('max_photo_size' in body && Number(body.max_photo_size) > 0) {
        cfg.maxUploadMb = Math.max(1, Math.round(Number(body.max_photo_size) / 1024));
    }

    cfg.sngineOptions = merged;
    cfg.markModified('sngineOptions');
    await cfg.save();
    const { invalidateConfigCache } = require('../../middleware/auth');
    invalidateConfigCache();

    await AuditLog.create({
        actorId: req.user._id,
        action: 'admin.settings.update',
        targetType: 'PlatformConfig',
        targetId: cfg._id,
        details: { keys: Object.keys(body).slice(0, 30) },
    }).catch(() => {});

    return { success: true, message: 'Settings have been updated successfully.' };
}

async function handleDeleteNode(req) {
    const handle = String(req.body.handle || req.query.handle || '');
    const id = String(req.body.id || req.query.id || '');
    if (!id) return { error: true, message: 'Missing item ID.' };

    const deleteMap = {
        user: () => User.deleteOne({ _id: id, isFounder: { $ne: true } }),
        user_profile: () => User.updateOne({ _id: id }, { $set: { bio: '', website: '', hometown: '', designation: '', workplaces: [], educations: [] } }),
        user_posts: () => Post.deleteMany({ authorId: id }),
        page_posts: () => Post.deleteMany({ pageId: id }),
        group_posts: () => Post.deleteMany({ groupId: id }),
        dating_interest: () => SystemCatalog.deleteOne({ _id: id, catalogType: 'dating_interest' }),
        post: () => Post.deleteOne({ _id: id }),
        story: () => Story.deleteOne({ _id: id }),
        page: () => Page.deleteOne({ _id: id }),
        group: () => Group.deleteOne({ _id: id }),
        event: () => Event.deleteOne({ _id: id }),
        blog: () => BlogPost.deleteOne({ _id: id }),
        report: () => Report.deleteOne({ _id: id }),
        campaign: () => AdCampaign.deleteOne({ _id: id }),
        ads_system: () => AdCampaign.deleteOne({ _id: id }),
        package: () => ProPackage.deleteOne({ _id: id }),
        monetization_plan: () => MonetizationPlan.deleteOne({ _id: id }),
        product: () => MarketProduct.deleteOne({ _id: id }),
        job: () => JobListing.deleteOne({ _id: id }),
        course: () => CourseListing.deleteOne({ _id: id }),
        funding: () => FundingCampaign.deleteOne({ _id: id }),
        offer: () => OfferListing.deleteOne({ _id: id }),
        forum: () => Forum.deleteOne({ _id: id }),
        movie: () => Movie.deleteOne({ _id: id }),
        movies_genre: () => SystemCatalog.deleteOne({ _id: id }),
        game: () => Game.deleteOne({ _id: id }),
        games_genre: () => SystemCatalog.deleteOne({ _id: id }),
        gift: () => Gift.deleteOne({ _id: id }),
        sticker: async () => { await MediaCatalog.deleteOne({ _id: id }); invalidateStickersCache(); },
        colored_pattern: () => MediaCatalog.deleteOne({ _id: id }),
        story_music: () => MediaCatalog.deleteOne({ _id: id }),
        custom_field: () => CustomField.deleteOne({ _id: id }),
        static_page: () => StaticPage.deleteOne({ _id: id }),
        announcement: () => StaticPage.deleteOne({ _id: id }),
        widget: () => StaticPage.deleteOne({ _id: id }),
        blacklist: () => SpamControl.deleteOne({ _id: id }),
        spam_rule: () => SpamControl.deleteOne({ _id: id }),
        app: () => DeveloperApp.deleteOne({ _id: id }),
        country: () => SystemCatalog.deleteOne({ _id: id }),
        currency: () => SystemCatalog.deleteOne({ _id: id }),
        gender: () => SystemCatalog.deleteOne({ _id: id }),
        language: () => SystemCatalog.deleteOne({ _id: id }),
        category: () => SystemCatalog.deleteOne({ _id: id }),
        pages_category: () => SystemCatalog.deleteOne({ _id: id }),
        groups_category: () => SystemCatalog.deleteOne({ _id: id }),
        events_category: () => SystemCatalog.deleteOne({ _id: id }),
        blogs_category: () => SystemCatalog.deleteOne({ _id: id }),
        market_category: () => SystemCatalog.deleteOne({ _id: id }),
        jobs_category: () => SystemCatalog.deleteOne({ _id: id }),
        courses_category: () => SystemCatalog.deleteOne({ _id: id }),
        funding_category: () => SystemCatalog.deleteOne({ _id: id }),
        offers_category: () => SystemCatalog.deleteOne({ _id: id }),
        videos_category: () => SystemCatalog.deleteOne({ _id: id }),
        live_category: () => SystemCatalog.deleteOne({ _id: id }),
        merits_category: () => SystemCatalog.deleteOne({ _id: id }),
        reports_category: () => SystemCatalog.deleteOne({ _id: id }),
        apps_category: () => SystemCatalog.deleteOne({ _id: id }),
        permissions_group: () => Role.deleteOne({ _id: id }),
        user_group: () => Role.deleteOne({ _id: id }),
    };

    if (handle === 'social_link') {
        const cfg = await PlatformConfig.findOne({ key: 'global' });
        if (cfg) {
            const sng = { ...(cfg.sngineOptions || {}) };
            const baseList = Array.isArray(sng.social_links_config) && sng.social_links_config.length
                ? sng.social_links_config
                : DEFAULT_SOCIAL_LINKS;
            sng.social_links_config = baseList.filter((item) => !(String(item.link_id) === id && (item.is_default === false || item.is_default === '0')));
            cfg.sngineOptions = sng;
            cfg.markModified('sngineOptions');
            await cfg.save();
            const { invalidateConfigCache } = require('../../middleware/auth');
            invalidateConfigCache();
        }
        return { callback: 'window.location.reload();' };
    }
    if (handle === 'dating_photo' && isOid(id)) {
        await DatingProfile.updateMany({ 'photos._id': id }, { $pull: { photos: { _id: id } } });
        return { callback: 'window.location.reload();' };
    }

    if (isOid(id) && deleteMap[handle]) {
        await deleteMap[handle]();
        if (handle === 'language') invalidateLanguageCache();
    }
    return { callback: 'window.location.reload();' };
}

async function handleCategoryCrud(req, domain) {
    const doAction = String(req.query.do || req.body.do || '');
    const id = req.query.id || req.body.id;
    const name = String(req.body.category_name || req.body.name || '').trim();
    const description = String(req.body.category_description || req.body.description || '').trim();
    const order = Number(req.body.category_order || req.body.order || 1);
    const parentId = isOid(req.body.category_parent_id) ? req.body.category_parent_id : null;

    if (doAction === 'add_category' || (!id && name)) {
        if (!name) return { error: true, message: 'Category name is required.' };
        await SystemCatalog.create({
            catalogType: 'category',
            domain,
            code: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
            name,
            description,
            parentId,
            order,
        });
        return { callback: 'window.location.reload();' };
    }
    if (doAction === 'edit_category' && isOid(id)) {
        await SystemCatalog.updateOne({ _id: id }, { $set: { name, description, parentId, order } });
        return { success: true, message: 'Category updated.' };
    }
    return saveAdminSettings(req);
}

/**
 * Dispatcher for ALL 58 Sngine includes/ajax/admin/*.php actions.
 */
async function handleAdminAjax(req, res) {
    if (!req.user || !hasMinRole(req.user, 'moderator')) {
        return res.status(403).json({ error: true, message: 'Administrator access required.' });
    }

    const body = req.body || {};
    const query = req.query || {};
    const action = String(req.params.action || '').replace(/\.php$/i, '');
    const doAction = String(query.do || body.do || '');
    const id = query.id || body.id || '';

    try {
        switch (action) {
            case 'settings':
            case 'design':
            case 'license':
            case 'updates':
            case 'wallet':
            case 'monetization':
            case 'tips':
            case 'paid_modules':
            case 'coinpayments':
            case 'affiliates':
            case 'points':
                return res.json(await saveAdminSettings(req));

            case 'social_links': {
                const { invalidateConfigCache } = require('../../middleware/auth');
                const cfg = await PlatformConfig.findOneAndUpdate(
                    { key: 'global' },
                    { $setOnInsert: { key: 'global' } },
                    { upsert: true, returnDocument: 'after' }
                );
                const sng = { ...(cfg.sngineOptions || {}) };
                const currentMap = resolveSocialLinksConfig(sng).social_links;
                let list = Object.values(currentMap);

                if (doAction === 'order') {
                    const shownRaw = req.body.social_links || req.body['social_links[]'] || [];
                    const shownIds = (Array.isArray(shownRaw) ? shownRaw : [shownRaw]).map((x) => String(x || '').trim()).filter(Boolean);
                    const shownSet = new Set(shownIds);
                    let orderIdx = 1;
                    const reordered = [];
                    for (const sid of shownIds) {
                        if (currentMap[sid]) {
                            reordered.push({ ...currentMap[sid], enabled: true, link_order: orderIdx++ });
                        }
                    }
                    for (const item of list) {
                        if (!shownSet.has(item.link_id)) {
                            reordered.push({ ...item, enabled: false, link_order: orderIdx++ });
                        }
                    }
                    sng.social_links_config = reordered;
                    cfg.sngineOptions = sng;
                    cfg.markModified('sngineOptions');
                    await cfg.save();
                    invalidateConfigCache();
                    return res.json({ success: true, message: 'Social links order updated successfully.' });
                }

                const title = String(req.body.title || '').trim();
                if (!title) return res.json({ error: true, message: 'Please enter a social link title.' });
                const img = String(req.body.image || '').trim();
                if (id && currentMap[id]) {
                    list = list.map((it) => (it.link_id === String(id)
                        ? { ...it, title, image: img || it.image, image_url: img || it.image_url }
                        : it));
                } else {
                    const slugBase = title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `link_${Date.now()}`;
                    const uniqueId = currentMap[slugBase] ? `${slugBase}_${Date.now().toString(36).slice(-3)}` : slugBase;
                    list.push({
                        link_id: uniqueId,
                        title,
                        icon: '',
                        image: img,
                        image_url: img,
                        is_default: false,
                        enabled: true,
                        link_order: list.length + 1,
                    });
                }
                sng.social_links_config = list;
                cfg.sngineOptions = sng;
                cfg.markModified('sngineOptions');
                await cfg.save();
                invalidateConfigCache();
                return res.json({ callback: 'window.location.reload();' });
            }

            case 'pro':
            case 'packages': {
                if (doAction === 'settings') return res.json(await saveAdminSettings(req));
                const name = String(req.body.name || '').trim();
                if (!name && (doAction === 'add' || doAction === 'edit')) {
                    return res.json({ error: true, message: 'Package name is required.' });
                }
                if (doAction === 'add' || doAction === 'edit') {
                    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `pkg-${Date.now()}`;
                    const boostPosts = Math.max(0, Number(req.body.boost_posts || 0));
                    const payload = {
                        name,
                        price: Math.max(0, Number(req.body.price || 0)),
                        periodNum: Math.max(1, Number(req.body.period_num || 1)),
                        period: ['day', 'week', 'month', 'year', 'life'].includes(String(req.body.period)) ? String(req.body.period) : 'month',
                        color: String(req.body.color || '#0f6fec').trim(),
                        order: Number(req.body.order || 1),
                        boostPostsEnabled: boostPosts > 0,
                        boostPostsLimit: boostPosts,
                        pointsBonus: Math.max(0, Number(req.body.free_points || 0)),
                        verificationBadgeEnabled: parseBool(req.body.verification_badge_enabled),
                        customDescription: String(req.body.custom_description || '').trim(),
                    };
                    if (doAction === 'edit' && isOid(id)) {
                        await ProPackage.updateOne({ _id: id }, { $set: payload });
                        return res.json({ success: true, message: 'Pro package updated successfully.' });
                    }
                    await ProPackage.create({ ...payload, slug: `${slug}-${Date.now().toString(36).slice(-4)}` });
                    return res.json({ callback: 'window.location.href = "/admincp/pro/packages";' });
                }
                return res.json(await saveAdminSettings(req));
            }

            case 'settings_search_index':
                return res.json({ items: ADMIN_SEARCH_INDEX });

            case 'delete':
                return res.json(await handleDeleteNode(req));

            case 'bulk': {
                const ids = Array.isArray(req.body.ids) ? req.body.ids : String(req.body.ids || '').split(',').filter(Boolean);
                const handle = String(req.body.handle || '');
                const op = String(req.body.action || 'delete');
                const validIds = ids.filter(isOid);
                if (op === 'delete' && validIds.length) {
                    if (handle === 'users') await User.deleteMany({ _id: { $in: validIds }, isFounder: { $ne: true } });
                    else if (handle === 'posts') await Post.deleteMany({ _id: { $in: validIds } });
                    else if (handle === 'reports') await Report.deleteMany({ _id: { $in: validIds } });
                } else if (op === 'approve' && handle === 'posts' && validIds.length) {
                    await Post.updateMany({ _id: { $in: validIds } }, { $set: { isPending: false } });
                }
                return res.json({ callback: 'window.location.reload();' });
            }

            case 'users': {
                if (doAction === 'add') {
                    const email = String(req.body.user_email || '').toLowerCase().trim();
                    const username = String(req.body.user_name || email.split('@')[0] || `user${Date.now()}`).toLowerCase().trim();
                    const password = String(req.body.user_password || 'Grovia@2026');
                    const hash = await bcrypt.hash(password, 10);
                    await User.create({
                        firstName: String(req.body.user_firstname || 'Member').trim(),
                        lastName: String(req.body.user_lastname || '').trim(),
                        username,
                        email,
                        emailVerified: true,
                        emailVerifiedAt: new Date(),
                        passwordHash: hash,
                        role: Number(req.body.user_group) === 1 ? 'admin' : (Number(req.body.user_group) === 2 ? 'moderator' : 'user'),
                        customUserGroupId: isOid(req.body.user_group_custom) ? req.body.user_group_custom : null,
                        isVerifiedBadge: parseBool(req.body.user_verified),
                    });
                    return res.json({ callback: 'window.location.href = "/admincp/users";' });
                }
                if (isOid(id)) {
                    const target = await User.findById(id);
                    if (!target) return res.json({ error: true, message: 'User not found.' });
                    if (doAction === 'edit_account') {
                        if (!target.isFounder) {
                            target.status = parseBool(req.body.user_banned) ? 'banned' : (req.body.user_activated !== undefined && !parseBool(req.body.user_activated) ? 'deactivated' : 'active');
                            if (req.body.user_group !== undefined) {
                                const grp = Number(req.body.user_group);
                                target.role = grp === 1 ? 'admin' : (grp === 2 ? 'moderator' : 'user');
                            }
                            if (req.body.user_group_custom !== undefined) {
                                target.customUserGroupId = isOid(req.body.user_group_custom) ? req.body.user_group_custom : null;
                            }
                        }
                        target.isVerifiedBadge = parseBool(req.body.user_verified);
                        target.isTrusted = parseBool(req.body.user_trusted) || target.isFounder || ['admin', 'super_admin', 'moderator'].includes(target.role);
                        if (target.isTrusted) target.spamStatus = 'trusted';
                        else if (target.spamStatus === 'trusted') target.spamStatus = 'regular';
                        if (req.body.user_founder !== undefined) {
                            target.isFounder = parseBool(req.body.user_founder) || target.role === 'super_admin';
                        }
                        if (req.body.user_email_verified !== undefined || req.body.user_activated !== undefined) {
                            const verified = parseBool(req.body.user_email_verified ?? req.body.user_activated);
                            target.emailVerified = verified;
                            if (verified && !target.emailVerifiedAt) target.emailVerifiedAt = new Date();
                        }
                        if (req.body.user_banned_message !== undefined) target.statusReason = String(req.body.user_banned_message);
                        if (req.body.user_name) target.username = String(req.body.user_name).toLowerCase().trim();
                        if (req.body.user_email) target.email = String(req.body.user_email).toLowerCase().trim();
                        if (req.body.user_password) target.passwordHash = await bcrypt.hash(String(req.body.user_password), 10);
                    } else if (doAction === 'edit_profile') {
                        if (req.body.user_firstname !== undefined) target.firstName = String(req.body.user_firstname).trim();
                        if (req.body.user_lastname !== undefined) target.lastName = String(req.body.user_lastname).trim();
                        if (req.body.user_gender !== undefined && req.body.user_gender !== 'none') {
                            let gVal = String(req.body.user_gender).trim();
                            if (isOid(gVal)) {
                                const gDoc = await SystemCatalog.findById(gVal).select('name').lean();
                                if (gDoc?.name) gVal = gDoc.name;
                            }
                            if (gVal) target.gender = gVal;
                        }
                        if (req.body.user_country !== undefined && req.body.user_country !== 'none') {
                            let cVal = String(req.body.user_country).trim();
                            if (isOid(cVal)) {
                                const cDoc = await SystemCatalog.findById(cVal).select('name').lean();
                                if (cDoc?.name) cVal = cDoc.name;
                            }
                            if (cVal) {
                                target.country = cVal;
                                target.geo = { ...(target.geo || {}), country: cVal };
                            }
                        }
                        if (req.body.user_relationship !== undefined && req.body.user_relationship !== 'none') {
                            target.relationshipStatus = String(req.body.user_relationship);
                        }
                        if (req.body.user_website !== undefined) target.website = String(req.body.user_website).trim();
                        if (req.body.birth_year && req.body.birth_year !== 'none' && req.body.birth_month && req.body.birth_month !== 'none' && req.body.birth_day && req.body.birth_day !== 'none') {
                            const bd = new Date(`${req.body.birth_year}-${String(req.body.birth_month).padStart(2, '0')}-${String(req.body.birth_day).padStart(2, '0')}`);
                            if (!Number.isNaN(bd.getTime())) target.birthday = bd;
                        }
                        if (req.body.user_biography !== undefined) target.bio = String(req.body.user_biography);
                        if (req.body.user_current_city !== undefined) target.location = String(req.body.user_current_city);
                        if (req.body.user_hometown !== undefined) target.hometown = String(req.body.user_hometown);
                        if (req.body.user_work_title !== undefined) target.designation = String(req.body.user_work_title);
                        if (req.body.user_work_place !== undefined || req.body.user_work_url !== undefined) {
                            target.workplaces = [{
                                company: String(req.body.user_work_place || target.workplaces?.[0]?.company || ''),
                                title: String(req.body.user_work_title || target.designation || ''),
                                url: String(req.body.user_work_url || ''),
                                isCurrent: true,
                            }];
                        }
                        if (req.body.user_edu_school !== undefined || req.body.user_edu_major !== undefined || req.body.user_edu_class !== undefined) {
                            target.educations = [{
                                school: String(req.body.user_edu_school || target.educations?.[0]?.school || ''),
                                degree: String(req.body.user_edu_major || target.educations?.[0]?.degree || ''),
                                endYear: String(req.body.user_edu_class || target.educations?.[0]?.endYear || ''),
                            }];
                        }
                    } else if (doAction === 'edit_wallet') {
                        target.walletBalance = Number(req.body.user_wallet_balance || 0);
                    } else if (doAction === 'edit_points') {
                        target.pointsBalance = Number(req.body.user_points || 0);
                    } else if (doAction === 'edit_membership') {
                        target.planTier = parseBool(req.body.user_subscribed) ? 'pro' : 'free';
                        if (isOid(req.body.package)) {
                            target.packageId = req.body.package;
                            target.packageSubscribedAt = new Date();
                        }
                    } else if (doAction === 'edit_privacy') {
                        target.privacy = {
                            ...(target.privacy || {}),
                            chatEnabled: parseBool(req.body.user_chat_enabled),
                            newsletterEnabled: parseBool(req.body.user_newsletter_enabled),
                        };
                    } else if (doAction === 'edit_social') {
                        const incoming = (req.body.social && typeof req.body.social === 'object') ? req.body.social : req.body;
                        const nextLinks = { ...(target.socialLinks || {}) };
                        for (const [k, v] of Object.entries(incoming)) {
                            if (k === '_csrf' || k === 'do' || k === 'id') continue;
                            const cleanKey = k.startsWith('social[') ? k.slice(7, -1) : k;
                            const urlVal = String(v ?? '').trim();
                            if (!urlVal) {
                                nextLinks[cleanKey] = '';
                                continue;
                            }
                            const normalizedUrl = /^https?:\/\//i.test(urlVal) ? urlVal : `https://${urlVal}`;
                            nextLinks[cleanKey] = normalizedUrl;
                            if (cleanKey === 'x') nextLinks.twitter = normalizedUrl;
                        }
                        target.socialLinks = nextLinks;
                        target.markModified('socialLinks');
                    }
                    await target.save();
                    const { invalidateAuthCache } = require('../../middleware/auth');
                    invalidateAuthCache(target._id);
                    return res.json({ success: true, message: 'User account updated successfully.' });
                }
                return res.json({ success: true, message: 'Updated.' });
            }

            case 'verify': {
                const handle = String(req.body.handle || '');
                if (handle === 'approve' && isOid(id)) {
                    const reqDoc = await UserSocialMeta.findByIdAndUpdate(id, { $set: { status: 'approved' } }, { new: true });
                    if (reqDoc && reqDoc.userId) await User.updateOne({ _id: reqDoc.userId }, { $set: { isVerifiedBadge: true } });
                } else if (handle === 'decline' && isOid(id)) {
                    await UserSocialMeta.updateOne({ _id: id }, { $set: { status: 'declined' } });
                } else if (handle === 'approve_campaign' && isOid(id)) {
                    await AdCampaign.updateOne({ _id: id }, { $set: { status: 'approved', reviewedBy: req.user._id, reviewedAt: new Date() } });
                } else if (handle === 'decline_campaign' && isOid(id)) {
                    await AdCampaign.updateOne({ _id: id }, { $set: { status: 'rejected', reviewedBy: req.user._id, reviewedAt: new Date() } });
                } else if (handle === 'approve_post' && isOid(id)) {
                    await Post.updateOne({ _id: id }, { $set: { isPending: false } });
                } else if (handle === 'approve_bank' && isOid(id)) {
                    const tx = await WalletTransaction.findByIdAndUpdate(id, { $set: { status: 'approved' } }, { new: true });
                    if (tx && tx.userId) await User.updateOne({ _id: tx.userId }, { $inc: { walletBalance: tx.amount } });
                } else if (handle === 'decline_bank' && isOid(id)) {
                    await WalletTransaction.updateOne({ _id: id }, { $set: { status: 'declined' } });
                }
                return res.json({ callback: 'window.location.reload();' });
            }

            case 'bank': {
                const handle = String(req.body.handle || doAction || 'approve');
                if (isOid(id)) {
                    const tx = await WalletTransaction.findById(id);
                    if (tx && tx.status === 'pending') {
                        if (handle === 'decline' || handle === 'decline_bank') {
                            tx.status = 'declined';
                        } else {
                            tx.status = 'approved';
                            if (tx.userId) await User.updateOne({ _id: tx.userId }, { $inc: { walletBalance: tx.amount } });
                        }
                        await tx.save();
                    }
                }
                return res.json({ callback: 'window.location.reload();' });
            }

            case 'withdraw': {
                const handle = String(req.body.handle || 'approve');
                if (isOid(id)) {
                    const pr = await PayoutRequest.findById(id);
                    if (pr && pr.status === 'pending') {
                        if (handle === 'decline') {
                            pr.status = 'declined';
                            const balFieldMap = {
                                wallet: 'walletBalance',
                                affiliates: 'affiliateBalance',
                                funding: 'fundingBalance',
                                market: 'marketBalance',
                                monetization: 'monetizationBalance',
                            };
                            const field = balFieldMap[pr.source] || 'walletBalance';
                            await User.updateOne({ _id: pr.userId }, { $inc: { [field]: Number(pr.amount || 0) } });
                        } else {
                            pr.status = 'paid';
                        }
                        pr.processedBy = req.user._id;
                        pr.processedAt = new Date();
                        await pr.save();
                    }
                }
                return res.json({ callback: 'window.location.reload();' });
            }

            case 'ads': {
                if (doAction === 'add') {
                    await AdCampaign.create({
                        advertiserId: req.user._id,
                        title: String(req.body.title || 'System Ad'),
                        sponsorName: String(req.body.title || 'Grovia'),
                        content: String(req.body.code || req.body.content || ''),
                        status: 'approved',
                    });
                    return res.json({ callback: 'window.location.reload();' });
                }
                return res.json(await saveAdminSettings(req));
            }

            case 'announcements': {
                const title = String(req.body.name || req.body.title || 'Announcement').trim();
                const text = String(req.body.code || req.body.text || '');
                if (doAction === 'add' || !isOid(id)) {
                    await StaticPage.create({ itemType: 'announcement', title, text, announcementType: req.body.type || 'info' });
                } else {
                    await StaticPage.updateOne({ _id: id }, { $set: { title, text, announcementType: req.body.type || 'info' } });
                }
                return res.json({ callback: 'window.location.reload();' });
            }

            case 'static': {
                const title = String(req.body.page_title || 'Page').trim();
                const url = String(req.body.page_url || title.toLowerCase().replace(/[^a-z0-9]+/g, '-')).trim();
                const text = String(req.body.page_text || '');
                if (doAction === 'add' || !isOid(id)) {
                    await StaticPage.create({ itemType: 'static_page', title, url, text, inFooter: parseBool(req.body.page_in_footer) });
                } else {
                    await StaticPage.updateOne({ _id: id }, { $set: { title, url, text, inFooter: parseBool(req.body.page_in_footer) } });
                }
                return res.json({ callback: 'window.location.reload();' });
            }

            case 'widgets': {
                const title = String(req.body.title || 'Widget').trim();
                const code = String(req.body.message || req.body.code || '');
                const place = String(req.body.place || 'home');
                if (doAction === 'add' || !isOid(id)) {
                    await StaticPage.create({ itemType: 'widget', title, code, place });
                } else {
                    await StaticPage.updateOne({ _id: id }, { $set: { title, code, place } });
                }
                return res.json({ callback: 'window.location.reload();' });
            }

            case 'blacklist': {
                await SpamControl.create({
                    recordType: 'blacklist',
                    blacklistType: String(req.body.node_type || 'ip'),
                    value: String(req.body.node_value || '').trim(),
                });
                return res.json({ callback: 'window.location.reload();' });
            }

            case 'spam': {
                if (doAction === 'add_rule' || doAction === 'edit_rule') {
                    const payload = {
                        recordType: 'rule',
                        title: String(req.body.title || 'Spam Rule'),
                        ruleKey: String(req.body.rule_key || `rule_${Date.now()}`),
                        threshold: Number(req.body.threshold || 10),
                        windowMinutes: Number(req.body.window_minutes || 10),
                        enabled: parseBool(req.body.enabled),
                    };
                    if (isOid(id)) await SpamControl.updateOne({ _id: id }, { $set: payload });
                    else await SpamControl.create(payload);
                    return res.json({ callback: 'window.location.reload();' });
                }
                return res.json(await saveAdminSettings(req));
            }

            case 'blogs': return res.json(await handleCategoryCrud(req, 'blogs'));
            case 'pages': {
                if (doAction === 'edit_page' && isOid(id)) {
                    const p = await Page.findById(id);
                    if (!p) return res.json({ error: true, message: 'Page not found.' });
                    if (req.body.title) { p.pageName = String(req.body.title).trim(); p.displayName = p.pageName; }
                    if (req.body.username) p.slug = String(req.body.username).toLowerCase().replace(/[^a-z0-9._-]/g, '') || p.slug;
                    if (req.body.page_verified !== undefined) p.isVerified = parseBool(req.body.page_verified);
                    if (req.body.category && isOid(req.body.category)) {
                        const c = await SystemCatalog.findById(req.body.category).select('name').lean();
                        if (c?.name) p.category = c.name;
                    } else if (req.body.category) {
                        p.category = String(req.body.category);
                    }
                    if (req.body.phone !== undefined) p.phone = String(req.body.phone);
                    if (req.body.website !== undefined) p.websiteUrl = String(req.body.website);
                    if (req.body.location !== undefined) p.location = String(req.body.location);
                    if (req.body.description !== undefined) p.about = String(req.body.description);
                    await p.save();
                    return res.json({ success: true, message: 'Page updated successfully.' });
                }
                return res.json(await handleCategoryCrud(req, 'pages'));
            }
            case 'groups': {
                if (doAction === 'edit_group' && isOid(id)) {
                    const g = await Group.findById(id);
                    if (!g) return res.json({ error: true, message: 'Group not found.' });
                    if (req.body.title) g.name = String(req.body.title).trim();
                    if (req.body.username) g.slug = String(req.body.username).toLowerCase().replace(/[^a-z0-9._-]/g, '') || g.slug;
                    if (['public', 'closed', 'secret', 'private'].includes(req.body.privacy)) g.privacy = req.body.privacy;
                    if (req.body.category && isOid(req.body.category)) {
                        const c = await SystemCatalog.findById(req.body.category).select('name').lean();
                        if (c?.name) g.category = c.name;
                    } else if (req.body.category) {
                        g.category = String(req.body.category);
                    }
                    if (req.body.description !== undefined) g.description = String(req.body.description);
                    if (req.body.chatbox_enabled !== undefined) g.chatboxEnabled = parseBool(req.body.chatbox_enabled);
                    await g.save();
                    return res.json({ success: true, message: 'Group updated successfully.' });
                }
                return res.json(await handleCategoryCrud(req, 'groups'));
            }
            case 'events': {
                if (doAction === 'edit_event' && isOid(id)) {
                    const e = await Event.findById(id);
                    if (!e) return res.json({ error: true, message: 'Event not found.' });
                    if (req.body.title) e.title = String(req.body.title).trim();
                    if (req.body.location !== undefined) e.location = String(req.body.location);
                    if (req.body.description !== undefined) e.description = String(req.body.description);
                    if (req.body.start_date) { e.startDate = String(req.body.start_date).slice(0, 10); e.startAt = new Date(req.body.start_date); }
                    if (req.body.end_date) { e.endDate = String(req.body.end_date).slice(0, 10); e.endAt = new Date(req.body.end_date); }
                    await e.save();
                    return res.json({ success: true, message: 'Event updated successfully.' });
                }
                return res.json(await handleCategoryCrud(req, 'events'));
            }
            case 'market': return res.json(await handleCategoryCrud(req, 'market'));
            case 'jobs': return res.json(await handleCategoryCrud(req, 'jobs'));
            case 'courses': return res.json(await handleCategoryCrud(req, 'courses'));
            case 'funding': return res.json(await handleCategoryCrud(req, 'funding'));
            case 'offers': return res.json(await handleCategoryCrud(req, 'offers'));
            case 'merits': return res.json(await handleCategoryCrud(req, 'merits'));
            case 'reports': return res.json(await handleCategoryCrud(req, 'reports'));
            case 'developers': return res.json(await handleCategoryCrud(req, 'apps'));
            case 'posts': return res.json(await handleCategoryCrud(req, doAction.includes('live') ? 'live' : 'videos'));

            case 'colored_posts': {
                await MediaCatalog.create({
                    catalogType: 'colored_pattern',
                    patternType: req.body.type || 'color',
                    backgroundColor1: req.body.background_color_1 || '#0f6fec',
                    backgroundColor2: req.body.background_color_2 || '#FF442A',
                    textColor: req.body.text_color || '#ffffff',
                    image: req.body.background_image || '',
                });
                return res.json({ callback: 'window.location.reload();' });
            }

            case 'gifts': {
                await Gift.create({ title: req.body.title || 'Gift', image: req.body.image || '/nova/images/reactions/love.png', price: Number(req.body.price || 0) });
                return res.json({ callback: 'window.location.reload();' });
            }

            case 'stickers': {
                const img = String(req.body.image || '/nova/images/stickers/1.png').trim();
                if (isOid(id)) {
                    await MediaCatalog.updateOne({ _id: id, catalogType: 'sticker' }, { $set: { image: img } });
                } else {
                    const count = await MediaCatalog.countDocuments({ catalogType: 'sticker' });
                    await MediaCatalog.create({ catalogType: 'sticker', title: `Sticker ${count + 1}`, image: img, order: count + 1 });
                }
                invalidateStickersCache();
                return res.json({ callback: 'window.location.href = "/admincp/stickers";' });
            }

            case 'stories': {
                if (req.body.title) {
                    await MediaCatalog.create({ catalogType: 'story_music', title: req.body.title, artist: req.body.artist || '', source: req.body.source || '' });
                    return res.json({ callback: 'window.location.reload();' });
                }
                return res.json(await saveAdminSettings(req));
            }

            case 'countries':
            case 'currencies':
            case 'genders':
            case 'languages':
            case 'reactions': {
                const mapType = { countries: 'country', currencies: 'currency', genders: 'gender', languages: 'language', reactions: 'reaction' };
                const catType = mapType[action];
                const isDef = parseBool(req.body.default);
                const payload = {
                    catalogType: catType,
                    name: String(req.body.name || req.body.title || req.body.country_name || req.body.gender_name || 'Item').trim(),
                    code: String(req.body.code || req.body.country_code || '').trim(),
                    symbol: String(req.body.symbol || '').trim(),
                    color: String(req.body.color || '').trim(),
                    order: Number(req.body.language_order || req.body.order || req.body.country_order || req.body.gender_order || 1),
                    enabled: req.body.enabled !== undefined ? parseBool(req.body.enabled) : true,
                };
                if (catType === 'language') {
                    payload.dir = String(req.body.dir || 'LTR').toUpperCase() === 'RTL' ? 'RTL' : 'LTR';
                    payload.isDefault = isDef;
                    if (req.body.flag) payload.image = String(req.body.flag).trim();
                    if (isDef) await SystemCatalog.updateMany({ catalogType: 'language' }, { $set: { isDefault: false } });
                } else if (catType === 'country') {
                    if (req.body.phone_code !== undefined) payload.phoneCode = String(req.body.phone_code).trim();
                    if (req.body.country_vat !== undefined) payload.vatPercent = Number(req.body.country_vat || 0);
                    if (req.body.country_flag !== undefined) payload.image = String(req.body.country_flag).trim();
                    payload.isDefault = isDef;
                    if (isDef) await SystemCatalog.updateMany({ catalogType: 'country' }, { $set: { isDefault: false } });
                } else if (catType === 'currency') {
                    if (req.body.dir) payload.dir = String(req.body.dir);
                    payload.isDefault = isDef;
                }
                if (isOid(id)) await SystemCatalog.updateOne({ _id: id }, { $set: payload });
                else await SystemCatalog.create(payload);
                if (catType === 'language') invalidateLanguageCache();
                return res.json({ callback: 'window.location.reload();' });
            }

            case 'custom_fields': {
                const payload = {
                    fieldFor: req.body.field_for || 'user',
                    type: req.body.type || 'textbox',
                    label: String(req.body.label || 'Custom Field').trim(),
                    description: String(req.body.description || ''),
                    place: req.body.place || 'basic',
                    mandatory: parseBool(req.body.mandatory),
                    order: Number(req.body.field_order || 1),
                };
                if (isOid(id)) await CustomField.updateOne({ _id: id }, { $set: payload });
                else await CustomField.create(payload);
                return res.json({ callback: 'window.location.reload();' });
            }

            case 'forums': {
                const name = String(req.body.forum_name || 'Forum').trim();
                const payload = {
                    name,
                    slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
                    description: String(req.body.forum_description || ''),
                    order: Number(req.body.forum_order || 1),
                };
                if (isOid(id)) await Forum.updateOne({ _id: id }, { $set: payload });
                else await Forum.create(payload);
                return res.json({ callback: 'window.location.reload();' });
            }

            case 'movies': {
                if (doAction === 'ai_populate') {
                    const { generateTextWithProvider, getProviderConfig, cleanAiHyphens } = require('../../services/aiProviders');
                    const sng = req.platformConfig?.sngineOptions || {};
                    const providerId = String(sng.ai_blogs_provider || sng.ai_posts_provider || 'gemini').toLowerCase();
                    const cfgProv = getProviderConfig(sng, providerId);
                    if (!cfgProv || !cfgProv.apiKey) {
                        return res.json({ error: true, message: `Please configure an API key for "${providerId}" in AdminCP → AI Settings first.` });
                    }
                    const genre = String(req.body.genre || 'Action').trim() || 'Action';
                    const count = Math.max(1, Math.min(25, Number(req.body.count || 20)));
                    const theme = String(req.body.theme || '').trim();
                    const prompt = [
                        `Suggest exactly ${count} real, engaging, publicly watchable movies, full-length films, acclaimed documentaries, or classic open movies on YouTube.`,
                        `Primary genre: ${genre}.`,
                        theme ? `Extra focus / vibe: ${theme}.` : '',
                        `Every entry MUST have a real, well-known YouTube video URL (https://www.youtube.com/watch?v=VIDEO_ID).`,
                        `Respond strictly as a JSON array inside {"title":"movies","content":"<JSON array>"} where each item has keys: title, description (2 engaging sentences, no hyphens or em dashes), youtube_url, release_year (number), duration_minutes (number), stars (string), genres (array of strings).`,
                    ].filter(Boolean).join(' ');
                    const aiRes = await generateTextWithProvider({ sng, providerId, prompt, maxWords: Math.max(400, count * 140), isBlog: true });
                    let items = [];
                    const rawCandidate = String(aiRes.generated_text || '').trim();
                    try {
                        const jsonMatch = rawCandidate.match(/\[[\s\S]*\]/);
                        items = JSON.parse(jsonMatch ? jsonMatch[0] : rawCandidate);
                    } catch {
                        items = [];
                    }
                    if (!Array.isArray(items) || items.length === 0) {
                        return res.json({ error: true, message: 'AI did not return a valid movie list. Please try again with a different prompt.' });
                    }
                    const extractYtId = (url) => {
                        const s = String(url || '').trim();
                        const m = s.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
                        return m ? m[1] : '';
                    };
                    let added = 0;
                    for (const it of items.slice(0, count)) {
                        const ytId = extractYtId(it.youtube_url || it.source || it.url);
                        if (!ytId) continue;
                        const embedUrl = `https://www.youtube.com/embed/${ytId}`;
                        const exists = await Movie.exists({ source: embedUrl });
                        if (exists) continue;
                        const mTitle = cleanAiHyphens(String(it.title || '').trim());
                        if (!mTitle) continue;
                        const mGenres = Array.isArray(it.genres) && it.genres.length ? it.genres.map((g) => String(g).trim()).filter(Boolean) : [genre];
                        await Movie.create({
                            title: mTitle,
                            slug: mTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `movie-${ytId}`,
                            description: cleanAiHyphens(String(it.description || '').trim()),
                            source: embedUrl,
                            sourceType: 'youtube',
                            poster: `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`,
                            cover: `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`,
                            stars: cleanAiHyphens(String(it.stars || '').trim()),
                            releaseYear: Number(it.release_year || new Date().getFullYear()),
                            duration: Math.max(10, Math.round(Number(it.duration_minutes || it.duration || 90))),
                            genres: mGenres,
                            isPaid: false,
                            price: 0,
                            views: 0,
                        });
                        added += 1;
                    }
                    if (added === 0) {
                        return res.json({ error: true, message: 'No new unique YouTube movies could be added from the AI response. Try a different genre or theme.' });
                    }
                    return res.json({ callback: 'window.location.reload();', message: `Added ${added} new movie${added === 1 ? '' : 's'} from YouTube!` });
                }
                if (doAction === 'clear_all') {
                    await Movie.deleteMany({});
                    return res.json({ callback: 'window.location.reload();' });
                }
                if (doAction === 'add_genre' || doAction === 'edit_genre') {
                    const name = String(req.body.genre_name || '').trim();
                    if (!name) return res.json({ error: true, message: 'Genre name is required.' });
                    const gPayload = {
                        catalogType: 'category',
                        domain: 'movies',
                        code: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
                        name,
                        description: String(req.body.genre_description || '').trim(),
                        order: Number(req.body.genre_order || 1),
                    };
                    if (doAction === 'edit_genre' && isOid(id)) await SystemCatalog.updateOne({ _id: id }, { $set: gPayload });
                    else await SystemCatalog.create(gPayload);
                    return res.json({ callback: 'window.location.href = "/admincp/movies/genres";' });
                }
                const title = String(req.body.title || 'Movie').trim();
                const rawGenres = req.body.movie_genres || req.body['movie_genres[]'] || [];
                const genreArr = (Array.isArray(rawGenres) ? rawGenres : [rawGenres]).map((v) => String(v || '').trim()).filter(Boolean);
                const resolvedGenres = [];
                for (const gVal of genreArr) {
                    if (isOid(gVal)) {
                        const gDoc = await SystemCatalog.findById(gVal).lean().catch(() => null);
                        if (gDoc?.name) resolvedGenres.push(gDoc.name);
                    } else {
                        resolvedGenres.push(gVal);
                    }
                }
                const srcUpload = String(req.body.source_upload || '').trim();
                const srcUrl = srcUpload || String(req.body.source_url || req.body.source || '').trim();
                const parseDurationMins = (val) => {
                    const s = String(val ?? '').trim();
                    if (!s) return 0;
                    const hm = s.match(/^(\d+)\s*h(?:\s*(\d+)\s*m?)?$/i);
                    if (hm) return (Number(hm[1]) * 60) + Number(hm[2] || 0);
                    const colon = s.match(/^(\d+):(\d+)$/);
                    if (colon) return (Number(colon[1]) * 60) + Number(colon[2]);
                    return Math.max(0, Math.round(Number(s.replace(/[^\d.]/g, '')) || 0));
                };
                const sourceType = srcUpload
                    ? 'uploaded'
                    : (/youtube|youtu\.be/i.test(srcUrl) ? 'youtube' : (/vimeo/i.test(srcUrl) ? 'vimeo' : 'link'));
                const payload = {
                    title,
                    slug: title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `movie-${Date.now()}`,
                    description: String(req.body.description || ''),
                    source: srcUrl,
                    sourceType,
                    poster: String(req.body.poster || '/images/events/02.jpg'),
                    cover: String(req.body.cover || req.body.poster || '/images/events/02.jpg'),
                    imdbUrl: String(req.body.imdb_url || '').trim(),
                    stars: String(req.body.stars || ''),
                    releaseYear: Number(req.body.release_year || new Date().getFullYear()),
                    duration: parseDurationMins(req.body.duration),
                    genres: resolvedGenres,
                    isPaid: parseBool(req.body.is_paid),
                    price: Math.max(0, Number(req.body.price || 0)),
                    availableFor: Math.max(0, Number(req.body.available_for || 0)),
                };
                if (isOid(id)) await Movie.updateOne({ _id: id }, { $set: payload });
                else await Movie.create(payload);
                return res.json({ callback: 'window.location.href = "/admincp/movies";' });
            }

            case 'games': {
                if (doAction === 'add_genre' || doAction === 'edit_genre') {
                    const name = String(req.body.genre_name || '').trim();
                    if (!name) return res.json({ error: true, message: 'Genre name is required.' });
                    const gPayload = {
                        catalogType: 'category',
                        domain: 'games',
                        code: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
                        name,
                        description: String(req.body.genre_description || '').trim(),
                        order: Number(req.body.genre_order || 1),
                    };
                    if (doAction === 'edit_genre' && isOid(id)) await SystemCatalog.updateOne({ _id: id }, { $set: gPayload });
                    else await SystemCatalog.create(gPayload);
                    return res.json({ callback: 'window.location.href = "/admincp/games/genres";' });
                }
                const title = String(req.body.title || 'Game').trim();
                const rawGenres = req.body.game_genres || req.body['game_genres[]'] || [];
                const genreArr = (Array.isArray(rawGenres) ? rawGenres : [rawGenres]).map((v) => String(v || '').trim()).filter(Boolean);
                const resolvedGenres = [];
                for (const gVal of genreArr) {
                    if (isOid(gVal)) {
                        const gDoc = await SystemCatalog.findById(gVal).lean().catch(() => null);
                        if (gDoc?.name) resolvedGenres.push(gDoc.name);
                    } else {
                        resolvedGenres.push(gVal);
                    }
                }
                const payload = {
                    title,
                    slug: title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `game-${Date.now()}`,
                    description: String(req.body.description || ''),
                    source: String(req.body.source || req.body.source_url || '').trim(),
                    thumbnail: String(req.body.thumbnail || '/images/post/4by3/01.jpg'),
                    genres: resolvedGenres,
                };
                if (isOid(id)) await Game.updateOne({ _id: id }, { $set: payload });
                else await Game.create(payload);
                return res.json({ callback: 'window.location.href = "/admincp/games";' });
            }

            case 'dating': {
                if (doAction === 'settings') return res.json(await saveAdminSettings(req));
                if (doAction === 'add_interest' || doAction === 'edit_interest') {
                    const title = String(req.body.title || '').trim();
                    if (!title) return res.json({ error: true, message: 'Interest title is required.' });
                    const iPayload = {
                        catalogType: 'dating_interest',
                        code: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
                        name: title,
                        image: String(req.body.icon || '✨').trim(),
                        order: Number(req.body.interest_order || 1),
                        enabled: true,
                    };
                    if (doAction === 'edit_interest' && isOid(id)) await SystemCatalog.updateOne({ _id: id }, { $set: iPayload });
                    else await SystemCatalog.create(iPayload);
                    return res.json({ callback: 'window.location.href = "/admincp/dating/interests";' });
                }
                if (doAction === 'approve_photo') {
                    return res.json({ callback: 'window.location.reload();' });
                }
                if (isOid(id)) await DatingProfile.updateOne({ userId: id }, { $set: { active: req.body.status !== 'paused' && req.body.status !== 'suspended' } });
                return res.json({ success: true, message: 'Dating settings updated.' });
            }

            case 'permissions_groups': {
                const cfg = await PlatformConfig.findOneAndUpdate(
                    { key: 'global' },
                    { $setOnInsert: { key: 'global' } },
                    { upsert: true, new: true }
                );
                const merged = { ...(cfg.sngineOptions || {}) };
                if (doAction === 'edit_mods') {
                    for (const k of MODS_PERMISSION_KEYS) {
                        merged[k] = parseBool(req.body[k]);
                    }
                    cfg.sngineOptions = merged;
                    cfg.markModified('sngineOptions');
                    await cfg.save();
                    return res.json({ success: true, message: 'Moderators permissions updated successfully.' });
                }
                const title = String(req.body.title || req.body.permissions_group_title || 'Custom Permissions').trim();
                const permMap = {};
                const enabledList = [];
                for (const k of GROUP_PERMISSION_KEYS) {
                    const val = parseBool(req.body[k]);
                    permMap[k] = val;
                    if (val) enabledList.push(k);
                }
                const permGroups = { ...(merged.permissions_groups || {}) };
                let groupKey = String(id || '');
                if (doAction === 'add' || (!groupKey && !['users', 'verified'].includes(groupKey))) {
                    const roleDoc = await Role.create({
                        name: `${title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${Date.now().toString(36).slice(-4)}`,
                        description: title,
                        permissions: enabledList,
                    });
                    groupKey = String(roleDoc._id);
                } else if (isOid(groupKey)) {
                    await Role.updateOne({ _id: groupKey }, { $set: { description: title, permissions: enabledList } });
                }
                permGroups[groupKey] = { title, ...permMap };
                merged.permissions_groups = permGroups;
                cfg.sngineOptions = merged;
                cfg.markModified('sngineOptions');
                await cfg.save();
                return res.json(doAction === 'add'
                    ? { callback: 'window.location.href = "/admincp/permissions_groups";' }
                    : { success: true, message: 'Permissions group updated successfully.' });
            }

            case 'users_groups': {
                const title = String(req.body.title || req.body.user_group_title || 'Custom Group').trim();
                if (isOid(id)) await Role.updateOne({ _id: id }, { $set: { description: title } });
                else await Role.create({ name: `${title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${Date.now().toString(36).slice(-4)}`, description: title });
                return res.json({ callback: 'window.location.href = "/admincp/users_groups";' });
            }

            case 'profile_photos': {
                if (doAction === 'add_reason') {
                    await UserSocialMeta.create({ metaType: 'profile_photo_reason', title: String(req.body.title || 'Unclear photo') });
                    return res.json({ callback: 'window.location.reload();' });
                }
                return res.json({ success: true, message: 'Profile photo moderation updated.' });
            }

            case 'tagify': {
                const q = String(req.body.query || req.query.query || '').trim();
                const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
                const users = await User.find(q ? { $or: [{ firstName: re }, { lastName: re }, { username: re }] } : {}).limit(15).lean();
                const items = users.map((u) => ({ id: String(u._id), value: `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.username }));
                return res.json({ list: JSON.stringify(items) });
            }

            case 'referrals': {
                const refs = isOid(id) ? await User.find({ referrerId: id }).limit(50).lean() : [];
                return res.json({ referrals: refs.map((u) => ({ id: String(u._id), name: `${u.firstName} ${u.lastName}`.trim(), username: u.username })) });
            }

            case 'export': {
                const users = await User.find().select('firstName lastName username email role status createdAt').limit(500).lean();
                const csv = ['firstName,lastName,username,email,role,status,createdAt']
                    .concat(users.map((u) => `"${u.firstName}","${u.lastName}","${u.username}","${u.email}","${u.role}","${u.status}","${u.createdAt?.toISOString() || ''}"`))
                    .join('\n');
                res.setHeader('Content-Type', 'text/csv');
                res.setHeader('Content-Disposition', 'attachment; filename="grovia-users-export.csv"');
                return res.send(csv);
            }

            case 'themes': {
                const fs = require('fs');
                const path = require('path');
                const { invalidateConfigCache } = require('../../middleware/auth');
                const coreLandings = ['nova', 'aurora', 'caelus', 'liquid', 'minimal', 'orbit', 'retro', 'studio', 'summit', 'terminal', 'vega'];
                const validateThemeName = (rawName) => {
                    const name = String(rawName || '').trim();
                    if (!name || name.includes('..') || name.includes('/') || name.includes('\\') || !/^[A-Za-z0-9_-]+$/.test(name)) {
                        return { ok: false, message: "Invalid theme folder name. Use letters, numbers, dashes or underscores only." };
                    }
                    const novaDir = path.resolve(__dirname, '..', '..', 'views', name);
                    if (name === 'nova' || fs.existsSync(novaDir)) {
                        return { ok: true, name };
                    }
                    return { ok: false, message: `Theme folder '${name}' was not found. Use 'nova' or add a valid theme folder first.` };
                };

                if (doAction === 'check') {
                    const chk = validateThemeName(req.body.name);
                    if (!chk.ok) return res.json({ error: true, message: chk.message });
                    return res.json({ success: true, message: 'Theme path is correct' });
                }

                const themeTitle = String(req.body.title !== undefined ? req.body.title : 'Grovia Nova').trim();
                if (!themeTitle) {
                    return res.json({ error: true, message: 'You must enter the theme title' });
                }
                if (req.body.name !== undefined) {
                    const chk = validateThemeName(req.body.name);
                    if (!chk.ok) return res.json({ error: true, message: chk.message });
                }

                // Validate optional custom landing rows (mirrors PHP $validate_landings)
                const extraLandings = [];
                if (req.body.landings && typeof req.body.landings === 'object') {
                    const seenSlugs = new Set();
                    const rows = Array.isArray(req.body.landings) ? req.body.landings : Object.values(req.body.landings);
                    for (const row of rows) {
                        if (!row || typeof row !== 'object') continue;
                        if (String(row.is_default) === '1' || String(row.is_core) === '1') continue;
                        const slug = String(row.slug || '').trim().toLowerCase();
                        const title = String(row.title || '').trim();
                        if (!slug && !title) continue;
                        if (!slug || !/^[a-z0-9_-]+$/.test(slug) || slug === 'default') {
                            return res.json({ error: true, message: 'Landing slug should not contain spaces or special characters' });
                        }
                        if (coreLandings.includes(slug)) {
                            return res.json({ error: true, message: 'This landing slug is reserved for a built-in landing' });
                        }
                        if (seenSlugs.has(slug)) {
                            return res.json({ error: true, message: 'Duplicate landing slug is not allowed' });
                        }
                        if (!title) {
                            return res.json({ error: true, message: 'You must enter the landing title' });
                        }
                        seenSlugs.add(slug);
                        extraLandings.push({ slug, title, is_default: '0', is_core: false });
                    }
                }

                const cfg = await PlatformConfig.findOneAndUpdate(
                    { key: 'global' },
                    { $setOnInsert: { key: 'global' } },
                    { upsert: true, returnDocument: 'after' }
                );
                const sng = { ...(cfg.sngineOptions || {}) };
                const rawReqLanding = String(req.body.landing || '').trim().toLowerCase();
                const reqLanding = rawReqLanding === 'default' ? 'nova' : rawReqLanding;
                if (reqLanding && (coreLandings.includes(reqLanding) || extraLandings.some((l) => l.slug === reqLanding))) {
                    sng.landing = reqLanding;
                }
                if (req.body.show_landing_page !== undefined) {
                    const showLanding = parseBool(req.body.show_landing_page);
                    cfg.showLandingPage = showLanding;
                    sng.newsfeed_public = !showLanding;
                }
                if (req.body.landings !== undefined) {
                    sng.custom_landings = extraLandings;
                }
                sng.theme_title = themeTitle;
                if (req.body.name) sng.theme_name = String(req.body.name).trim();

                const boolFields = [
                    'fluid_design', 'system_theme_night_on', 'system_theme_mode_select',
                    'system_wallpaper_default', 'css_customized', 'themes_demo_enabled',
                    'themes_demo_hide_loggedin',
                ];
                for (const key of boolFields) {
                    if (req.body[key] !== undefined) sng[key] = parseBool(req.body[key]);
                    else if (doAction === 'edit' || doAction === 'add') sng[key] = false;
                }

                const strFields = [
                    'system_theme_icons', 'system_theme_fonts', 'system_wallpaper', 'css_custome_css',
                    'css_background', 'css_btn_primary', 'css_link_color', 'css_header', 'css_header_text',
                    'css_header_search', 'css_header_search_color', 'css_header_icons', 'css_main_icons', 'css_action_icons',
                    'css_background_night', 'css_btn_primary_night', 'css_link_color_night', 'css_header_night', 'css_header_text_night',
                    'css_header_search_night', 'css_header_search_color_night', 'css_header_icons_night', 'css_main_icons_night', 'css_action_icons_night',
                ];
                for (const key of strFields) {
                    if (req.body[key] !== undefined) sng[key] = String(req.body[key] ?? '');
                }
                if (sng.system_theme_icons && sng.system_theme_icons !== 'svg') sng.system_theme_icons = 'tabler';
                if (sng.system_theme_fonts && sng.system_theme_fonts !== 'local') sng.system_theme_fonts = 'google';

                const listFields = ['bottom_bar', 'sidebar', 'sidebar_more', 'explore', 'explore_hidden'];
                for (const key of listFields) {
                    const val = req.body[key] !== undefined ? req.body[key] : req.body[`${key}[]`];
                    if (val !== undefined) {
                        sng[key] = (Array.isArray(val) ? val : String(val || '').split(','))
                            .map((x) => String(x || '').trim())
                            .filter(Boolean)
                            .join(',');
                    }
                }
                if (sng.system_theme_night_on !== undefined) {
                    sng.theme_mode_night = Boolean(sng.system_theme_night_on);
                }
                cfg.sngineOptions = sng;
                cfg.markModified('sngineOptions');
                await cfg.save();
                invalidateConfigCache();

                await AuditLog.create({
                    actorId: req.user._id,
                    action: 'admin.themes.update',
                    targetType: 'PlatformConfig',
                    targetId: cfg._id,
                    details: { doAction, landing: sng.landing || 'nova', title: sng.theme_title },
                }).catch(() => {});

                if (doAction === 'add') {
                    return res.json({ callback: 'window.location = "/admincp/themes";' });
                }
                return res.json({ success: true, message: 'Theme info have been updated' });
            }

            case 'newsletter':
            case 'notifications':
            case 'test': {
                const handle = String(query.handle || body.handle || '').trim();
                if (handle.startsWith('ai_test_')) {
                    const providerId = handle.replace('ai_test_', '').trim().toLowerCase();
                    const { testAiProviderConnection } = require('../../services/aiProviders');
                    const cfg = await PlatformConfig.findOne({ key: 'global' }).lean().catch(() => null);
                    const out = await testAiProviderConnection(cfg?.sngineOptions || {}, providerId);
                    return res.json(out);
                }
                if (handle.startsWith('ai_models_')) {
                    const providerId = handle.replace('ai_models_', '').trim().toLowerCase();
                    const { fetchAiProviderModels } = require('../../services/aiProviders');
                    const cfg = await PlatformConfig.findOne({ key: 'global' });
                    const out = await fetchAiProviderModels(cfg?.sngineOptions || {}, providerId);
                    if (out.success && cfg) {
                        const sng = { ...(cfg.sngineOptions || {}) };
                        const aiProviders = { ...(sng.ai_providers || {}) };
                        aiProviders[providerId] = {
                            ...(aiProviders[providerId] || {}),
                            fetched_text: out.textModels,
                            fetched_image: out.imageModels,
                        };
                        sng.ai_providers = aiProviders;
                        cfg.sngineOptions = sng;
                        cfg.markModified('sngineOptions');
                        await cfg.save();
                        const { invalidateConfigCache } = require('../../middleware/auth');
                        invalidateConfigCache();
                        return res.json({ success: true, message: out.message, callback: 'window.location.reload();' });
                    }
                    return res.json(out);
                }
                return res.json({ success: true, message: `Grovia AdminCP "${action}" operation completed.` });
            }
            case 'sitemap':
            case 'tools':
            case 'plugins':
            case 'reset': {
                return res.json({ success: true, message: `Grovia AdminCP "${action}" operation completed.` });
            }

            default:
                return res.json({ success: true, message: 'Action completed.' });
        }
    } catch (err) {
        return res.status(500).json({ error: true, message: err.message || 'Admin operation failed.' });
    }
}

module.exports = { handleAdminAjax };
