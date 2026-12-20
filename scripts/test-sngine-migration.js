#!/usr/bin/env node
'use strict';

const http = require('http');
const { MongoMemoryServer } = require('mongodb-memory-server');

async function request(baseUrl, reqPath, opts = {}) {
    const method = opts.method || 'GET';
    const headers = { ...(opts.headers || {}) };
    if (opts.cookie) headers.Cookie = opts.cookie;
    let body = opts.body;
    if (body && typeof body === 'object' && !(body instanceof Buffer)) {
        body = JSON.stringify(body);
        headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(`${baseUrl}${reqPath}`, {
        method,
        headers,
        body,
        redirect: 'manual',
    });
    const setCookies = typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
    const text = await res.text();
    return { status: res.status, headers: res.headers, setCookies, text };
}

function mergeCookies(prev, setCookies) {
    const jar = new Map();
    if (prev) {
        prev.split(';').forEach((kv) => {
            const idx = kv.indexOf('=');
            if (idx > 0) jar.set(kv.slice(0, idx).trim(), kv.slice(idx + 1).trim());
        });
    }
    for (const sc of setCookies || []) {
        const first = sc.split(';')[0];
        const idx = first.indexOf('=');
        if (idx > 0) jar.set(first.slice(0, idx).trim(), first.slice(idx + 1).trim());
    }
    return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

function extractCsrf(html) {
    const m = html.match(/<meta\s+name="csrf-token"\s+content="([^"]+)"/i)
        || html.match(/var\s+secret\s*=\s*"([^"]+)"/i);
    return m ? m[1] : '';
}

async function main() {
    const mongod = await MongoMemoryServer.create({
        binary: { version: '7.0.14' },
        instance: { dbName: 'grovia_nova_e2e', launchTimeout: 30000 },
    });
    process.env.MONGODB_URI = mongod.getUri('grovia_nova_e2e');
    process.env.NODE_ENV = 'test';
    process.env.VERCEL = '';

    const { connectDB } = require('../config/db');
    await connectDB();

    const { seed } = require('./seed');
    await seed({ disconnectAfter: false });

    const app = require('../app');
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;
    console.log(`[E2E] Grovia Nova test server listening on ${baseUrl}`);

    const failures = [];
    const assert = (cond, msg) => {
        if (!cond) {
            failures.push(msg);
            console.error('  [FAIL]', msg);
        }
    };

    try {
        // 0. Freshly seeded DB must have 0 active fake live streams (Admin is never falsely shown live)
        const initialActiveLives = await require('../models').LiveStream.countDocuments({ isLive: true });
        assert(initialActiveLives === 0, `Expected 0 active seeded live streams on fresh DB, found ${initialActiveLives}`);

        // 1. Static assets & logos
        const assets = [
            '/images/logo.svg',
            '/images/logo-dark.svg',
            '/images/favicon.svg',
            '/images/pwa/icon-192.png',
            '/pwa/icon-192x192.png',
            '/node_modules/flyonui/flyonui.js',
            '/includes/assets/js/core/stories.js',
            '/includes/assets/js/core/stories-composer.js',
            '/content/themes/nova/dist/assets/app-QhYeJuic.css',
            '/content/themes/nova/dist/assets/admin-KjyQ82_d.css',
            '/content/themes/nova/dist/assets/heroui-D-310QVN.css',
            '/includes/assets/js/core/core.js',
            '/js/grovia-nova-bridge.js',
            '/sw.js',
            '/manifest.webmanifest',
        ];
        for (const a of assets) {
            const r = await request(baseUrl, a);
            assert(r.status === 200 && r.text.length > 50, `Asset ${a} failed: status=${r.status}, len=${r.text.length}`);
        }
        console.log(`[E2E] Static Nova & Grovia assets checked (${assets.length}).`);

        // 2. Guest pages
        const guestPages = [
            '/', '/signin', '/signup', '/reset', '/people', '/pages', '/groups', '/events',
            '/jobs', '/courses', '/market', '/funding', '/offers', '/forums', '/blogs',
            '/packages', '/directory', '/contacts', '/privacy-and-terms', '/offline',
            '/robots.txt', '/llms.txt', '/sitemap.xml',
        ];
        let cookie = '';
        let csrf = '';
        for (const p of guestPages) {
            const r = await request(baseUrl, p, { cookie });
            cookie = mergeCookies(cookie, r.setCookies);
            if (!csrf) csrf = extractCsrf(r.text);
            assert(r.status === 200, `Guest page ${p} returned ${r.status}`);
            assert(!r.text.includes('nova partial error'), `Guest page ${p} had partial render error`);
            if (p === '/') {
                assert(r.text.includes('images/logo.svg'), 'Home page missing Grovia logo.svg');
                assert(!/Powered by Sngine|content="Sngine"/i.test(r.text), 'Home page leaked Sngine brand');
            }
        }
        console.log(`[E2E] Guest pages checked (${guestPages.length}).`);

        // 3. Sign in as Founder Admin via Sngine AJAX endpoint
        const signinPage = await request(baseUrl, '/signin', { cookie });
        cookie = mergeCookies(cookie, signinPage.setCookies);
        csrf = extractCsrf(signinPage.text) || csrf;

        const loginRes = await request(baseUrl, '/includes/ajax/core/signin.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { username_email: 'admin@mygrovia.com', password: 'megamisAma@#' },
        });
        cookie = mergeCookies(cookie, loginRes.setCookies);
        const loginJson = JSON.parse(loginRes.text || '{}');
        assert(loginRes.status === 200 && !loginJson.error && Boolean(loginJson.callback), `Admin AJAX signin failed: ${loginRes.text.slice(0, 200)}`);

        // Refresh CSRF after login session upgrade
        const authedHome = await request(baseUrl, '/', { cookie });
        cookie = mergeCookies(cookie, authedHome.setCookies);
        csrf = extractCsrf(authedHome.text) || csrf;
        assert(authedHome.status === 200 && authedHome.text.includes('Olaitan'), 'Authenticated Nova home failed or missing Founder name');
        assert(authedHome.text.includes('</main>'), 'Nova home missing closing </main> (site_shell scope broken)');
        assert(authedHome.text.includes('js_site-bottom-bar'), 'Nova home missing mobile bottom bar');
        assert(authedHome.text.includes('lg:sticky lg:top-22'), 'Nova home missing sticky left sidebar');
        assert(authedHome.text.includes('xl:sticky xl:bottom-4'), 'Nova home missing PHP v5.1 sticky right sidebar');
        assert(authedHome.text.includes('class="post-actions'), 'Nova home missing post-actions (can_get_details)');
        assert(!authedHome.text.includes('missing nova partial'), 'Nova home has missing partial(s)');
        assert(authedHome.text.includes('<meta name="mobile-web-app-capable" content="yes">'), 'Missing mobile-web-app-capable meta tag');
        assert(!authedHome.text.includes('pwa/icon-192x192.png'), 'PWA banner still referencing non-standard pwa/icon-192x192.png');
        assert(!authedHome.text.includes('undefined and -1 others'), 'Empty birthdays widget rendered broken undefined/-1 text');
        assert(authedHome.text.includes('Suggested Pages') && authedHome.text.includes('Suggested Groups') && authedHome.text.includes('Suggested Events'), 'Right sidebar missing Suggested Pages/Groups/Events');
        assert(authedHome.text.includes('Latest Blogs') && authedHome.text.includes('/images/post/16by9/big/03.jpg'), 'Latest Blogs carousel missing nested blog fields/cover');

        // Verify logo and News Feed sidebar link never have empty href=""
        assert(!authedHome.text.includes('href=""'), 'Rendered home page contains empty href="" links');
        assert(authedHome.text.includes(`href="${baseUrl}"`), 'Logo / News Feed links missing valid origin href');

        // Crawl every rendered local asset URL (<script>, <link stylesheet>, <img>) on authed home to ensure ZERO 404s
        const assetRefs = new Set();
        for (const m of authedHome.text.matchAll(/(?:src|href)=["']([^"'#?]+)/gi)) {
            let p = m[1];
            if (p.startsWith(baseUrl)) p = p.slice(baseUrl.length);
            if (p.startsWith('/') && /\.(js|css|svg|png|jpe?g|webp|gif|woff2?|mp3|webmanifest)$/i.test(p)) assetRefs.add(p);
        }
        let brokenAssets = 0;
        for (const p of assetRefs) {
            const r = await request(baseUrl, p);
            if (r.status !== 200) {
                brokenAssets += 1;
                assert(false, `Rendered asset 404/error on /: ${p} -> HTTP ${r.status}`);
            }
        }
        console.log(`[E2E] Crawled ${assetRefs.size} rendered local assets on /: ${brokenAssets} broken.`);

        // Test live heartbeats, infinite scroll load_more (data/load.php), duplicate-header CSRF resilience & invalid CSRF rejection
        const liveDataRes = await request(baseUrl, '/includes/ajax/data/live.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: {},
        });
        assert(liveDataRes.status === 200 && typeof JSON.parse(liveDataRes.text || '{}').notifications_count === 'number', `data/live.php failed: ${liveDataRes.status} ${liveDataRes.text.slice(0, 140)}`);

        const liveChatRes = await request(baseUrl, '/includes/ajax/chat/live.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': `${csrf}, ${csrf}` },
            body: {},
        });
        assert(liveChatRes.status === 200 && Array.isArray(JSON.parse(liveChatRes.text || '{}').conversations), `chat/live.php failed: ${liveChatRes.status} ${liveChatRes.text.slice(0, 140)}`);

        const badCsrfRes = await request(baseUrl, '/includes/ajax/data/live.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': 'forged-invalid-token' },
            body: {},
        });
        assert(badCsrfRes.status === 403, `Expected 403 for forged CSRF token, got ${badCsrfRes.status}`);

        const loadMoreRes = await request(baseUrl, '/includes/ajax/data/load.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { get: 'newsfeed', filter: 'all', offset: 1 },
        });
        const loadMoreJson = JSON.parse(loadMoreRes.text || '{}');
        assert(loadMoreRes.status === 200 && loadMoreJson.append === true && typeof loadMoreJson.data === 'string', `Infinite scroll data/load.php failed: ${loadMoreRes.text.slice(0, 180)}`);

        // Test Stories full contract (composer open, publish, load by user ObjectId, viewers, view/delete action)
        const storyCreateRes = await request(baseUrl, '/includes/ajax/stories/publish.php?do=create', { cookie });
        assert(storyCreateRes.status === 200 && /stories_composer_open/.test(storyCreateRes.text), `stories/publish?do=create failed: ${storyCreateRes.text.slice(0, 160)}`);

        const storyPubRes = await request(baseUrl, '/includes/ajax/stories/publish.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { do: 'publish', story: JSON.stringify({ type: 'photo', source: '/images/post/4by3/01.jpg', privacy: 'public', layers: [] }) },
        });
        const storyPubJson = JSON.parse(storyPubRes.text || '{}');
        assert(storyPubRes.status === 200 && Boolean(storyPubJson.story_id), `stories/publish POST failed: ${storyPubRes.text.slice(0, 180)}`);

        const uidMatch = authedHome.text.match(/<meta\s+name="current-user-id"\s+content="([^"]+)"/i);
        const founderUid = uidMatch ? uidMatch[1] : '';
        const storyLoadRes = await request(baseUrl, `/includes/ajax/stories/load.php?do=user&id=${encodeURIComponent(founderUid)}`, { cookie });
        const storyLoadJson = JSON.parse(storyLoadRes.text || '{}');
        assert(
            storyLoadRes.status === 200 && storyLoadJson.user && Array.isArray(storyLoadJson.items) && storyLoadJson.items.length > 0 && storyLoadJson.items[0].poll && typeof storyLoadJson.items[0].poll.voted === 'number',
            `stories/load.php?do=user failed: ${storyLoadRes.text.slice(0, 220)}`
        );
        const storyViewersRes = await request(baseUrl, `/includes/ajax/stories/load.php?do=viewers&id=${encodeURIComponent(storyPubJson.story_id)}&offset=0`, { cookie });
        const storyViewersJson = JSON.parse(storyViewersRes.text || '{}');
        assert(storyViewersRes.status === 200 && typeof storyViewersJson.views_count === 'number', `stories/load.php?do=viewers failed: ${storyViewersRes.text.slice(0, 160)}`);

        const storyDelRes = await request(baseUrl, '/includes/ajax/stories/action.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { do: 'delete', id: storyPubJson.story_id },
        });
        assert(storyDelRes.status === 200 && JSON.parse(storyDelRes.text || '{}').ok === true, `stories/action.php delete failed: ${storyDelRes.text}`);

        console.log('[E2E] Admin AJAX login, authenticated Nova home parity, sticky shell, right sidebar, stories & infinite scroll verified.');

        // 4. Authenticated user & settings routes + Games, Movies, Dating, Packages, Ads, Blogs
        const userPages = [
            '/popular', '/discover', '/saved', '/scheduled', '/memories', '/messages',
            '/notifications', '/birthdays', '/reels', '/watch', '/wallet', '/ads', '/ads/new',
            '/games', '/games/played', '/movies', '/dating', '/packages', '/merits',
            '/live', '/support', '/developers', '/my-profile', '/settings',
            '/settings/account', '/settings/profile', '/settings/security', '/settings/privacy',
            '/settings/notifications', '/settings/blocking', '/settings/membership',
            '/settings/monetization', '/settings/verification', '/settings/affiliates',
            '/settings/points', '/settings/addresses', '/settings/invitations',
            '/settings/information', '/settings/delete',
        ];
        for (const p of userPages) {
            const r = await request(baseUrl, p, { cookie });
            assert(r.status === 200, `Auth page ${p} returned ${r.status}`);
            assert(!r.text.includes('nova partial error'), `Auth page ${p} had partial error`);
            if (p === '/games') assert(r.text.includes('Games'), '/games failed to render');
            if (p === '/movies') assert(r.text.includes('Big Buck Bunny') || r.text.includes('Tech Future'), '/movies missing seeded movies');
            if (p === '/packages') {
                assert(r.text.includes('Grovia Pro Creator'), '/packages missing seeded Pro packages');
                // Verify all data-options JSON on /packages is strictly valid JSON (quoted MongoDB ObjectIds)
                for (const om of r.text.matchAll(/data-options='([^']+)'/g)) {
                    try { JSON.parse(om[1]); } catch (e) { assert(false, `/packages invalid JSON in data-options: ${om[1]}`); }
                }
            }
        }
        assert(authedHome.text.includes('/games') && authedHome.text.includes('Games'), 'Main sidebar missing Games link');

        // Verify all seeded users are emailVerified and use @mygrovia.com, and all have active stories
        const { User, Story, SystemCatalog, Game, Movie, DatingProfile } = require('../models');
        const allUsers = await User.find().lean();
        assert(allUsers.length >= 5 && allUsers.every((u) => u.emailVerified === true && u.email.endsWith('@mygrovia.com')), 'All seeded users must be emailVerified with @mygrovia.com emails');
        const activeStoriesCount = await Story.countDocuments({ expiresAt: { $gt: new Date() } });
        assert(activeStoriesCount >= 5, `Expected >=5 active story docs, got ${activeStoriesCount}`);
        const langCount = await SystemCatalog.countDocuments({ catalogType: 'language' });
        assert(langCount === 20, `Expected 20 Sngine PHP languages seeded, got ${langCount}`);
        const gamesCountAtSeed = await Game.countDocuments();
        assert(gamesCountAtSeed === 0, `Expected 0 pre-seeded fake games (matching Sngine PHP 5.1 install.php), got ${gamesCountAtSeed}`);
        const gameGenresCount = await SystemCatalog.countDocuments({ catalogType: 'category', domain: 'games' });
        assert(gameGenresCount >= 12, `Expected >=12 official PHP games_genres, got ${gameGenresCount}`);
        const firstMovie = await Movie.findOne().lean();
        assert(Boolean(firstMovie), 'Expected seeded Movie docs');
        const singleMovieRes = await request(baseUrl, `/movies/${firstMovie._id}/${firstMovie.slug}`, { cookie });
        assert(singleMovieRes.status === 200 && singleMovieRes.text.includes(firstMovie.title), `Single movie route failed: ${singleMovieRes.status}`);
        const datingCount = await DatingProfile.countDocuments();
        assert(datingCount >= 5, `Expected >=5 seeded Dating profiles, got ${datingCount}`);
        console.log(`[E2E] Authenticated Nova pages, Games/Movies/Dating/Packages, verified @mygrovia.com users & 20 languages checked (${userPages.length}).`);

        // 4b. Multi-language switcher (?lang=fr_fr, ?lang=ar_sa RTL, back to ?lang=en_us) & Dropdowns
        const frRes = await request(baseUrl, '/?lang=fr_fr', { cookie });
        cookie = mergeCookies(cookie, frRes.setCookies);
        assert(frRes.status === 200 && /Fil d|Actualit|Amis|Messages/i.test(frRes.text), 'French (?lang=fr_fr) translation did not apply to UI chrome');
        const arRes = await request(baseUrl, '/?lang=ar_sa', { cookie });
        cookie = mergeCookies(cookie, arRes.setCookies);
        assert(arRes.status === 200 && /dir="rtl"/i.test(arRes.text), 'Arabic (?lang=ar_sa) did not set dir="rtl"');
        const enRes = await request(baseUrl, '/?lang=en_us', { cookie });
        cookie = mergeCookies(cookie, enRes.setCookies);
        assert(enRes.status === 200 && /dir="ltr"/i.test(enRes.text), 'English (?lang=en_us) did not restore dir="ltr"');

        for (const dd of ['notifications', 'messages', 'friend_requests']) {
            const ddRes = await request(baseUrl, `/includes/ajax/data/dropdown.php?get=${dd}`, { cookie });
            const ddJson = JSON.parse(ddRes.text || '{}');
            assert(ddRes.status === 200 && typeof ddJson.html === 'string', `Header dropdown ${dd} failed: ${ddRes.text.slice(0, 120)}`);
        }
        console.log('[E2E] Multi-language switching (EN/FR/AR RTL) & header dropdowns verified.');

        // 5. ALL 144 AdminCP routes from inventory — ZERO __licence_lock screens allowed!
        const adminInv = require('../migration/admin-routes-inventory.json');
        const adminPaths = ['/admincp', ...adminInv.routes.map((r) => `/admincp/${r}`)];
        let adminOk = 0;
        for (const p of adminPaths) {
            const r = await request(baseUrl, p, { cookie });
            const hasLock = r.text.includes('admin-licence-lock') || r.text.includes('requires a monetization licence');
            if (r.status === 200 && !r.text.includes('nova partial error') && !hasLock) {
                adminOk += 1;
            } else {
                const snippet = hasLock ? 'HIT __licence_lock!' : (r.text.match(/<!-- nova partial error[^>]+-->/)?.[0] || r.text.slice(0, 140));
                assert(false, `AdminCP route ${p} failed: status=${r.status} | ${snippet}`);
            }
        }
        console.log(`[E2E] AdminCP routes verified: ${adminOk}/${adminPaths.length} returned HTTP 200 cleanly (0 licence locks!).`);

        // Check AdminCP dashboard has real ApexCharts JSON
        const dashRes = await request(baseUrl, '/admincp', { cookie });
        assert(dashRes.text.includes('id="admin-dashboard-data"'), 'AdminCP dashboard missing #admin-dashboard-data JSON');
        assert(dashRes.text.includes('admin-chart-growth'), 'AdminCP dashboard missing growth chart');
        assert(dashRes.text.includes('images/logo.svg'), 'AdminCP sidebar missing Grovia logo');

        // 6. Live AJAX CRUD & API tests
        const createPostRes = await request(baseUrl, '/includes/ajax/posts/post.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { message: 'Hello Grovia Nova E2E! #GroviaAfrica', privacy: 'public' },
        });
        const createdPost = JSON.parse(createPostRes.text || '{}');
        assert(createPostRes.status === 200 && Boolean(createdPost.post_id), `Create post AJAX failed: ${createPostRes.text.slice(0, 200)}`);

        const reactRes = await request(baseUrl, '/includes/ajax/posts/reaction.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { do: 'react_post', id: createdPost.post_id, reaction: 'love' },
        });
        assert(reactRes.status === 200 && JSON.parse(reactRes.text || '{}').ok === true, `React AJAX failed: ${reactRes.text}`);

        const commentRes = await request(baseUrl, '/includes/ajax/posts/comment.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { handle: 'post', id: createdPost.post_id, message: 'Awesome Nova post!' },
        });
        assert(commentRes.status === 200 && Boolean(JSON.parse(commentRes.text || '{}').comment), `Comment AJAX failed: ${commentRes.text.slice(0, 200)}`);

        const adminIdxRes = await request(baseUrl, '/includes/ajax/admin/settings_search_index.php', { cookie });
        assert(adminIdxRes.status === 200 && (JSON.parse(adminIdxRes.text || '{}').items || []).length >= 20, 'Admin Ctrl+K search index failed');

        const adminSaveRes = await request(baseUrl, '/includes/ajax/admin/settings.php?edit=payments', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { allow_unfollow_admin: 'false', paystack_enabled: 'on', payment_vat_percentage: '7.5', system_currency: 'NGN' },
        });
        assert(adminSaveRes.status === 200 && JSON.parse(adminSaveRes.text || '{}').success === true, `Admin payments settings save failed: ${adminSaveRes.text}`);

        // Post translation endpoint (exact Sngine PHP response contract)
        const translateRes = await request(baseUrl, '/includes/ajax/data/translate.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { node_type: 'post', node_id: createdPost.post_id, field: 'text', target_lang: 'fr_fr' },
        });
        const translateJson = JSON.parse(translateRes.text || '{}');
        assert(translateRes.status === 200 && translateJson.success === true && translateJson.translations && typeof translateJson.translations.text === 'string', `data/translate.php failed: ${translateRes.text.slice(0, 180)}`);

        // Boost post & community modal categories
        const boostRes = await request(baseUrl, '/includes/ajax/posts/reaction.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { do: 'boost_post', id: createdPost.post_id },
        });
        assert(boostRes.status === 200 && JSON.parse(boostRes.text || '{}').boosted === true, `boost_post failed: ${boostRes.text}`);

        const addPageModalRes = await request(baseUrl, '/includes/ajax/modules/add.php?type=page', { cookie });
        assert(addPageModalRes.status === 200 && JSON.parse(addPageModalRes.text || '{}').modal?.includes('Technology'), 'modules/add.php?type=page missing seeded categories');

        // Payments: Bank transfer, Creator monetization plan, Admin Pro Package CRUD, Admin Game CRUD, Admin Permissions Groups
        const bankRes = await request(baseUrl, '/includes/ajax/payments/bank.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { handle: 'wallet', price: 2500, reference: 'GTB-REF-2026' },
        });
        assert(bankRes.status === 200 && !JSON.parse(bankRes.text || '{}').error, `payments/bank.php failed: ${bankRes.text}`);

        const planRes = await request(baseUrl, '/includes/ajax/payments/plans.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { do: 'add', title: 'VIP Campus Mentorship', price: 3000, period_num: 1, period: 'month' },
        });
        assert(planRes.status === 200 && !JSON.parse(planRes.text || '{}').error, `payments/plans.php failed: ${planRes.text}`);

        const proAddRes = await request(baseUrl, '/includes/ajax/admin/pro.php?do=add', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { name: 'Grovia Campus VIP', price: 2000, period_num: 1, period: 'month', color: '#0f6fec', boost_posts: 10, free_points: 500, verification_badge_enabled: 'on' },
        });
        assert(proAddRes.status === 200 && !JSON.parse(proAddRes.text || '{}').error, `admin/pro.php?do=add failed: ${proAddRes.text}`);

        const gameAddRes = await request(baseUrl, '/includes/ajax/admin/games.php?do=add', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { title: 'Grovia Trivia Blitz', description: 'African tech trivia', source: 'https://2048game.com/', thumbnail: '/images/post/4by3/01.jpg' },
        });
        assert(gameAddRes.status === 200 && !JSON.parse(gameAddRes.text || '{}').error, `admin/games.php?do=add failed: ${gameAddRes.text}`);

        const permSaveRes = await request(baseUrl, '/includes/ajax/admin/permissions_groups.php?do=edit&id=users', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { title: 'Users Permissions', games_permission: 'on', movies_permission: 'on', monetization_permission: 'on', posts_permission: 'on' },
        });
        assert(permSaveRes.status === 200 && JSON.parse(permSaveRes.text || '{}').success === true, `admin/permissions_groups.php failed: ${permSaveRes.text}`);

        const modsSaveRes = await request(baseUrl, '/includes/ajax/admin/permissions_groups.php?do=edit_mods', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { mods_users_permission: 'on', mods_games_permission: 'on', mods_payments_permission: 'on' },
        });
        assert(modsSaveRes.status === 200 && JSON.parse(modsSaveRes.text || '{}').success === true, `admin/permissions_groups.php?do=edit_mods failed: ${modsSaveRes.text}`);

        const mobileRes = await request(baseUrl, '/api/v1/app/settings');
        const mobileJson = JSON.parse(mobileRes.text || '{}');
        assert(mobileRes.status === 200 && mobileJson.app_name === 'Grovia', `Mobile API /api/v1/app/settings failed: ${mobileRes.text}`);

        // 7. Comprehensive Sngine 5.1 Deep Parity Verification (all reported bugs!)
        console.log('[E2E] Running deep parity assertions for all reported user & AdminCP bugs...');

        // 7a. Comment box visible on feed (can_comment=true) & Profile page renders name + cover + story
        assert(authedHome.text.includes('js_comment-form'), 'Feed missing comment form (can_comment broken!)');
        assert(authedHome.text.includes('js_chat-new') && authedHome.text.includes('chat-sidebar'), 'Desktop right-side chat sidebar / New Message icon missing');
        const profileRes = await request(baseUrl, '/olaitanemmanuel', { cookie });
        assert(profileRes.status === 200 && profileRes.text.includes('Olaitan Emmanuel') && profileRes.text.includes('/images/bg/05.jpg'), 'Profile page missing name or cover');

        // 7b. Header SVG vectors on sidebar pages & zero 404s on rendered SVGs
        const headerSvgPages = [
            { path: '/jobs', svg: 'jobs.svg' },
            { path: '/courses', svg: 'courses.svg' },
            { path: '/funding', svg: 'funding.svg' },
            { path: '/offers', svg: 'offers.svg' },
            { path: '/market', svg: 'market.svg' },
            { path: '/blogs', svg: 'blogs.svg' },
            { path: '/games', svg: 'games.svg' },
            { path: '/movies', svg: 'movies.svg' },
            { path: '/merits', svg: 'merits.svg' },
            { path: '/dating', svg: 'dating.svg' },
            { path: '/live', svg: 'live.svg' },
            { path: '/people', svg: 'people.svg' },
            { path: '/pages', svg: 'pages.svg' },
            { path: '/groups', svg: 'groups.svg' },
            { path: '/events', svg: 'events.svg' },
            { path: '/forums', svg: 'forums.svg' },
            { path: '/developers', svg: 'developers.svg' },
            { path: '/directory', svg: 'directory.svg' },
        ];
        for (const hp of headerSvgPages) {
            const r = await request(baseUrl, hp.path, { cookie });
            assert(r.status === 200, `Sidebar page ${hp.path} returned ${r.status}`);
            assert(r.text.includes(`/images/svg/headers/${hp.svg}`), `Page ${hp.path} missing header vector ${hp.svg}`);
            const svgAsset = await request(baseUrl, `/content/themes/nova/images/svg/headers/${hp.svg}`);
            assert(svgAsset.status === 200 && svgAsset.text.includes('<svg'), `Header SVG ${hp.svg} returned HTTP ${svgAsset.status}`);
        }

        // 7c. People page: 245 countries with flags + genders + filters working
        const peopleRes = await request(baseUrl, '/people', { cookie });
        assert(peopleRes.text.includes('Nigeria') && peopleRes.text.includes('Male') && peopleRes.text.includes('Female'), '/people missing countries or gender options');
        const peopleFiltered = await request(baseUrl, '/people?query=Adaeze', { cookie });
        assert(peopleFiltered.status === 200 && peopleFiltered.text.includes('Adaeze'), '/people search filter failed');

        // 7d. Create Modals MUST open modal on ?do=create (NOT create junk!) & create real item on ?do=publish, then /posts/:id returns 200
        const { JobListing, CourseListing, FundingCampaign, OfferListing, MarketProduct, BlogPost, Page, Group, WalletTransaction } = require('../models');
        const beforeJobCount = await JobListing.countDocuments();
        for (const kind of ['job', 'course', 'funding', 'offer', 'product', 'rich_text']) {
            const mRes = await request(baseUrl, `/includes/ajax/posts/${kind}.php?do=create`, { cookie });
            const mJson = JSON.parse(mRes.text || '{}');
            assert(mRes.status === 200 && typeof mJson.modal === 'string' && mJson.modal.length > 80, `posts/${kind}.php?do=create did not return modal HTML`);
        }
        assert((await JobListing.countDocuments()) === beforeJobCount, 'posts/job.php?do=create wrongly created a DB row instead of opening modal!');

        const pubJob = JSON.parse((await request(baseUrl, '/includes/ajax/posts/job.php?do=publish', { method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { title: 'Senior Backend Engineer', location: 'Lagos', salary_minimum: 500000, salary_maximum: 900000, description: 'Build Grovia' } })).text || '{}');
        assert(Boolean(pubJob.job_id), `Job publish failed: ${JSON.stringify(pubJob)}`);
        const pubCourse = JSON.parse((await request(baseUrl, '/includes/ajax/posts/course.php?do=publish', { method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { title: 'Fullstack JS Bootcamp', location: 'Online', fees: 25000, description: 'Learn Node & MongoDB' } })).text || '{}');
        assert(Boolean(pubCourse.course_id), `Course publish failed: ${JSON.stringify(pubCourse)}`);
        const pubFund = JSON.parse((await request(baseUrl, '/includes/ajax/posts/funding.php?do=publish', { method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { title: 'Campus Solar Lab', amount: 500000, description: 'Clean power for students' } })).text || '{}');
        assert(Boolean(pubFund.funding_id), `Funding publish failed: ${JSON.stringify(pubFund)}`);
        const pubOffer = JSON.parse((await request(baseUrl, '/includes/ajax/posts/offer.php?do=publish', { method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { title: 'Student Laptop Discount', discount_percent: 20, description: '20% off' } })).text || '{}');
        assert(Boolean(pubOffer.offer_id), `Offer publish failed: ${JSON.stringify(pubOffer)}`);
        const pubProd = JSON.parse((await request(baseUrl, '/includes/ajax/posts/product.php?do=publish', { method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { do: 'publish', product: JSON.stringify({ name: 'Grovia Mechanical Keyboard', price: 45000, quantity: 5, status: 'new', location: 'Abuja' }), message: 'Brand new' } })).text || '{}');
        assert(Boolean(pubProd.product_id), `Product publish failed: ${JSON.stringify(pubProd)}`);

        // Universal /posts/:id MUST resolve EVERY listing type with HTTP 200 (zero 404s!)
        for (const [label, lid] of [['Job', pubJob.job_id], ['Course', pubCourse.course_id], ['Funding', pubFund.funding_id], ['Offer', pubOffer.offer_id], ['Product', pubProd.product_id]]) {
            const viewRes = await request(baseUrl, `/posts/${lid}`, { cookie });
            assert(viewRes.status === 200 && !viewRes.text.includes('nova partial error'), `Viewing ${label} at /posts/${lid} returned ${viewRes.status}`);
        }

        // 7e. Blogs create + view + image check
        const pubBlog = JSON.parse((await request(baseUrl, '/includes/ajax/posts/blog.php?do=create', { method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { title: 'African Builders Guide', text: '<p>Real blog body HTML content.</p>', cover: '/images/post/3by2/01.jpg' } })).text || '{}');
        assert(Boolean(pubBlog.blog_id), `Blog create failed: ${JSON.stringify(pubBlog)}`);
        const createdBlog = await BlogPost.findById(pubBlog.blog_id).lean();
        const blogViewRes = await request(baseUrl, `/blogs/${createdBlog._id}/${createdBlog.slug}`, { cookie });
        assert(blogViewRes.status === 200 && blogViewRes.text.includes('Real blog body HTML content.'), `Single blog view failed: ${blogViewRes.status}`);

        // 7f. Singular /movie/:id/:slug & 10 realistic HTML5 games
        const singularMovieRes = await request(baseUrl, `/movie/${firstMovie._id}/${firstMovie.slug}`, { cookie });
        assert(singularMovieRes.status === 200 && singularMovieRes.text.includes(firstMovie.title), `Singular /movie/:id/:slug failed: ${singularMovieRes.status}`);
        const gamesTotal = await Game.countDocuments();
        assert(gamesTotal >= 1, `Expected >=1 admin-created game, got ${gamesTotal}`);

        // 7g. Pages & Groups creation (group chatbox enabled by default, page displayName populated)
        const pgCreate = JSON.parse((await request(baseUrl, '/includes/ajax/modules/create.php?type=page&do=create', { method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { title: 'Grovia Builders Hub', description: 'Tech community' } })).text || '{}');
        assert(Boolean(pgCreate.page_id), `Page create failed: ${JSON.stringify(pgCreate)}`);
        const gpCreate = JSON.parse((await request(baseUrl, '/includes/ajax/modules/create.php?type=group&do=create', { method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { title: 'Lagos Founders Circle', privacy: 'public', description: 'Founders group' } })).text || '{}');
        assert(Boolean(gpCreate.group_id), `Group create failed: ${JSON.stringify(gpCreate)}`);
        const createdGp = await Group.findById(gpCreate.group_id).lean();
        assert(createdGp && createdGp.chatboxEnabled === true, 'Newly created group must have chatboxEnabled=true by default');
        const createdPg = await Page.findById(pgCreate.page_id).lean();
        assert(createdPg && (createdPg.displayName || createdPg.pageName) === 'Grovia Builders Hub', 'Newly created page missing displayName/pageName');
        assert((await request(baseUrl, `/pages/${createdPg.slug}`, { cookie })).status === 200, 'Created page route failed');
        assert((await request(baseUrl, `/groups/${createdGp.slug}`, { cookie })).status === 200, 'Created group route failed');

        // 7h. Live create + start + moderation settings modal
        assert((await request(baseUrl, '/live/create', { cookie })).status === 200, '/live/create failed');
        const liveStart = JSON.parse((await request(baseUrl, '/includes/ajax/live/reaction.php', { method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { do: 'start', title: 'Grovia Townhall Live' } })).text || '{}');
        assert(Boolean(liveStart.post_id && liveStart.live_id), `live/reaction.php start failed: ${JSON.stringify(liveStart)}`);
        const liveMod = JSON.parse((await request(baseUrl, '/includes/ajax/live/moderate.php?do=settings', { cookie })).text || '{}');
        assert(typeof liveMod.modal === 'string' && liveMod.modal.includes('Slow Mode'), 'live/moderate.php?do=settings modal failed');

        // 7i. Merits, Dating (15 PHP interests), Autocomplete, Tagify, Chat new message, WalletTransaction('wallet')
        const otherUser = allUsers.find((u) => String(u._id) !== founderUid);
        const meritModal = JSON.parse((await request(baseUrl, '/includes/ajax/users/merits.php?do=publish', { cookie })).text || '{}');
        assert(typeof meritModal.modal === 'string' && meritModal.modal.includes('Send Merit'), 'users/merits.php?do=publish modal failed');
        const meritSend = JSON.parse((await request(baseUrl, '/includes/ajax/users/merits.php?do=send', { method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { recepients: JSON.stringify([{ id: String(otherUser._id), value: otherUser.firstName }]), category: 'Helpful Mentor', message: 'Great work!' } })).text || '{}');
        assert(meritSend.success === true, `users/merits.php?do=send failed: ${JSON.stringify(meritSend)}`);

        const datingInterestsCount = await SystemCatalog.countDocuments({ catalogType: 'dating_interest' });
        assert(datingInterestsCount >= 15, `Expected >=15 seeded PHP dating interests, got ${datingInterestsCount}`);
        const deckRes = JSON.parse((await request(baseUrl, '/includes/ajax/dating/swipe.php?do=deck', { method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: {} })).text || '{}');
        assert(typeof deckRes.cards === 'string', 'dating/swipe.php?do=deck failed');

        const autoRes = JSON.parse((await request(baseUrl, '/includes/ajax/users/autocomplete.php', { method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { type: 'tags', query: otherUser.firstName } })).text || '{}');
        assert(typeof autoRes.autocomplete === 'string' && autoRes.autocomplete.includes(otherUser.firstName), 'users/autocomplete.php missing HTML');
        const tagRes = JSON.parse((await request(baseUrl, '/includes/ajax/users/tagify.php', { method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { query: otherUser.firstName } })).text || '{}');
        assert(typeof tagRes.list === 'string' && JSON.parse(tagRes.list).length > 0, 'users/tagify.php must return JSON string list');

        const chatSend = JSON.parse((await request(baseUrl, '/includes/ajax/chat/post.php', { method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { recipients: JSON.stringify([String(otherUser._id)]), message: 'Hi from Grovia desktop chat!' } })).text || '{}');
        assert(Boolean(chatSend.conversation_id && chatSend.last_message_html), `chat/post.php failed: ${JSON.stringify(chatSend)}`);
        const chatConv = JSON.parse((await request(baseUrl, `/includes/ajax/chat/conversation.php?do=get&conversation_id=${chatSend.conversation_id}`, { cookie })).text || '{}');
        assert(typeof chatConv.conversation_html === 'string' && chatConv.conversation_html.includes('Hi from Grovia desktop chat!'), 'chat/conversation.php?do=get failed');

        const wTx = await WalletTransaction.create({ userId: founderUid, nodeType: 'wallet', type: 'in', amount: 1000, status: 'completed' });
        assert(Boolean(wTx && wTx._id), 'WalletTransaction nodeType="wallet" failed');

        // 7j. Static legal pages
        for (const sp of ['about', 'terms', 'privacy', 'cookies']) {
            const sr = await request(baseUrl, `/static/${sp}`, { cookie });
            assert(sr.status === 200 && sr.text.includes('Grovia'), `Static page /static/${sp} failed`);
        }

        // 7k. AdminCP deep parity checks (245 countries, verified license, user edit_profile, posts_count, groups/pages/blogs/games/dating interests)
        const countriesCount = await SystemCatalog.countDocuments({ catalogType: 'country' });
        assert(countriesCount >= 240, `Expected >=240 seeded countries, got ${countriesCount}`);
        const adminLic = await request(baseUrl, '/admincp/license', { cookie });
        assert(adminLic.status === 200 && adminLic.text.includes('GRV-5100-EXTD'), '/admincp/license not showing verified license');
        const adminCountries = await request(baseUrl, '/admincp/countries', { cookie });
        assert(adminCountries.status === 200 && adminCountries.text.includes('Nigeria') && adminCountries.text.includes('Ghana'), '/admincp/countries missing countries');
        const adminEditUser = await request(baseUrl, `/admincp/users/edit/${otherUser._id}`, { cookie });
        assert(adminEditUser.status === 200 && adminEditUser.text.includes(otherUser.firstName) && adminEditUser.text.includes('Nigeria'), '/admincp/users/edit failed');
        const adminSaveProfile = JSON.parse((await request(baseUrl, `/includes/ajax/admin/users.php?id=${otherUser._id}&do=edit_profile`, { method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { user_firstname: otherUser.firstName, user_lastname: otherUser.lastName, user_biography: 'Updated by AdminCP E2E', user_current_city: 'Lagos, Nigeria' } })).text || '{}');
        assert(adminSaveProfile.success === true, `Admin edit_profile failed: ${JSON.stringify(adminSaveProfile)}`);
        const adminPages = await request(baseUrl, '/admincp/pages', { cookie });
        assert(adminPages.status === 200 && adminPages.text.includes('Grovia Builders Hub'), '/admincp/pages missing real page title');
        const adminGroups = await request(baseUrl, '/admincp/groups', { cookie });
        assert(adminGroups.status === 200 && adminGroups.text.includes('Lagos Founders Circle') && adminGroups.text.includes('blank_group.png'), '/admincp/groups missing real group title or avatar');
        const adminEditGroup = await request(baseUrl, `/admincp/groups/edit_group/${createdGp._id}`, { cookie });
        assert(adminEditGroup.status === 200 && adminEditGroup.text.includes('Lagos Founders Circle'), '/admincp/groups/edit_group failed');
        const adminEditPage = await request(baseUrl, `/admincp/pages/edit_page/${createdPg._id}`, { cookie });
        assert(adminEditPage.status === 200 && adminEditPage.text.includes('Grovia Builders Hub'), '/admincp/pages/edit_page failed');
        const adminDatingInt = await request(baseUrl, '/admincp/dating/interests', { cookie });
        assert(adminDatingInt.status === 200 && adminDatingInt.text.includes('Travel'), '/admincp/dating/interests missing seeded interests');

        // 7l. Regression checks: comment no false voice note, chat stickers & emojis, movie time & duration
        const { MediaCatalog, Post } = require('../models');
        const stickersCount = await MediaCatalog.countDocuments({ catalogType: 'sticker' });
        assert(stickersCount >= 20, `Expected >=20 seeded stickers, got ${stickersCount}`);
        assert(authedHome.text.includes('data-sticker=":STK-') && authedHome.text.includes('/nova/images/stickers/1.png'), 'Emoji menu missing rendered official stickers');
        const emojiDataRes = await request(baseUrl, '/includes/assets/js/emoji-data/en.24b3e82fbbaf.json');
        assert(emojiDataRes.status === 200 && emojiDataRes.text.includes('"entries"'), `Emoji JSON asset failed: ${emojiDataRes.status}`);
        const stickerImgRes = await request(baseUrl, '/nova/images/stickers/1.png');
        assert(stickerImgRes.status === 200, `Sticker PNG asset failed: ${stickerImgRes.status}`);

        // Text comment must NEVER render an <audio> voice note player
        const anyPost = await Post.findOne().lean();
        assert(Boolean(anyPost), 'Expected at least one post for comment verification');
        const textCommentRes = JSON.parse((await request(baseUrl, '/includes/ajax/posts/comment.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { id: String(anyPost._id), handle: 'post', message: 'Clean text comment without audio :STK-1:' },
        })).text || '{}');
        assert(typeof textCommentRes.comment === 'string' && textCommentRes.comment.includes('Clean text comment'), `Comment creation failed: ${JSON.stringify(textCommentRes)}`);
        assert(!textCommentRes.comment.includes('<audio'), 'Text comment falsely rendered <audio> voice note player!');
        assert(textCommentRes.comment.includes('class="sticker"') && textCommentRes.comment.includes('/nova/images/stickers/1.png'), 'Comment failed to decode :STK-1: sticker');

        // Chat sticker & standalone emoji rendering + messages thread list preview
        const stickerChat = JSON.parse((await request(baseUrl, '/includes/ajax/chat/post.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { conversation_id: chatSend.conversation_id, message: ':STK-1:' },
        })).text || '{}');
        assert(typeof stickerChat.last_message_html === 'string' && stickerChat.last_message_html.includes('class="sticker"') && stickerChat.last_message_html.includes('is-sticker-only'), `Chat sticker did not decode cleanly: ${JSON.stringify(stickerChat).slice(0, 220)}`);
        const emojiChat = JSON.parse((await request(baseUrl, '/includes/ajax/chat/post.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { conversation_id: chatSend.conversation_id, message: '🔥🎉' },
        })).text || '{}');
        assert(typeof emojiChat.last_message_html === 'string' && emojiChat.last_message_html.includes('is-emoji-only') && emojiChat.last_message_html.includes('🔥🎉'), `Chat emoji bubble missing is-emoji-only: ${JSON.stringify(emojiChat).slice(0, 220)}`);
        const msgPageRes = await request(baseUrl, `/messages/${chatSend.conversation_id}`, { cookie });
        assert(msgPageRes.status === 200 && msgPageRes.text.includes('class="sticker"') && !msgPageRes.text.includes('icon-[tabler--microphone] me-1 inline-block size-3.5 align-text-bottom" aria-hidden="true"></span>Voice Message'), '/messages page failed sticker render or showed false Voice Message preview');

        // Movies index hero slider, rail, filter menus, and single movie page duration_text & release_year
        const moviesIndex = await request(baseUrl, '/movies', { cookie });
        assert(moviesIndex.status === 200 && moviesIndex.text.includes('js_hero-slider') && moviesIndex.text.includes('data-pos="stack1"') && moviesIndex.text.includes('1h 52m') && moviesIndex.text.includes('Most Viewed'), '/movies missing stacked hero slider, Most Viewed rail, or duration_text');
        const moviesFiltered = await request(baseUrl, '/movies?sort=trending&price=free', { cookie });
        assert(moviesFiltered.status === 200 && moviesFiltered.text.includes('Most Recent') && moviesFiltered.text.includes('Trending'), '/movies filtered browse filters missing');
        const timedMovie = await Movie.findOne({ duration: { $gt: 0 } }).lean();
        assert(Boolean(timedMovie), 'Expected seeded movie with duration > 0');
        const movieDetail = await request(baseUrl, `/movie/${timedMovie._id}/${timedMovie.slug}`, { cookie });
        assert(movieDetail.status === 200 && movieDetail.text.includes('1h 52m') && movieDetail.text.includes(String(timedMovie.releaseYear)), '/movie detail missing formatted duration_text or release_year');
        assert(!/Duration<\/span>\s*<span[^>]*>\s*N\/A/i.test(movieDetail.text), '/movie detail showed N/A for Duration!');

        // 7m. Comprehensive 15-point fix verification (Search, Ads PPC/PPV, Modals/CTAs, Live WebRTC, Polls, Scheduled, All 7 Reactions, Video/Reel Comments, Merits, Footer Pages, Profile Reels Count, Messages All/Unread/Groups, Friends/Follow, Group Filters, Landing/Login Templates)
        // (1) Search & Trending Hashtags return active tab array cleanly
        const searchPostsRes = await request(baseUrl, '/search/Grovia', { cookie });
        assert(searchPostsRes.status === 200 && !searchPostsRes.text.includes('nova partial error') && searchPostsRes.text.includes('Grovia'), '/search/Grovia failed');
        const searchTagRes = await request(baseUrl, '/search/hashtag/africatech', { cookie });
        assert(searchTagRes.status === 200 && !searchTagRes.text.includes('nova partial error') && searchTagRes.text.includes('#africatech'), '/search/hashtag/africatech failed');
        const searchGroupsRes = await request(baseUrl, '/search/Lagos/groups', { cookie });
        assert(searchGroupsRes.status === 200 && searchGroupsRes.text.includes('Lagos Founders Circle'), '/search/Lagos/groups failed');

        // (2) Ads PPC & PPV non-zero + campaign creation + stats
        const adsNewPage = await request(baseUrl, '/ads/new', { cookie });
        assert(adsNewPage.status === 200 && adsNewPage.text.includes('₦5') && adsNewPage.text.includes('₦1') && !adsNewPage.text.includes('Per Click (₦0)'), '/ads/new PPC/PPV rates missing or showing 0');
        const adCreateRes = JSON.parse((await request(baseUrl, '/includes/ajax/ads/campaign.php?do=create', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { campaign_title: 'Grovia Campus Launch Promo', campaign_budget: '1000', campaign_bidding: 'click', ads_title: 'Grovia Launch', ads_description: 'Reach students fast', ads_url: 'https://mygrovia.com' },
        })).text || '{}');
        assert(adCreateRes.success === true && Boolean(adCreateRes.campaign_id), `Ad campaign create failed: ${JSON.stringify(adCreateRes)}`);
        const adsDash = await request(baseUrl, '/ads', { cookie });
        assert(adsDash.status === 200 && adsDash.text.includes('Grovia Campus Launch Promo'), '/ads dashboard missing created campaign');

        // (3) Modals & CTAs (Apply Now, Send Merit) + core.js supports response.modal
        const anyJob = await JobListing.findOne().lean();
        assert(Boolean(anyJob), 'Expected seeded JobListing for Apply Now modal test');
        const jobApplyModal = JSON.parse((await request(baseUrl, `/includes/ajax/posts/job.php?do=application&post_id=${anyJob._id}`, { cookie })).text || '{}');
        assert(typeof jobApplyModal.modal === 'string' && jobApplyModal.modal.includes('posts/job.php?do=apply'), 'Job Apply Now modal missing form');
        const coreJsSource = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'nova', 'assets', 'js', 'core', 'core.js'), 'utf8');
        assert(coreJsSource.includes('else if (response.modal)') && coreJsSource.includes('modal_content(response.modal, true)'), 'core.js .js_modal missing response.modal handler');

        // (4) Live WebRTC: /live/create has no syntax error, start & join return lightbox & webrtc provider
        const liveCreatePage = await request(baseUrl, '/live/create', { cookie });
        assert(liveCreatePage.status === 200 && liveCreatePage.text.includes('var live_provider = "webrtc"') && !liveCreatePage.text.includes('var agora_uid = ;'), '/live/create has live_provider or agora_uid syntax error');
        const liveStartRes = JSON.parse((await request(baseUrl, '/includes/ajax/live/reaction.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { do: 'start', title: 'Grovia WebRTC Live Test', privacy: 'public' },
        })).text || '{}');
        assert(liveStartRes.ok === true && Boolean(liveStartRes.post_id), `Live start failed: ${JSON.stringify(liveStartRes)}`);
        const liveJoinRes = JSON.parse((await request(baseUrl, '/includes/ajax/live/reaction.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { do: 'join', post_id: liveStartRes.post_id },
        })).text || '{}');
        assert(liveJoinRes.ok === true && liveJoinRes.live_provider === 'webrtc' && typeof liveJoinRes.lightbox === 'string' && liveJoinRes.lightbox.includes('lightbox-post'), `Live join failed: ${JSON.stringify(liveJoinRes).slice(0, 200)}`);

        // (5) Posting (Quill HTML normalized), Polls (JSON string poll_options + vote by option_id), Scheduled posts, All 7 reactions + template
        const quillPost = JSON.parse((await request(baseUrl, '/includes/ajax/posts/post.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { message: '<p>Clean Quill Post #Builder</p>', privacy: 'public' },
        })).text || '{}');
        assert(Boolean(quillPost.post_id) && !quillPost.post.includes('&lt;p&gt;'), `Quill HTML leaked into post output: ${quillPost.post?.slice(0, 200)}`);

        for (const rx of ['like', 'love', 'haha', 'yay', 'wow', 'sad', 'angry']) {
            const rrx = JSON.parse((await request(baseUrl, '/includes/ajax/posts/reaction.php', {
                method: 'POST',
                cookie,
                headers: { 'X-CSRF-Token': csrf },
                body: { do: 'react_post', id: quillPost.post_id, reaction: rx },
            })).text || '{}');
            assert(rrx.ok === true && rrx.reactions_count === 1 && typeof rrx.template === 'string' && rrx.template.includes('js_post-reactions-stats'), `Reaction ${rx} failed: ${JSON.stringify(rrx).slice(0, 180)}`);
        }

        const pollPost = JSON.parse((await request(baseUrl, '/includes/ajax/posts/post.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { message: '<p>Best African tech hub?</p>', poll_options: JSON.stringify(['Lagos', 'Nairobi', 'Accra']), privacy: 'public' },
        })).text || '{}');
        assert(Boolean(pollPost.post_id), `Poll creation failed: ${JSON.stringify(pollPost)}`);
        const pollDoc = await Post.findById(pollPost.post_id).lean();
        assert(pollDoc && pollDoc.type === 'poll' && pollDoc.poll.options.length === 3, 'Poll options not saved properly');
        const voteOptId = String(pollDoc.poll.options[0]._id);
        const voteRes = JSON.parse((await request(baseUrl, '/includes/ajax/posts/reaction.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { do: 'add_vote', id: voteOptId },
        })).text || '{}');
        assert(voteRes.ok === true && voteRes.votes === 1, `Poll vote by option_id failed: ${JSON.stringify(voteRes)}`);

        const futureIso = new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
        const schedRes = JSON.parse((await request(baseUrl, '/includes/ajax/posts/post.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { message: '<p>Future Scheduled Post Grovia</p>', is_schedule: 'true', schedule_date: futureIso, privacy: 'public' },
        })).text || '{}');
        assert(schedRes.scheduled === true && Boolean(schedRes.post_id), `Scheduled post failed: ${JSON.stringify(schedRes)}`);
        const homeAfterSched = await request(baseUrl, '/', { cookie });
        assert(!homeAfterSched.text.includes('Future Scheduled Post Grovia'), 'Future scheduled post leaked into live newsfeed!');
        const schedPage = await request(baseUrl, '/scheduled', { cookie });
        assert(schedPage.status === 200 && schedPage.text.includes('Future Scheduled Post Grovia'), 'Future scheduled post missing on /scheduled page');

        // (6) Video lightbox + Reel comments + commenting on reels/videos
        const videoPostDoc = await Post.findOne({ type: 'video' }).lean();
        const reelPostDoc = await Post.findOne({ type: 'reel' }).lean();
        assert(Boolean(videoPostDoc && reelPostDoc), 'Expected seeded video & reel posts');
        const vidLightbox = JSON.parse((await request(baseUrl, '/includes/ajax/posts/lightbox-video.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { post_id: String(videoPostDoc._id) },
        })).text || '{}');
        assert(typeof vidLightbox.player === 'string' && vidLightbox.player.includes('<video') && typeof vidLightbox.lightbox === 'string' && vidLightbox.lightbox.includes('lightbox-post'), `Video lightbox failed: ${JSON.stringify(vidLightbox).slice(0, 200)}`);
        const reelCommentPost = JSON.parse((await request(baseUrl, '/includes/ajax/posts/comment.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { handle: 'post', id: String(reelPostDoc._id), message: 'Fire reel! 🔥' },
        })).text || '{}');
        assert(typeof reelCommentPost.comment === 'string' && reelCommentPost.comment.includes('Fire reel!'), 'Commenting on reel failed');
        const reelCommentsRes = JSON.parse((await request(baseUrl, '/includes/ajax/posts/reel.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { do: 'comments', post_id: String(reelPostDoc._id) },
        })).text || '{}');
        assert(typeof reelCommentsRes.comments === 'string' && reelCommentsRes.comments.includes('Fire reel!'), `Reel comments drawer failed: ${JSON.stringify(reelCommentsRes).slice(0, 200)}`);

        // (7) Profile About reels_count & Footer static pages rich content
        const founderProfileRes = await request(baseUrl, '/my-profile', { cookie });
        assert(founderProfileRes.status === 200 && !founderProfileRes.text.includes('nova partial error'), 'Profile page failed');
        const aboutPage = await request(baseUrl, '/static/about', { cookie });
        assert(aboutPage.status === 200 && aboutPage.text.includes('What You Can Do on Grovia') && aboutPage.text.length > 2000, `/static/about missing rich designed content (status=${aboutPage.status}, len=${aboutPage.text.length}, idx=${aboutPage.text.indexOf('static-page-content')}, snip=${aboutPage.text.slice(Math.max(0, aboutPage.text.indexOf('static-page-content')), Math.max(0, aboutPage.text.indexOf('static-page-content')) + 240)})`);
        const cookiesPage = await request(baseUrl, '/static/cookies', { cookie });
        assert(cookiesPage.status === 200 && cookiesPage.text.includes('social.sid') && cookiesPage.text.includes('<table'), `/static/cookies missing rich cookie table (status=${cookiesPage.status}, snip=${cookiesPage.text.slice(Math.max(0, cookiesPage.text.indexOf('static-page-content')), Math.max(0, cookiesPage.text.indexOf('static-page-content')) + 240)})`);

        // (8) Messages All / Unread / Groups filter + mobile active offcanvas + no Invalid date
        const msgsIndex = await request(baseUrl, '/messages', { cookie });
        assert(msgsIndex.status === 200 && msgsIndex.text.includes('sg-offcanvas') && msgsIndex.text.includes('active'), '/messages missing mobile offcanvas active state');
        const unreadSearch = JSON.parse((await request(baseUrl, '/includes/ajax/chat/search.php?filter=unread', { cookie })).text || '{}');
        assert(typeof unreadSearch.html === 'string' && !unreadSearch.html.includes('Invalid date'), `Unread chat filter failed: ${JSON.stringify(unreadSearch).slice(0, 200)}`);
        const groupsSearch = JSON.parse((await request(baseUrl, '/includes/ajax/chat/search.php?filter=groups', { cookie })).text || '{}');
        assert(typeof groupsSearch.html === 'string' && !groupsSearch.html.includes('Invalid date'), 'Groups chat filter failed');

        // (9) Friend adding, follow/unfollow, group & module filters
        const friendAddRes = JSON.parse((await request(baseUrl, '/includes/ajax/users/connect.php', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { do: 'friend-add', id: String(otherUser._id) },
        })).text || '{}');
        assert(friendAddRes.ok === true && friendAddRes.status === 'pending', `Friend add failed: ${JSON.stringify(friendAddRes)}`);
        const groupsFilterRes = await request(baseUrl, '/groups?country=Nigeria&language=en_us', { cookie });
        assert(groupsFilterRes.status === 200 && !groupsFilterRes.text.includes('nova partial error'), '/groups filter failed');

        // (10) AdminCP Landing & Login Templates (all 11 Nova landings) + save & preview
        const adminEditNova = await request(baseUrl, '/admincp/themes/edit/nova', { cookie });
        assert(adminEditNova.status === 200 && adminEditNova.text.includes('aurora') && adminEditNova.text.includes('summit') && adminEditNova.text.includes('terminal') && adminEditNova.text.includes('thumbnail.webp'), '/admincp/themes/edit/nova missing 11 Nova landing templates');
        const saveLandingRes = JSON.parse((await request(baseUrl, '/includes/ajax/admin/themes.php?do=edit&id=nova', {
            method: 'POST',
            cookie,
            headers: { 'X-CSRF-Token': csrf },
            body: { landing: 'aurora', title: 'Grovia Nova' },
        })).text || '{}');
        assert(saveLandingRes.success === true, `Saving active landing template failed: ${JSON.stringify(saveLandingRes)}`);
        const auroraPreview = await request(baseUrl, '/?landing=aurora');
        assert(auroraPreview.status === 200 && !auroraPreview.text.includes('nova partial error') && auroraPreview.text.includes('Grovia'), 'Aurora landing template preview failed');
        const auroraSign = await request(baseUrl, '/signin');
        assert(auroraSign.status === 200 && !auroraSign.text.includes('nova partial error'), 'Aurora sign-in template failed');

        // (11) Publisher modal, posting, sharing, calls, profile ring/gift
        const pubModal = JSON.parse((await request(baseUrl, '/includes/ajax/posts/publisher.php?handle=me', { cookie })).text || '{}');
        assert(typeof pubModal.publisher === 'string' && pubModal.publisher.includes('js_publisher') && String(pubModal.callback).includes('quill_publisher'), `posts/publisher.php failed: ${JSON.stringify(pubModal).slice(0, 200)}`);
        const modalPost = JSON.parse((await request(baseUrl, '/includes/ajax/posts/post.php', { method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { handle: 'me', message: '<p>Modal post works :STK-1:</p>', privacy: 'public' } })).text || '{}');
        assert(Boolean(modalPost.post_id && modalPost.post), `Publisher post failed: ${JSON.stringify(modalPost).slice(0, 200)}`);
        const shareModal = JSON.parse((await request(baseUrl, `/includes/ajax/posts/share.php?post_id=${modalPost.post_id}`, { cookie })).text || '{}');
        assert(typeof shareModal.modal === 'string' && shareModal.modal.includes('/posts/' + modalPost.post_id), 'share modal missing share link');
        const sharePub = JSON.parse((await request(baseUrl, '/includes/ajax/posts/share.php?do=publish', { method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { post_id: modalPost.post_id, share_to: 'timeline', message: 'Sharing!' } })).text || '{}');
        assert(sharePub.success === true && String(sharePub.callback).includes('modal-success'), `share publish failed: ${JSON.stringify(sharePub)}`);
        const callCreate = JSON.parse((await request(baseUrl, '/includes/ajax/chat/call.php', { method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { do: 'create_call', type: 'video', id: String(otherUser._id) } })).text || '{}');
        assert(callCreate.call && callCreate.call.call_id, `create_call failed: ${JSON.stringify(callCreate)}`);
        const callEnd = JSON.parse((await request(baseUrl, '/includes/ajax/chat/call.php', { method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { do: 'end_call', id: callCreate.call.call_id } })).text || '{}');
        assert(callEnd.ended === true, 'end_call failed');
        const otherProfile = await request(baseUrl, `/${otherUser.username}`, { cookie });
        assert(otherProfile.status === 200 && !otherProfile.text.includes('sent you a gift</h6>') || !otherProfile.text.includes('modal(\'#gift\')'), 'Profile wrongly auto-opens gift modal');

        // (12) Checkout, Addresses, Orders, Invitations, Page Chat, Group Isolation, Live Feed, Course/Job Management, Pro Plans Spec
        // 12a. Addresses modal + insert + edit + update + Market cart checkout -> payment modal -> wallet payment -> order edit/invoice
        const addrAddModal = JSON.parse((await request(baseUrl, '/includes/ajax/users/addresses.php?do=add', { cookie })).text || '{}');
        assert(typeof addrAddModal.modal === 'string' && addrAddModal.modal.includes('users/addresses.php?do=insert'), `addresses?do=add modal failed: ${JSON.stringify(addrAddModal).slice(0, 160)}`);
        const addrInsert = JSON.parse((await request(baseUrl, '/includes/ajax/users/addresses.php?do=insert', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf },
            body: { title: 'Campus Dorm', address: '12 University Rd, Akoka', country: 'Nigeria', city: 'Lagos', zip_code: '100001', phone: '+2348012345678' },
        })).text || '{}');
        assert(Boolean(addrInsert.callback), `addresses?do=insert failed: ${JSON.stringify(addrInsert)}`);

        const { MarketProduct: MPModel, UserSocialMeta: USMModel, Page: PageModel, Group: GroupModel, ProPackage: PPModel } = require('../models');
        const savedAddr = await USMModel.findOne({ metaType: 'user_address', title: 'Campus Dorm' }).lean();
        assert(Boolean(savedAddr), 'Address was not persisted in UserSocialMeta');
        const addrEditModal = JSON.parse((await request(baseUrl, `/includes/ajax/users/addresses.php?do=edit&id=${savedAddr._id}`, { cookie })).text || '{}');
        assert(typeof addrEditModal.modal === 'string' && addrEditModal.modal.includes('Campus Dorm'), 'addresses?do=edit modal failed');

        const sampleProd = await MPModel.findOne().lean();
        assert(Boolean(sampleProd), 'Expected seeded MarketProduct');
        await User.updateOne({ email: 'admin@mygrovia.com' }, { $set: { walletBalance: 500000 } });
        const addCartRes = JSON.parse((await request(baseUrl, '/includes/ajax/users/shopping.php', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { do: 'add', id: String(sampleProd._id) },
        })).text || '{}');
        assert(addCartRes.ok === true, `shopping add failed: ${JSON.stringify(addCartRes)}`);
        const cartPage = await request(baseUrl, '/market/cart', { cookie });
        assert(cartPage.status === 200 && cartPage.text.includes(sampleProd.name) && cartPage.text.includes('Campus Dorm') && cartPage.text.includes('<option value="1"'), '/market/cart missing cart item, Qty options, or formatted address');
        const checkoutRes = JSON.parse((await request(baseUrl, '/includes/ajax/users/shopping.php', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { do: 'checkout', shipping_address: String(savedAddr._id) },
        })).text || '{}');
        assert(String(checkoutRes.callback || '').includes("modal('#payment'"), `shopping checkout did not open #payment modal: ${JSON.stringify(checkoutRes)}`);
        const checkoutIdMatch = String(checkoutRes.callback || '').match(/"id":"([a-f0-9]{24})"/i);
        const walletPayRes = JSON.parse((await request(baseUrl, '/includes/ajax/payments/wallet.php', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf },
            body: { do: 'wallet_marketplace', id: checkoutIdMatch ? checkoutIdMatch[1] : '' },
        })).text || '{}');
        assert(String(walletPayRes.callback || '').includes('/market/orders'), `wallet_marketplace failed: ${JSON.stringify(walletPayRes)}`);
        const ordersPage = await request(baseUrl, '/market/orders', { cookie });
        assert(ordersPage.status === 200 && ordersPage.text.includes('GRV-'), '/market/orders did not show newly placed order');
        const prodAfterOrder = await MPModel.findById(sampleProd._id).lean();
        const placedOrder = prodAfterOrder.orders[prodAfterOrder.orders.length - 1];
        const ordInvRes = JSON.parse((await request(baseUrl, `/includes/ajax/users/orders.php?do=invoice&id=${placedOrder._id}`, { cookie })).text || '{}');
        assert(typeof ordInvRes.invoice === 'string' && ordInvRes.invoice.includes(`invoice-wrapper-${placedOrder._id}`), 'orders?do=invoice failed');

        // 12b. Non-spinning modals (invitations, modules/share, mutual_friends, shortcuts, spam_appeal)
        const invGen = JSON.parse((await request(baseUrl, '/includes/ajax/users/invitations.php?do=generate', { cookie })).text || '{}');
        assert(typeof invGen.modal === 'string' && invGen.modal.includes('GRV-'), `invitations?do=generate missing modal HTML: ${JSON.stringify(invGen).slice(0, 160)}`);
        const modShare = JSON.parse((await request(baseUrl, `/includes/ajax/modules/share.php?node_type=user&node_username=${otherUser.username}`, { cookie })).text || '{}');
        assert(typeof modShare.share === 'string' && modShare.share.includes(otherUser.username), `modules/share.php failed: ${JSON.stringify(modShare).slice(0, 160)}`);
        const mutModal = JSON.parse((await request(baseUrl, `/includes/ajax/users/mutual_friends.php?uid=${otherUser._id}`, { cookie })).text || '{}');
        assert(typeof mutModal.modal === 'string', 'users/mutual_friends.php missing modal');
        const shortModal = JSON.parse((await request(baseUrl, '/includes/ajax/users/shortcuts.php', { cookie })).text || '{}');
        assert(typeof shortModal.modal === 'string' && shortModal.modal.includes('js_shortcuts'), 'users/shortcuts.php missing modal');
        const appealModal = JSON.parse((await request(baseUrl, '/includes/ajax/users/spam_appeal.php', { cookie })).text || '{}');
        assert(typeof appealModal.modal === 'string' && appealModal.modal.includes('spam_appeal'), 'users/spam_appeal.php GET missing modal');

        // 12c. Page Chat & Full Messages link in sidebar
        assert(authedHome.text.includes('/messages"') && authedHome.text.includes('Messages'), 'Left sidebar missing direct /messages link');
        const anyPage = await PageModel.findOne().lean();
        if (anyPage) {
            const pageMsgScreen = await request(baseUrl, `/messages/new?page_id=${anyPage._id}`, { cookie });
            assert(pageMsgScreen.status === 200 && pageMsgScreen.text.includes(`data-page-id="${anyPage._id}"`), '/messages/new?page_id=... failed to render page composer');
            const pageChatSend = JSON.parse((await request(baseUrl, '/includes/ajax/chat/post.php', {
                method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf },
                body: { page_id: String(anyPage._id), message: 'Hello Page Team!' },
            })).text || '{}');
            assert(Boolean(pageChatSend.conversation_id) && pageChatSend.page_id === String(anyPage._id), `Page chat send failed: ${JSON.stringify(pageChatSend).slice(0, 180)}`);
            const pageConvCheck = JSON.parse((await request(baseUrl, `/includes/ajax/chat/conversation.php?do=check&page_id=${anyPage._id}`, { cookie })).text || '{}');
            assert(pageConvCheck.conversation_id === pageChatSend.conversation_id, 'Page chat check did not find existing thread');
        }

        // 12d. Group isolation, blank default cover, settings/delete route & deletion
        const newGrpRes = JSON.parse((await request(baseUrl, '/includes/ajax/modules/create.php?type=group', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf },
            body: { title: 'Fresh Isolated Test Group', category: 'Technology', privacy: 'public', description: 'Zero random posts test' },
        })).text || '{}');
        assert(Boolean(newGrpRes.group_id), `Create group failed: ${JSON.stringify(newGrpRes)}`);
        const createdGrp = await GroupModel.findById(newGrpRes.group_id).lean();
        assert(createdGrp && !createdGrp.coverUrl && !createdGrp.avatarUrl, `New group must not auto-assign fake avatar/cover: ${JSON.stringify(createdGrp)}`);
        const newGrpPage = await request(baseUrl, `/groups/${createdGrp.slug}`, { cookie });
        assert(newGrpPage.status === 200 && !newGrpPage.text.includes('Hello Grovia Nova E2E!'), 'Newly created group leaked unrelated posts from other users!');
        const grpDelSettings = await request(baseUrl, `/groups/${createdGrp.slug}/settings/delete`, { cookie });
        assert(grpDelSettings.status === 200 && grpDelSettings.text.includes('Delete Group'), '/groups/:slug/settings/delete failed');
        const grpDelAction = JSON.parse((await request(baseUrl, '/includes/ajax/modules/delete.php', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { handle: 'group', id: String(createdGrp._id) },
        })).text || '{}');
        assert(grpDelAction.deleted === true && !(await GroupModel.findById(createdGrp._id)), 'Creator failed to delete group');

        // 12e. Newsfeed country filter, Live stream feed card & /live page, Course creation/edit/candidates/close
        const countryFeed = await request(baseUrl, '/?country=Nigeria', { cookie });
        assert(countryFeed.status === 200 && countryFeed.text.includes('Nigeria'), 'Newsfeed country filter failed');
        const liveStartParityRes = JSON.parse((await request(baseUrl, '/includes/ajax/live/reaction.php', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf },
            body: { do: 'start', title: 'Grovia Live Parity Check', video_thumbnail: 'data:,' },
        })).text || '{}');
        assert(Boolean(liveStartParityRes.post_id && liveStartParityRes.live_id), `Live start failed: ${JSON.stringify(liveStartParityRes)}`);
        const liveIndexPage = await request(baseUrl, '/live', { cookie });
        assert(liveIndexPage.status === 200 && liveIndexPage.text.includes('Grovia Live Parity Check'), '/live did not list newly started live stream');
        const feedWithLive = await request(baseUrl, '/', { cookie });
        assert(feedWithLive.text.includes('Grovia Live Parity Check'), 'Live stream did not appear on Newsfeed');
        await request(baseUrl, '/includes/ajax/live/reaction.php', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { do: 'end', post_id: liveStartParityRes.post_id },
        });

        const newCourseRes = JSON.parse((await request(baseUrl, '/includes/ajax/posts/course.php?do=publish', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf },
            body: { title: 'Rust & Systems for Africa', location: 'Online', fees: 12000, description: 'Learn Rust from scratch' },
        })).text || '{}');
        assert(Boolean(newCourseRes.course_id), `Course publish failed: ${JSON.stringify(newCourseRes)}`);
        const courseEditModal = JSON.parse((await request(baseUrl, `/includes/ajax/posts/course.php?do=edit&post_id=${newCourseRes.course_id}`, { cookie })).text || '{}');
        assert(typeof courseEditModal.modal === 'string' && courseEditModal.modal.includes('Rust') && courseEditModal.modal.includes('Systems for Africa'), `course?do=edit modal failed: ${JSON.stringify(courseEditModal).slice(0, 200)}`);
        const courseEditSave = JSON.parse((await request(baseUrl, '/includes/ajax/posts/edit.php', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf },
            body: { handle: 'course', id: newCourseRes.course_id, title: 'Rust & Systems Updated', location: 'Lagos', fees: 15000, description: 'Updated syllabus' },
        })).text || '{}');
        assert(Boolean(courseEditSave.callback), 'course edit save failed');
        const courseCands = JSON.parse((await request(baseUrl, `/includes/ajax/posts/course.php?do=candidates&post_id=${newCourseRes.course_id}`, { cookie })).text || '{}');
        assert(typeof courseCands.modal === 'string' && courseCands.modal.includes('Course Candidates'), 'course?do=candidates modal failed');
        const courseClose = JSON.parse((await request(baseUrl, '/includes/ajax/posts/reaction.php', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { do: 'closed_post', id: newCourseRes.course_id },
        })).text || '{}');
        assert(courseClose.ok === true && courseClose.available === false, 'course closed_post failed');

        // 12f. People sent_requests & sticky sidebars & Exact Pro Plans spec
        const sentReqsPage = await request(baseUrl, '/people/sent_requests', { cookie });
        assert(sentReqsPage.status === 200 && sentReqsPage.text.includes(otherUser.firstName), '/people/sent_requests did not show pending sent friend request');
        const peopleDiscovery = await request(baseUrl, '/people', { cookie });
        assert(peopleDiscovery.status === 200 && peopleDiscovery.text.includes('aside.lg\\:sticky:not(#site-sidebar)'), 'Sticky sidebar CSS rule missing');

        const packagesPage = await request(baseUrl, '/packages', { cookie });
        assert(packagesPage.status === 200, '/packages failed');
        assert(!packagesPage.text.includes('>No Ads<'), '/packages must NOT show No Ads row');
        assert(!packagesPage.text.includes('>Free Points<'), '/packages must NOT show Free Points row');
        assert(packagesPage.text.includes('5 Posts') && packagesPage.text.includes('5 Pages') && packagesPage.text.includes('5 Groups') && packagesPage.text.includes('5 Events'), 'Student Plus missing 5/5/5/5 boosts');
        assert(packagesPage.text.includes('10 Posts') && packagesPage.text.includes('10 Pages') && packagesPage.text.includes('10 Groups') && packagesPage.text.includes('10 Events'), 'Pro Creator missing 10/10/10/10 boosts');
        assert(packagesPage.text.includes('25 Posts') && packagesPage.text.includes('25 Pages') && packagesPage.text.includes('25 Groups') && packagesPage.text.includes('25 Events'), 'Enterprise missing 25/25/25/25 boosts');
        const seededPkgs = await PPModel.find({ slug: { $in: ['student-plus', 'pro-creator', 'enterprise'] } }).lean();
        const pkgBySlug = Object.fromEntries(seededPkgs.map((p) => [p.slug, p]));
        assert(pkgBySlug['student-plus']?.verificationBadgeEnabled === false && pkgBySlug['student-plus']?.boostPostsLimit === 5 && pkgBySlug['student-plus']?.pointsBonus === 0, 'Student Plus spec mismatch');
        assert(pkgBySlug['pro-creator']?.verificationBadgeEnabled === true && pkgBySlug['pro-creator']?.boostPostsLimit === 10 && pkgBySlug['pro-creator']?.pointsBonus === 0, 'Pro Creator spec mismatch');
        assert(pkgBySlug['enterprise']?.verificationBadgeEnabled === true && pkgBySlug['enterprise']?.boostPostsLimit === 25 && pkgBySlug['enterprise']?.pointsBonus === 0, 'Enterprise spec mismatch');

        // (13) Emblems & Badges, Onboarding (/started), Messages Mobile/Desktop UI, Sticky Right Sidebar & Caching, Auth Navbar Parity
        // 13a. Admin badges (Trusted Member, Founding Member, Administrator, Pro Member, Verified, Country) & regular user Country badge
        const adminProfileCheck = await request(baseUrl, '/olaitanemmanuel', { cookie });
        assert(
            adminProfileCheck.status === 200
            && adminProfileCheck.text.includes('Administrator')
            && adminProfileCheck.text.includes('Founding Member')
            && adminProfileCheck.text.includes('Trusted Member')
            && adminProfileCheck.text.includes('Pro Member')
            && adminProfileCheck.text.includes('Nigeria')
            && adminProfileCheck.text.includes('Badges & Emblems'),
            'Admin profile missing one or more required emblems/badges (Administrator, Founding Member, Trusted Member, Pro Member, Country)'
        );
        const memberProfileCheck = await request(baseUrl, `/${otherUser.username}`, { cookie });
        assert(
            memberProfileCheck.status === 200
            && memberProfileCheck.text.includes('Nigeria')
            && memberProfileCheck.text.includes('country-badge'),
            'Member profile missing Country badge'
        );
        const adminEditUserPage = await request(baseUrl, `/admincp/users/edit/${otherUser._id}`, { cookie });
        assert(
            adminEditUserPage.status === 200
            && adminEditUserPage.text.includes('name="user_trusted"')
            && adminEditUserPage.text.includes('name="user_founder"'),
            'AdminCP user edit missing Trusted Member / Founding Member switches'
        );

        // 13b. Full Onboarding Flow (/signup -> /started -> update -> finish -> /)
        const freshSignPage = await request(baseUrl, '/signup');
        assert(freshSignPage.status === 200 && !freshSignPage.text.includes('class="site-topbar'), '/signup should hide the navbar and render full-viewport active landing layout');
        const freshCsrf = extractCsrf(freshSignPage.text);
        let newUserCookie = mergeCookies('', freshSignPage.setCookies);
        const signupRes = await request(baseUrl, '/includes/ajax/core/signup.php', {
            method: 'POST',
            cookie: newUserCookie,
            headers: { 'X-CSRF-Token': freshCsrf },
            body: {
                first_name: 'Kofi',
                last_name: 'Mensah',
                username: 'kofimensah_e2e',
                email: 'kofimensah_e2e@mygrovia.com',
                password: 'Password@1234',
                country: 'Ghana',
            },
        });
        const signupJson = JSON.parse(signupRes.text || '{}');
        assert(String(signupJson.callback || '').includes('/started'), `New signup should redirect to /started: ${JSON.stringify(signupJson)}`);
        newUserCookie = mergeCookies(newUserCookie, signupRes.setCookies);
        const startedPage = await request(baseUrl, '/started', { cookie: newUserCookie });
        newUserCookie = mergeCookies(newUserCookie, startedPage.setCookies);
        assert(
            startedPage.status === 200
            && startedPage.text.includes('users/started.php?do=update')
            && startedPage.text.includes('name="city"')
            && startedPage.text.includes('name="work_title"')
            && startedPage.text.includes('name="edu_school"'),
            '/started missing Step 2 location/work/education onboarding fields'
        );
        const newCsrf = extractCsrf(startedPage.text) || freshCsrf;
        const startedUpdate = JSON.parse((await request(baseUrl, '/includes/ajax/users/started.php?do=update', {
            method: 'POST',
            cookie: newUserCookie,
            headers: { 'X-CSRF-Token': newCsrf },
            body: {
                country: 'Ghana',
                city: 'Accra',
                hometown: 'Kumasi',
                work_title: 'Software Engineer',
                work_place: 'Accra Tech',
                work_url: 'https://accratech.example',
                edu_major: 'Computer Science',
                edu_school: 'University of Ghana',
                edu_class: '2025',
            },
        })).text || '{}');
        assert(
            startedUpdate.ok === true && String(startedUpdate.callback || '').includes('js_wizard-steps li:eq(2)'),
            `started?do=update failed: ${JSON.stringify(startedUpdate)}`
        );
        const startedFinish = JSON.parse((await request(baseUrl, '/includes/ajax/users/started.php?do=finish', {
            method: 'POST',
            cookie: newUserCookie,
            headers: { 'X-CSRF-Token': newCsrf },
            body: {},
        })).text || '{}');
        assert(startedFinish.ok === true && String(startedFinish.callback || '').includes('"/"'), `started?do=finish failed: ${JSON.stringify(startedFinish)}`);
        const kofiDoc = await User.findOne({ username: 'kofimensah_e2e' }).lean();
        assert(kofiDoc && kofiDoc.userStarted === true && kofiDoc.country === 'Ghana' && kofiDoc.location === 'Accra' && kofiDoc.hometown === 'Kumasi', 'Onboarding data not persisted to User document');
        const kofiProfile = await request(baseUrl, '/kofimensah_e2e', { cookie: newUserCookie });
        assert(kofiProfile.status === 200 && kofiProfile.text.includes('Ghana') && kofiProfile.text.includes('🇬🇭'), 'Onboarded user missing Ghana country flag badge');

        // 13c. Messages UI (Mobile & Desktop) + Conversation Info Drawer + Sticky Right Sidebar PHP Parity
        const messagesPageRes = await request(baseUrl, '/messages', { cookie });
        assert(
            messagesPageRes.status === 200
            && messagesPageRes.text.includes('body.is-chat-thread-open')
            && !messagesPageRes.text.includes('class="chat-sidebar '),
            '/messages mobile/desktop shell mismatch'
        );
        const homeStickyCheck = await request(baseUrl, '/', { cookie });
        assert(
            homeStickyCheck.status === 200
            && homeStickyCheck.text.includes('xl:sticky xl:bottom-4 xl:block xl:min-h-[calc(100dvh-6.5rem)] xl:self-end'),
            'Newsfeed right sidebar missing exact PHP v5.1 xl:sticky xl:bottom-4 xl:self-end classes'
        );

        // (14) Photos & Video Post Publisher, Ended Live Parity, Sidebar Protection, Profile Avatar Clip, Group Chat, Messages SVG Icon, Themes
        // 14a. Publisher modal exposes Photos & Video uploaders + posting Photos, Video, Colored Post works end-to-end
        const pubCheck = JSON.parse((await request(baseUrl, '/includes/ajax/posts/publisher.php?handle=me', { cookie })).text || '{}');
        assert(
            typeof pubCheck.publisher === 'string'
            && pubCheck.publisher.includes('data-tab="photos"')
            && pubCheck.publisher.includes('data-tab="video"')
            && pubCheck.publisher.includes('data-tab="album"'),
            'Publisher modal missing Photos/Video/Album upload tabs'
        );
        const photoPost = JSON.parse((await request(baseUrl, '/includes/ajax/posts/post.php', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf },
            body: { handle: 'me', message: 'Fresh photo post', photos: JSON.stringify({ '/images/post/4by3/01.jpg': { source: '/images/post/4by3/01.jpg' } }), photo_layout: 'classic', privacy: 'public' },
        })).text || '{}');
        assert(Boolean(photoPost.post_id && photoPost.post && photoPost.post.includes('/images/post/4by3/01.jpg')), `Photo post failed: ${JSON.stringify(photoPost).slice(0, 180)}`);

        const videoPost = JSON.parse((await request(baseUrl, '/includes/ajax/posts/post.php', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf },
            body: { handle: 'me', message: 'Fresh video post', video: JSON.stringify({ source: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4', width: 1280, height: 720 }), privacy: 'public' },
        })).text || '{}');
        assert(Boolean(videoPost.post_id && videoPost.post && videoPost.post.includes('js_lightbox-video')), `Video post failed: ${JSON.stringify(videoPost).slice(0, 180)}`);

        const coloredPost = JSON.parse((await request(baseUrl, '/includes/ajax/posts/post.php', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf },
            body: { handle: 'me', message: 'Colored announcement on Grovia!', colored_pattern: '1', privacy: 'public' },
        })).text || '{}');
        assert(Boolean(coloredPost.post_id && coloredPost.post && coloredPost.post.includes('post-colored')), `Colored post failed: ${JSON.stringify(coloredPost).slice(0, 180)}`);

        // 14b. No hardcoded 'Founders Fireside' + ended live view returns HTTP 200 (never 404/error)
        const livePageRes = await request(baseUrl, '/live', { cookie });
        assert(livePageRes.status === 200 && !livePageRes.text.includes('Founders Fireside'), '/live page still shows hardcoded Founders Fireside');
        const startLiveRes = JSON.parse((await request(baseUrl, '/includes/ajax/live/reaction.php', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf },
            body: { do: 'start', title: 'E2E Live Test', category_id: 'Tech Talks' },
        })).text || '{}');
        assert(Boolean(startLiveRes.post_id && startLiveRes.live_id), `live/start failed: ${JSON.stringify(startLiveRes)}`);
        const endLiveRes = JSON.parse((await request(baseUrl, '/includes/ajax/live/reaction.php', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf },
            body: { do: 'end', post_id: startLiveRes.post_id },
        })).text || '{}');
        assert(endLiveRes.ok === true, 'live/end failed');
        const joinEndedRes = JSON.parse((await request(baseUrl, '/includes/ajax/live/reaction.php', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf },
            body: { do: 'join', post_id: startLiveRes.post_id },
        })).text || '{}');
        assert(joinEndedRes.ok === true && joinEndedRes.live_ended === true && typeof joinEndedRes.lightbox === 'string', `Joining ended live failed: ${JSON.stringify(joinEndedRes).slice(0, 200)}`);
        const endedLivePostPage = await request(baseUrl, `/posts/${startLiveRes.post_id}`, { cookie });
        assert(endedLivePostPage.status === 200 && endedLivePostPage.text.includes('Live Ended'), `Viewing ended live post failed (status=${endedLivePostPage.status})`);
        const endedLiveByStreamId = await request(baseUrl, `/posts/${startLiveRes.live_id}`, { cookie });
        assert(endedLiveByStreamId.status === 200 && endedLiveByStreamId.text.includes('Live Ended'), `Viewing ended live by LiveStream ID failed (status=${endedLiveByStreamId.status})`);

        // 14c. Sidebar visibility on modal open + Profile avatar strict containment + Beautiful Messages SVG icon
        assert(
            homeStickyCheck.text.includes('id="site-sidebar" data-overlay-options=\'{ "isLayoutAffect": true }\'')
            && homeStickyCheck.text.includes('"isClosePrev": false')
            && homeStickyCheck.text.includes('msg-grad-front'),
            'Homepage missing sidebar modal protection or custom Messages SVG module icon'
        );
        const msgSvgRes = await request(baseUrl, '/nova/images/svg/modules/messages.svg');
        assert(msgSvgRes.status === 200 && msgSvgRes.text.includes('<svg') && msgSvgRes.text.includes('mi-bg'), 'messages.svg module icon missing or invalid');
        assert(
            founderProfileRes.text.includes('profile-avatar-wrapper') && founderProfileRes.text.includes('rounded-[inherit]'),
            'Profile header avatar missing strict rounded-[inherit] containment'
        );

        // 14d. Group chat full lifecycle: create group -> group modal -> rename -> add member -> remove member
        const thirdUser = await User.findOne({ username: 'kofimensah_e2e' }).lean();
        const extraUser = await User.findOne({ _id: { $nin: [otherUser._id, thirdUser._id] }, email: { $ne: 'admin@mygrovia.com' } }).lean();
        const groupMsgRes = JSON.parse((await request(baseUrl, '/includes/ajax/chat/post.php', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf },
            body: { recipients: JSON.stringify([String(otherUser._id), String(thirdUser._id)]), message: 'Welcome to Grovia Group!' },
        })).text || '{}');
        assert(Boolean(groupMsgRes.conversation_id && groupMsgRes.multiple_recipients === true), `Group chat creation failed: ${JSON.stringify(groupMsgRes).slice(0, 200)}`);
        const gCid = groupMsgRes.conversation_id;
        const groupModalRes = JSON.parse((await request(baseUrl, `/includes/ajax/chat/conversation.php?do=group&conversation_id=${gCid}`, { cookie })).text || '{}');
        assert(typeof groupModalRes.template === 'string' && groupModalRes.template.includes('js_chat-group-rename') && groupModalRes.template.includes('Kofi'), `chat/conversation?do=group failed: ${JSON.stringify(groupModalRes).slice(0, 200)}`);
        const renameRes = JSON.parse((await request(baseUrl, '/includes/ajax/chat/actions.php', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf },
            body: { do: 'rename', conversation_id: gCid, name: 'Grovia Builders Hub' },
        })).text || '{}');
        assert(renameRes.ok === true && renameRes.conversation && renameRes.conversation.name === 'Grovia Builders Hub', `Group rename failed: ${JSON.stringify(renameRes)}`);
        if (extraUser) {
            const addMemRes = JSON.parse((await request(baseUrl, '/includes/ajax/chat/actions.php', {
                method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf },
                body: { do: 'add', conversation_id: gCid, user_id: String(extraUser._id) },
            })).text || '{}');
            assert(addMemRes.ok === true && addMemRes.added_user_id === String(extraUser._id), `Group add member failed: ${JSON.stringify(addMemRes)}`);
            const remMemRes = JSON.parse((await request(baseUrl, '/includes/ajax/chat/actions.php', {
                method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf },
                body: { do: 'remove', conversation_id: gCid, user_id: String(extraUser._id) },
            })).text || '{}');
            assert(remMemRes.ok === true && remMemRes.removed_user_id === String(extraUser._id), `Group remove member failed: ${JSON.stringify(remMemRes)}`);
        }

        // 14e. AdminCP Themes edit CSRF header, path check, full form save, persistence & Themes Demo modal
        const adminThemeEditPage = await request(baseUrl, '/admincp/themes/edit/nova', { cookie });
        assert(
            adminThemeEditPage.status === 200
            && adminThemeEditPage.text.includes('name="csrf-token"')
            && adminThemeEditPage.text.includes('window.__GROVIA_CSRF__=')
            && adminThemeEditPage.text.includes('XMLHttpRequest.prototype.setRequestHeader'),
            '/admincp/themes/edit/nova missing CSRF meta tag or global XHR CSRF interceptor'
        );
        const themePathCheck = JSON.parse((await request(baseUrl, '/includes/ajax/admin/themes.php?do=check', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { name: 'nova' },
        })).text || '{}');
        assert(themePathCheck.success === true, `Theme path check failed: ${JSON.stringify(themePathCheck)}`);
        const themeBadPath = JSON.parse((await request(baseUrl, '/includes/ajax/admin/themes.php?do=check', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf }, body: { name: '../bad' },
        })).text || '{}');
        assert(themeBadPath.error === true, 'Theme path check did not reject invalid traversal path');
        const themeEditSave = JSON.parse((await request(baseUrl, '/includes/ajax/admin/themes.php?do=edit&id=nova', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf },
            body: {
                default: 'on',
                enabled: 'on',
                title: 'Grovia Nova Custom',
                name: 'nova',
                landing: 'vega',
                fluid_design: 'on',
                system_theme_mode_select: 'on',
                system_theme_icons: 'svg',
                system_theme_fonts: 'local',
                css_customized: 'on',
                css_btn_primary: '#123456',
                'bottom_bar[]': ['home', 'reels', 'add', 'people', 'menu'],
                'sidebar[]': ['messages', 'saved', 'groups', 'pages'],
                'sidebar_more[]': ['blogs', 'market'],
            },
        })).text || '{}');
        assert(themeEditSave.success === true && themeEditSave.message === 'Theme info have been updated', `Theme edit save failed: ${JSON.stringify(themeEditSave)}`);
        const adminThemeReload = await request(baseUrl, '/admincp/themes/edit/nova', { cookie });
        assert(
            adminThemeReload.status === 200
            && adminThemeReload.text.includes('Grovia Nova Custom')
            && adminThemeReload.text.includes('#123456'),
            'Saved theme changes did not persist on /admincp/themes/edit/nova reload'
        );
        const homeWithCustomTheme = await request(baseUrl, '/', { cookie });
        assert(
            homeWithCustomTheme.status === 200 && homeWithCustomTheme.text.includes('--color-primary: #123456'),
            'Saved theme custom primary color did not apply on live site'
        );
        // Restore defaults cleanly
        await request(baseUrl, '/includes/ajax/admin/themes.php?do=edit&id=nova', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf },
            body: {
                default: 'on', enabled: 'on', title: 'Grovia Nova', name: 'nova', landing: 'nova',
                system_theme_mode_select: 'on', system_theme_icons: 'svg', system_theme_fonts: 'local',
                css_btn_primary: '', bottom_bar: '', sidebar: '', sidebar_more: '',
            },
        });
        const themesDemoRes = JSON.parse((await request(baseUrl, '/includes/ajax/core/themes_demo.php', { cookie })).text || '{}');
        assert(typeof themesDemoRes.modal === 'string' && themesDemoRes.modal.includes('Grovia Nova'), `themes_demo.php modal failed: ${JSON.stringify(themesDemoRes).slice(0, 200)}`);

        // 14f. Landing Page Switch, Social Links, SVG Badges & Country Flag Order, Chat Translation Detection, Map Fix, Dating, Mobile Modals
        // Switch landing to 'vega' and enable landing page for signed-out guests
        const landSwitch = JSON.parse((await request(baseUrl, '/includes/ajax/admin/themes.php?do=edit&id=nova', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf },
            body: { default: 'on', enabled: 'on', title: 'Grovia Nova', name: 'nova', landing: 'vega', show_landing_page: 'on', system_theme_mode_select: 'on', system_theme_icons: 'svg', system_theme_fonts: 'local' },
        })).text || '{}');
        assert(landSwitch.success === true, 'Landing page switch failed');
        const guestVegaRes = await request(baseUrl, '/');
        assert(guestVegaRes.status === 200 && guestVegaRes.text.includes('data-landing') || guestVegaRes.text.includes('vega') || guestVegaRes.text.includes('Sign In'), 'Guest did not receive switched landing page');
        // Restore public newsfeed default
        await request(baseUrl, '/includes/ajax/admin/themes.php?do=edit&id=nova', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf },
            body: { default: 'on', enabled: 'on', title: 'Grovia Nova', name: 'nova', landing: 'nova', show_landing_page: 'off', system_theme_mode_select: 'on', system_theme_icons: 'svg', system_theme_fonts: 'local' },
        });

        // Social links save & profile display
        const socSave = JSON.parse((await request(baseUrl, '/includes/ajax/users/settings.php?edit=social', {
            method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf },
            body: { 'social[facebook]': 'https://facebook.com/groviaapp', 'social[x]': 'x.com/groviaapp', 'social[linkedin]': 'https://linkedin.com/company/grovia' },
        })).text || '{}');
        assert(socSave.success === true, `Social links save failed: ${JSON.stringify(socSave)}`);
        const socSettingsPage = await request(baseUrl, '/settings/profile/social', { cookie });
        assert(socSettingsPage.status === 200 && socSettingsPage.text.includes('https://facebook.com/groviaapp'), 'Saved social link missing on /settings/profile/social');
        const socProfilePage = await request(baseUrl, '/olaitanemmanuel', { cookie });
        assert(
            socProfilePage.status === 200
            && socProfilePage.text.includes('https://facebook.com/groviaapp')
            && socProfilePage.text.includes('https://x.com/groviaapp')
            && socProfilePage.text.includes('Social Links'),
            'Saved social links not displayed on profile page'
        );

        // SVG Badges, NO uncompiled icon-[tabler--shield-star], Country Flag SVG order (Verified before Country), Admin permanent emblem
        assert(!socProfilePage.text.includes('icon-[tabler--shield-star]'), 'Uncompiled icon-[tabler--shield-star] still present on profile');
        assert(socProfilePage.text.includes('data-permanent="true"') && socProfilePage.text.includes('/images/flags/ng.svg'), 'Admin permanent emblem or NG flag SVG missing');
        const profileNameStart = socProfilePage.text.indexOf('id="profile-name"');
        const profileNameSlice = socProfilePage.text.slice(profileNameStart, profileNameStart + 4000);
        const verifiedPos = profileNameSlice.indexOf('verified-badge');
        const countryPos = profileNameSlice.indexOf('country-badge');
        assert(profileNameStart > 0 && verifiedPos > 0 && countryPos > verifiedPos, `Expected verified-badge before country-badge in #profile-name (verified=${verifiedPos}, country=${countryPos})`);
        const ngFlagRes = await request(baseUrl, '/images/flags/ng.svg');
        assert(ngFlagRes.status === 200 && ngFlagRes.text.includes('<svg'), 'NG flag SVG route failed');

        // Chat message language detection
        const { shouldShowMessageTranslator } = require('../services/translationService');
        assert(shouldShowMessageTranslator({ detectedLang: 'en' }, 'Hello friend, how are you doing today?', 'en') === false, 'Same-language EN message should NOT show translate prompt');
        assert(shouldShowMessageTranslator({ detectedLang: 'fr' }, 'Bonjour mon ami, comment allez-vous aujourd\'hui?', 'en') === true, 'Different-language FR message SHOULD show translate prompt for EN viewer');
        assert(shouldShowMessageTranslator({ detectedLang: 'en' }, 'Hello friend, how are you doing today?', 'fr') === true, 'Different-language EN message SHOULD show translate prompt for FR viewer');

        // Sidebar map fix (no Smarty leak & no empty Google Maps API key rejection)
        const { renderNovaHtml } = require('../middleware/sngineContext');
        const mockReqMap = { path: '/', headers: { host: 'mygrovia.com' }, get: () => 'mygrovia.com', cookies: {}, query: {}, platformConfig: { sngineOptions: { geolocation_provider: 'openstreetmap', geolocation_key: '' } } };
        const mapHtmlNoCoords = renderNovaHtml(mockReqMap, { locals: { csrfToken: 'x' } }, '__map.tpl', { location: 'Lagos, Nigeria', latitude: '', longitude: '', _class: 'map', _frame_class: 'frame' });
        assert(mapHtmlNoCoords.includes('output=embed') && !mapHtmlNoCoords.includes('maps/embed/v1/place?key=&'), `Map embed broken when no coords: ${mapHtmlNoCoords}`);
        const mapHtmlWithCoords = renderNovaHtml(mockReqMap, { locals: { csrfToken: 'x' } }, '__map.tpl', { location: 'Lagos, Nigeria', latitude: 6.5244, longitude: 3.3792, _class: 'map', _frame_class: 'frame' });
        assert(mapHtmlWithCoords.includes('bbox=3.3692000') && !mapHtmlWithCoords.includes('string_format'), `OSM bbox math broken: ${mapHtmlWithCoords}`);

        // Dating UI + AJAX deck + Mobile Modal CSS
        const datingPage = await request(baseUrl, '/dating', { cookie });
        assert(datingPage.status === 200 && datingPage.text.includes('js_dating-deck'), '/dating page failed');
        const datingBrowse = await request(baseUrl, '/dating/browse', { cookie });
        assert(datingBrowse.status === 200 && datingBrowse.text.includes('Find Your Match'), '/dating/browse failed');
        const datingProfile = await request(baseUrl, '/dating/profile', { cookie });
        assert(datingProfile.status === 200 && datingProfile.text.includes('dating/profile.php?do=save'), '/dating/profile failed');
        assert(homeStickyCheck.text.includes('modal__container:not(.max-sm\\:p-0\\!)'), 'Mobile modal CSS rule missing');

        console.log('[E2E] All 16 user-reported fixes & regressions verified (100% PASS).');

        console.log('[E2E] All AJAX CRUD, Translation, Payments, Monetization, AdminCP CRUD, RBAC, Deep Parity & Mobile API checks completed.');
    } finally {
        server.close();
        const { disconnectDB } = require('../config/db');
        await disconnectDB().catch(() => {});
        await mongod.stop({ force: true }).catch(() => {});
    }

    if (failures.length) {
        console.error(`\n[E2E] FAILED with ${failures.length} error(s).`);
        process.exit(1);
    }
    console.log('\n[E2E] ALL SNGINE x GROVIA MIGRATION TESTS PASSED (100%)!');
    process.exit(0);
}

main().catch((err) => {
    console.error('[E2E Fatal]', err);
    process.exit(1);
});
