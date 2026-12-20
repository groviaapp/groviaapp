const assert = require('node:assert');
const http = require('node:http');
const { MongoMemoryServer } = require('mongodb-memory-server');

function request(port, method, reqPath, headers = {}, body = null) {
    return new Promise((resolve, reject) => {
        const req = http.request({ hostname: '127.0.0.1', port, path: reqPath, method, headers }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({
                status: res.statusCode,
                headers: res.headers,
                body: Buffer.concat(chunks).toString('utf8'),
            }));
        });
        req.on('error', reject);
        if (body) req.write(body);
        req.end();
    });
}

function extractCsrf(html) {
    const m = /<meta name="csrf-token" content="([^"]+)"/.exec(html);
    return m ? m[1] : '';
}

function extractCookie(res, prevCookie = '') {
    const setCookie = res.headers['set-cookie'];
    if (!setCookie || !setCookie.length) return prevCookie;
    return setCookie[0].split(';')[0];
}

(async () => {
    const mongod = await MongoMemoryServer.create({
        binary: { version: '7.0.14' },
        instance: { dbName: 'social_e2e', launchTimeout: 30000 },
    });
    process.env.MONGODB_URI = mongod.getUri('social_e2e');

    const { connectDB, disconnectDB } = require('../config/db');
    const { seed } = require('./seed');
    const app = require('../app');

    await connectDB();
    await seed({ disconnectAfter: false });

    const server = app.listen(0);
    const { port } = server.address();

    try {
        // 1. Register a brand-new standard user
        let page = await request(port, 'GET', '/sign-up');
        let cookie = extractCookie(page);
        let csrf = extractCsrf(page.body);
        assert.ok(csrf, 'CSRF token should exist on /sign-up');

        const signupRes = await request(port, 'POST', '/auth/sign-up', {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Cookie: cookie,
            'x-csrf-token': csrf,
        }, JSON.stringify({
            firstName: 'Test',
            lastName: 'Member',
            email: 'testuser@mygrovia.com',
            password: 'User@1234',
            confirmPassword: 'User@1234',
        }));
        assert.strictEqual(signupRes.status, 200);
        cookie = extractCookie(signupRes, cookie);

        // Refresh CSRF after session creation
        const myProfileRes = await request(port, 'GET', '/my-profile', { Cookie: cookie });
        assert.strictEqual(myProfileRes.status, 200);
        assert.ok(myProfileRes.body.includes('Test Member'));
        csrf = extractCsrf(myProfileRes.body);

        // 2. Standard user RBAC check: MUST get 403 on /admin
        const userAdminDeny = await request(port, 'GET', '/admin', { Cookie: cookie });
        assert.strictEqual(userAdminDeny.status, 403);
        console.log('[PASS] Standard user signup + profile render + 403 Admin RBAC enforcement.');

        // 3. Create post, react (multi-reaction breakdown), question post, comment, and vote on seeded poll
        const postRes = await request(port, 'POST', '/api/posts', {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Cookie: cookie,
            'x-csrf-token': csrf,
        }, JSON.stringify({ content: 'Hello from E2E local test #social', audience: 'public' }));
        assert.strictEqual(postRes.status, 201);
        const createdPost = JSON.parse(postRes.body).post;
        assert.ok(createdPost._id);

        const qPostRes = await request(port, 'POST', '/api/posts', {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Cookie: cookie,
            'x-csrf-token': csrf,
        }, JSON.stringify({ type: 'question', content: 'What tools do you use for Node.js?', audience: 'public' }));
        assert.strictEqual(qPostRes.status, 201);
        assert.strictEqual(JSON.parse(qPostRes.body).post.type, 'question');

        const reactRes = await request(port, 'POST', `/api/posts/${createdPost._id}/react`, {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Cookie: cookie,
            'x-csrf-token': csrf,
        }, JSON.stringify({ type: 'love' }));
        assert.strictEqual(reactRes.status, 200);
        const reactJson = JSON.parse(reactRes.body);
        assert.strictEqual(reactJson.likesCount, 1);
        assert.strictEqual(reactJson.reactionsBreakdown.love, 1);
        assert.strictEqual(JSON.parse(reactRes.body).likesCount, 1);

        const commentRes = await request(port, 'POST', `/api/posts/${createdPost._id}/comments`, {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Cookie: cookie,
            'x-csrf-token': csrf,
        }, JSON.stringify({ content: 'First live comment!' }));
        assert.strictEqual(commentRes.status, 201);

        // Search finds new post
        const searchRes = await request(port, 'GET', '/api/search?q=E2E', { Accept: 'application/json', Cookie: cookie });
        assert.strictEqual(searchRes.status, 200);
        assert.ok(JSON.parse(searchRes.body).results.posts.length >= 1);
        console.log('[PASS] Post create, reaction, comment, and global search persisted in MongoDB.');

        // 3b. Event creation with date + AM/PM timeslot parses accurately
        const evCreateRes = await request(port, 'POST', '/api/events', {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Cookie: cookie,
            'x-csrf-token': csrf,
        }, JSON.stringify({
            title: 'Lagos Product Meetup',
            description: 'Weekly builders sync',
            startDate: '2026-12-25',
            startTime: '02:30 PM',
            durationText: '2hr',
            location: '14 Adeola Odeku St, Lagos, Nigeria',
        }));
        assert.strictEqual(evCreateRes.status, 201);
        const createdEv = JSON.parse(evCreateRes.body).event;
        assert.strictEqual(createdEv.startDate, '2026-12-25');
        assert.strictEqual(createdEv.startTime, '02:30 PM');
        const parsedAt = new Date(createdEv.startAt);
        assert.strictEqual(parsedAt.getHours(), 14);
        assert.strictEqual(parsedAt.getMinutes(), 30);
        console.log('[PASS] Event creation timeslot (date + AM/PM startTime) verified.');

        // 4. Sign in as Super Admin and verify Admin Control Panel + RBAC + CMS + Report resolution
        await request(port, 'POST', '/auth/logout', { Cookie: cookie, 'x-csrf-token': csrf, Accept: 'application/json' });
        const loginPage = await request(port, 'GET', '/sign-in');
        let adminCookie = extractCookie(loginPage);
        let adminCsrf = extractCsrf(loginPage.body);

        const loginRes = await request(port, 'POST', '/auth/sign-in', {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Cookie: adminCookie,
            'x-csrf-token': adminCsrf,
        }, JSON.stringify({ email: 'admin@mygrovia.com', password: 'megamisAma@#', rememberMe: true }));
        assert.strictEqual(loginRes.status, 200);
        adminCookie = extractCookie(loginPage, adminCookie);
        adminCookie = extractCookie(loginRes, adminCookie);

        const adminDash = await request(port, 'GET', '/admin', { Cookie: adminCookie });
        assert.strictEqual(adminDash.status, 200);
        assert.ok(adminDash.body.includes('Control Plane') && adminDash.body.includes('Engagement &amp; Ad Revenue Trend') && adminDash.body.includes('adminPaystackForm'));
        adminCsrf = extractCsrf(adminDash.body);

        const adminTelemRes = await request(port, 'GET', '/admin/telemetry?period=month', { Accept: 'application/json', Cookie: adminCookie });
        assert.strictEqual(adminTelemRes.status, 200);
        assert.ok(JSON.parse(adminTelemRes.body).telemetry.charts.labels.length >= 4, 'Admin telemetry charts must return labels');

        // Admin configures Paystack keys & Ad pricing
        const payCfgRes = await request(port, 'POST', '/admin/payments/config', {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Cookie: adminCookie,
            'x-csrf-token': adminCsrf,
        }, JSON.stringify({
            paystackEnabled: true,
            paystackPublicKey: 'pk_test_e2e_public_key',
            paystackSecretKey: 'sk_test_e2e_secret_key',
            currency: 'NGN',
            adDailyRate: 100,
            adCostPerImpression: 0.05,
            adCostPerView: 0.10,
            adCostPerClick: 1,
            adCostPerEngagement: 0.5,
            adAutoApprovePaid: false,
        }));
        assert.strictEqual(payCfgRes.status, 200);
        assert.strictEqual(JSON.parse(payCfgRes.body).hasSecretKey, true);

        // Admin creates a blog post via CMS
        const cmsRes = await request(port, 'POST', '/admin/cms/blog', {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Cookie: adminCookie,
            'x-csrf-token': adminCsrf,
        }, JSON.stringify({ title: 'Local Verification Announcement', category: 'Engineering', excerpt: 'Verified locally.' }));
        assert.strictEqual(cmsRes.status, 200);

        // Check /messaging, /settings, /celebration, /notifications, /groups, /events, /albums, /ads all return 200 for logged-in user
        for (const p of ['/messaging', '/settings', '/celebration', '/notifications', '/groups', '/events', '/albums', '/ads', '/create-page', '/my-profile', '/my-profile-about', '/my-profile-connections', '/u/olaitanemmanuel/connections', '/my-profile-media', '/my-profile-videos', '/my-profile-events', '/my-profile-activity']) {
            const r = await request(port, 'GET', p, { Cookie: adminCookie });
            assert.strictEqual(r.status, 200, `Expected 200 on ${p}, got ${r.status}`);
            assert.strictEqual((r.body.match(/<\/body>/g) || []).length, 1, `${p} must have exactly one </body>`);
            assert.strictEqual((r.body.match(/<\/main>/g) || []).length, 1, `${p} must have exactly one </main>`);
        }

        // Verify /ads hides admin gateway warning, renders empty image placeholder, map picker & boost post option
        const adsPageRes = await request(port, 'GET', '/ads', { Cookie: adminCookie });
        assert.ok(!adsPageRes.body.includes('Online card checkout is awaiting gateway key setup'), '/ads must NOT show gateway setup notice to users');
        assert.ok(adsPageRes.body.includes('adEmptyPlaceholderBox') && adsPageRes.body.includes('createAdMapPicker') && adsPageRes.body.includes('boostSourcePostSelect'), '/ads must include empty placeholder, map picker, and boost post selector');

        // Verify /settings no longer renders "Set Preferred Area"
        const settingsRes = await request(port, 'GET', '/settings', { Cookie: adminCookie });
        assert.ok(!settingsRes.body.includes('Set Preferred Area') && !settingsRes.body.includes('js-save-preferred-geo-btn'), 'Set Preferred Area button must be removed from /settings');

        // Verify profile pages do not duplicate sections from right sidebar
        const profAbout = await request(port, 'GET', '/my-profile-about', { Cookie: adminCookie });
        assert.ok(!profAbout.body.includes('<!-- Card About START -->'), '/my-profile-about should not duplicate About card in sidebar');
        assert.ok(!profAbout.body.includes('<!-- Card Experience START -->'), '/my-profile-about should not duplicate Experience card in sidebar');
        const profConns = await request(port, 'GET', '/my-profile-connections', { Cookie: adminCookie });
        assert.ok(!profConns.body.includes('<!-- Card Friends START -->'), '/my-profile-connections should not duplicate Friends card in sidebar');
        assert.strictEqual((profConns.body.match(/id="tab-btn-connections"/g) || []).length, 1, '/my-profile-connections must render Connections card once');
        const profMedia = await request(port, 'GET', '/my-profile-media', { Cookie: adminCookie });
        assert.ok(!profMedia.body.includes('<!-- Card Photos START -->'), '/my-profile-media should not duplicate Photos card in sidebar');

        console.log('[PASS] Super Admin login, /admin control plane, CMS creation, and all profile/app pages verified without duplicate sections.');

        // 5. Verify 404 signed-in vs guest navbar, guest placeholder avatar, and trimmed navbar dropdowns
        const guest404 = await request(port, 'GET', '/does-not-exist-check');
        assert.strictEqual(guest404.status, 404);
        assert.ok(!guest404.body.includes('Lori Ferguson'), 'Guest 404 must not hardcode Lori Ferguson');
        assert.ok(guest404.body.includes('/sign-in') && guest404.body.includes('/sign-up'), 'Guest 404 must show Sign In / Sign Up');

        const admin404 = await request(port, 'GET', '/does-not-exist-check', { Cookie: adminCookie });
        assert.strictEqual(admin404.status, 404);
        assert.ok(!admin404.body.includes('Lori Ferguson'), 'Signed-in 404 must not hardcode Lori Ferguson');
        assert.ok(admin404.body.includes('navNotifCountBadge'), 'Signed-in 404 must show user notification badge');

        const guestHome = await request(port, 'GET', '/');
        assert.strictEqual(guestHome.status, 200);
        assert.ok(guestHome.body.includes('/images/avatar/placeholder.jpg'), 'Guest home should use placeholder avatar');
        assert.ok(!guestHome.body.includes('Who to follow &amp; News'), 'Mobile Who to follow & News toggle must be removed above stories');
        assert.ok(guestHome.body.includes('href="/celebration"') && guestHome.body.includes('href="/messaging"'), 'Left sidebar must include Celebration and Messaging links');
        assert.ok(guestHome.body.includes('href="/albums"') && guestHome.body.includes('image-outline-filled.svg'), 'Left sidebar must include Photos link');
        assert.ok(guestHome.body.includes('href="/post-videos"') && guestHome.body.includes('camera-outline-filled.svg'), 'Left sidebar must include Videos link');
        assert.ok(guestHome.body.includes('bookmark-open-outline-filled.svg'), 'Left sidebar Pages icon must use colorful bookmark-open-outline-filled.svg');
        assert.ok(guestHome.body.includes('interactive-widget=resizes-content'), 'Viewport meta must include interactive-widget=resizes-content for mobile keypad');
        assert.ok(guestHome.body.includes('d-block text-truncate w-100 js-play-story'), 'Suggested stories name must truncate to one line');
        assert.ok(!guestHome.body.includes('left-sidebar-fit'), 'Left sidebar must use original vertical layout');
        assert.ok(guestHome.body.includes('id="eventCreateMapPicker"') && guestHome.body.includes('kivi-map-shell'), 'Create event modal must embed DoctorHub LocationPickerMap');
        assert.ok(!guestHome.body.includes('>Founder<'), 'Founder tag badge must not appear in front of names');
        assert.ok(!guestHome.body.includes('js-post-card') || guestHome.body.includes('class="text-truncate d-block"'), 'Post author names must truncate on one line');

        const olaitanProfile = await request(port, 'GET', '/u/olaitanemmanuel');
        if (olaitanProfile.status === 200) {
            assert.ok(!olaitanProfile.body.includes('>Founder<'), 'Founder badge must be removed on profile header too');
        }

        for (const navRoute of ['/', '/index-post', '/index-event', '/does-not-exist-check']) {
            const nr = await request(port, 'GET', navRoute, { Cookie: adminCookie });
            assert.ok(!nr.body.includes('id="homeMenu"'), `${navRoute}: Demo dropdown (#homeMenu) must be removed`);
            assert.ok(!nr.body.includes('id="pagesMenu"'), `${navRoute}: Pages dropdown (#pagesMenu) must be removed`);
            assert.ok(!nr.body.includes('id="postMenu"'), `${navRoute}: Account dropdown (#postMenu) must be removed`);
            assert.ok(!nr.body.includes('>My network<'), `${navRoute}: My network link must be removed from navbar`);
        }

        // Verify post-videos UI tabs & layout + event-details dual map
        const pvRes = await request(port, 'GET', '/post-videos', { Cookie: adminCookie });
        assert.strictEqual(pvRes.status, 200);
        assert.ok(pvRes.body.includes('href="#tab-1"') && pvRes.body.includes('href="#tab-2"') && pvRes.body.includes('href="#tab-3"') && pvRes.body.includes('href="#tab-4"'), '/post-videos must render Home, Live, Show, and Saved video tabs');
        assert.ok(pvRes.body.includes('id="modalCreateVideo"'), '/post-videos must include Add video modal');

        const evDetRes = await request(port, 'GET', '/event-details', { Cookie: adminCookie });
        assert.strictEqual(evDetRes.status, 200);
        assert.ok(evDetRes.body.includes('js-dual-event-map') && evDetRes.body.includes('js-dual-spot-me'), '/event-details must render DoctorHub dual map & Spot Location control');

        // Verify location geocode & sync + location-aware Facebook feed ranking
        const geoSearch = await request(port, 'GET', '/api/location/geocode?mode=search&q=Victoria+Island');
        assert.strictEqual(geoSearch.status, 200);
        const geoSearchJson = JSON.parse(geoSearch.body);
        assert.ok(geoSearchJson.ok && Array.isArray(geoSearchJson.results) && geoSearchJson.results.length >= 1, 'Location forward geocode should return results');

        const geoSync = await request(port, 'POST', '/api/location/sync', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: adminCookie, 'x-csrf-token': adminCsrf,
        }, JSON.stringify({ lat: 6.4281, lng: 3.4219, label: 'Victoria Island, Lagos, Nigeria', city: 'Lagos', state: 'Lagos', country: 'Nigeria', source: 'gps' }));
        assert.strictEqual(geoSync.status, 200);
        const geoCookieStr = extractCookie(geoSync, adminCookie);

        // Create two posts with different locations and confirm Lagos post scores ahead of Ibadan post for Victoria Island viewer
        const pIbadan = await request(port, 'POST', '/api/posts', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: adminCookie, 'x-csrf-token': adminCsrf,
        }, JSON.stringify({ type: 'text', content: 'Location E2E Post Ibadan', locationCheckIn: 'Bodija, Ibadan, Oyo', geo: { lat: 7.4312, lng: 3.9114, city: 'Ibadan', state: 'Oyo', country: 'Nigeria', source: 'manual' } }));
        assert.strictEqual(pIbadan.status, 201);
        const pLagos = await request(port, 'POST', '/api/posts', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: adminCookie, 'x-csrf-token': adminCsrf,
        }, JSON.stringify({ type: 'text', content: 'Location E2E Post VI Lagos', locationCheckIn: 'Victoria Island, Lagos, Nigeria', geo: { lat: 6.4281, lng: 3.4219, city: 'Lagos', state: 'Lagos', country: 'Nigeria', source: 'manual' } }));
        assert.strictEqual(pLagos.status, 201);
        const lagosFeed = await request(port, 'GET', '/api/posts?limit=15', { Accept: 'application/json', Cookie: `${adminCookie}; ${geoCookieStr}` });
        const feedPosts = JSON.parse(lagosFeed.body).posts || [];
        const idxLagos = feedPosts.findIndex((p) => p.content && p.content.includes('Location E2E Post VI Lagos'));
        const idxIbadan = feedPosts.findIndex((p) => p.content && p.content.includes('Location E2E Post Ibadan'));
        assert.ok(idxLagos >= 0 && idxIbadan >= 0 && idxLagos < idxIbadan, `Expected VI Lagos post (${idxLagos}) to rank ahead of Ibadan post (${idxIbadan}) for VI viewer`);
        console.log('[PASS] Navbar cleanup, sidebar links, post-videos tabs, dual event maps, geocode, and location-aware ranking verified.');

        // 6. Verify Profile blue story ring (only unviewed -> removed once viewed)
        const testUser = await require('../models/User').findOne({ email: 'testuser@mygrovia.com' }).lean();
        const adminUser = await require('../models/User').findOne({ email: 'admin@mygrovia.com' }).lean();
        const judyUser = await require('../models/User').findOne({ username: 'chidinmaokafor' }).lean();
        assert.ok(testUser && adminUser && judyUser, 'Test users should exist with Black African member profiles');
        assert.strictEqual(adminUser.avatarUrl, '/images/avatar/placeholder.jpg', 'Admin profile picture must default to placeholder.jpg');
        assert.strictEqual(judyUser.avatarUrl, '/images/avatar/member-3.jpg', 'Seeded African members must use member portraits');
        const demoAccounts = await require('../models/User').find({ username: { $in: ['olaitanemmanuel', 'adaezenwosu', 'tundebakare', 'chidinmaokafor', 'kofimensah'] } }).lean();
        assert.ok(demoAccounts.length === 5 && demoAccounts.every((u) => u.email.endsWith('@mygrovia.com')), 'All admin and demo users must use @mygrovia.com emails');

        // Re-login as testuser to post a story & create sponsored ad
        const suSign = await request(port, 'GET', '/sign-in');
        let tuCookie = extractCookie(suSign);
        let tuCsrf = extractCsrf(suSign.body);
        const tuLogin = await request(port, 'POST', '/auth/sign-in', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: tuCookie, 'x-csrf-token': tuCsrf,
        }, JSON.stringify({ email: 'testuser@mygrovia.com', password: 'User@1234' }));
        assert.strictEqual(tuLogin.status, 200);
        tuCookie = extractCookie(tuLogin, tuCookie);
        const tuProf = await request(port, 'GET', '/my-profile', { Cookie: tuCookie });
        tuCsrf = extractCsrf(tuProf.body);
        assert.ok(!tuProf.body.includes('class="avatar avatar-xxl mt-n5 mb-3 position-relative avatar-story"'), 'User without active story must NOT show blue story ring');

        // 5b. Sponsored Ad creation (as testuser), Paystack settlement simulation, Admin Approval, Boost Post, Multi-Placement, Reactions/Comments/Private DM, and Fund Deduction
        const adCreate = await request(port, 'POST', '/api/ads', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: tuCookie, 'x-csrf-token': tuCsrf,
        }, JSON.stringify({
            sponsorName: 'Lagos Cloud Bootcamp',
            content: 'Master full-stack Node.js architecture in 8 weeks.',
            footerNote: 'Cohorts open now',
            ctaLabel: 'Apply now',
            ctaUrl: 'https://example.com/bootcamp',
            targetScope: 'targeted',
            targetLocation: 'Victoria Island, Lagos, Nigeria',
            geoLat: 6.4281,
            geoLng: 3.4219,
            geoCity: 'Lagos',
            geoState: 'Lagos',
            geoCountry: 'Nigeria',
            placements: ['feed', 'right_rail', 'video_feed', 'discovery'],
            durationDays: 5,
        }));
        assert.strictEqual(adCreate.status, 201);
        const createdAd = JSON.parse(adCreate.body).campaign;
        assert.strictEqual(createdAd.budgetAmount, 500);
        assert.strictEqual(createdAd.status, 'pending_payment');
        assert.strictEqual(createdAd.imageUrl, '', 'Default ad imageUrl must be empty so placeholder shows');
        assert.strictEqual(createdAd.targetScope, 'targeted');
        assert.deepStrictEqual(createdAd.placements, ['feed', 'right_rail', 'video_feed', 'discovery']);

        const { finalizeCampaignPayment } = require('../services/adService');
        const paidResult = await finalizeCampaignPayment(createdAd._id, { reference: 'SOCAD-E2E-PAID', autoApprove: false });
        assert.strictEqual(paidResult.campaign.status, 'pending_review');

        const adApproveRes = await request(port, 'POST', `/admin/ads/${createdAd._id}/review`, {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: adminCookie, 'x-csrf-token': adminCsrf,
        }, JSON.stringify({ action: 'approve' }));
        assert.strictEqual(adApproveRes.status, 200);
        const approvedAd = JSON.parse(adApproveRes.body).campaign;
        assert.strictEqual(approvedAd.status, 'approved');
        assert.ok(approvedAd.linkedPostId, 'Approved ad must link to a sponsored Post in feed');
        const sponsoredPostRes = await request(port, 'GET', `/posts/${approvedAd.linkedPostId}`, { Cookie: adminCookie });
        assert.strictEqual(sponsoredPostRes.status, 200);
        assert.ok(sponsoredPostRes.body.includes('js-sponsored-card') && sponsoredPostRes.body.includes('Lagos Cloud Bootcamp'), 'Approved ad must render exact Sponsored card UI');
        assert.ok(sponsoredPostRes.body.includes('No image attached'), 'Ad without uploaded image must render empty placeholder');

        // Verify multi-placement ads render across right_rail (/), video_feed (/post-videos), and discovery (/events, /groups), plus Bootstrap template image on feed
        const homeAdsRes = await request(port, 'GET', '/', { Cookie: `${adminCookie}; ${geoCookieStr}` });
        assert.ok(homeAdsRes.body.includes('Lagos Cloud Bootcamp'), 'Home right_rail should surface approved targeted ad');
        const bootstrapPostDoc = await require('../models/Post').findOne({ type: 'sponsored', 'sponsoredMeta.sponsorName': 'Bootstrap: Front-end framework' }).lean();
        assert.ok(bootstrapPostDoc, 'Seeded Bootstrap sponsored post must exist');
        const bootstrapCardRes = await request(port, 'GET', `/posts/${bootstrapPostDoc._id}`, { Cookie: adminCookie });
        assert.ok(
            bootstrapCardRes.body.includes('/images/post/3by2/02.jpg') && bootstrapCardRes.body.includes('/images/logo/12.svg'),
            'Seeded Bootstrap sponsored ad must render template image /images/post/3by2/02.jpg and logo /images/logo/12.svg'
        );
        const videoAdsRes = await request(port, 'GET', '/post-videos', { Cookie: `${adminCookie}; ${geoCookieStr}` });
        assert.ok(videoAdsRes.body.includes('Lagos Cloud Bootcamp'), '/post-videos should surface video_feed sponsored ad');
        const eventsAdsRes = await request(port, 'GET', '/events', { Cookie: `${adminCookie}; ${geoCookieStr}` });
        assert.ok(eventsAdsRes.body.includes('Lagos Cloud Bootcamp'), '/events should surface discovery sponsored ad');
        const groupsAdsRes = await request(port, 'GET', '/groups', { Cookie: `${adminCookie}; ${geoCookieStr}` });
        assert.ok(groupsAdsRes.body.includes('Lagos Cloud Bootcamp'), '/groups should surface discovery sponsored ad');

        // Admin reacts and comments on Sponsored Ad, triggering usage deduction; creator replies privately via DM
        const adReactRes = await request(port, 'POST', `/api/posts/${approvedAd.linkedPostId}/react`, {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: adminCookie, 'x-csrf-token': adminCsrf,
        }, JSON.stringify({ type: 'love' }));
        assert.strictEqual(adReactRes.status, 200);
        const adCommentRes = await request(port, 'POST', `/api/posts/${approvedAd.linkedPostId}/comments`, {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: adminCookie, 'x-csrf-token': adminCsrf,
        }, JSON.stringify({ content: 'Interested in joining this cohort!' }));
        assert.strictEqual(adCommentRes.status, 201);
        const adCommentJson = JSON.parse(adCommentRes.body).comment;
        const privReplyRes = await request(port, 'POST', '/api/ads/reply-privately', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: tuCookie, 'x-csrf-token': tuCsrf,
        }, JSON.stringify({
            postId: approvedAd.linkedPostId,
            recipientId: adminUser._id,
            commentId: adCommentJson._id,
            message: 'Hi! Here is your direct enrollment link.',
        }));
        assert.strictEqual(privReplyRes.status, 201);
        assert.ok(JSON.parse(privReplyRes.body).conversationId, 'Private reply from ad comment must create/use DM conversation');

        // Boost existing post + verify usage-based budget deduction & automatic exhaustion completion
        const boostRes = await request(port, 'POST', '/api/ads', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: tuCookie, 'x-csrf-token': tuCsrf,
        }, JSON.stringify({
            sourcePostId: createdPost._id,
            sponsorName: 'Test Boosted Post',
            targetScope: 'all',
            durationDays: 1,
        }));
        assert.strictEqual(boostRes.status, 201);
        const boostedAd = JSON.parse(boostRes.body).campaign;
        assert.strictEqual(String(boostedAd.sourcePostId), String(createdPost._id), 'Boosted ad must retain sourcePostId');
        await finalizeCampaignPayment(boostedAd._id, { reference: 'SOCAD-E2E-BOOST', autoApprove: true });

        const AdCampaign = require('../models/AdCampaign');
        const PostModel = require('../models/Post');
        const boostedFresh = await AdCampaign.findById(boostedAd._id).lean();
        await AdCampaign.updateOne({ _id: boostedAd._id }, { $set: { budgetAmount: 1.4 } });

        const clickTrack = await request(port, 'POST', '/api/ads/track', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: adminCookie, 'x-csrf-token': adminCsrf,
        }, JSON.stringify({ campaignId: boostedAd._id, metric: 'clicks' }));
        assert.strictEqual(clickTrack.status, 200);
        const clickJson = JSON.parse(clickTrack.body);
        assert.strictEqual(clickJson.billed, true);
        assert.strictEqual(clickJson.spentAmount, 1);
        assert.strictEqual(clickJson.exhausted, false);

        const exhaustTrack = await request(port, 'POST', '/api/ads/track', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: adminCookie, 'x-csrf-token': adminCsrf,
        }, JSON.stringify({ campaignId: boostedAd._id, metric: 'engagements' }));
        assert.strictEqual(exhaustTrack.status, 200);
        const exhaustJson = JSON.parse(exhaustTrack.body);
        assert.strictEqual(exhaustJson.exhausted, true, 'Campaign must auto-exhaust when remaining funds drop to 0');
        const completedAd = await AdCampaign.findById(boostedAd._id).lean();
        assert.strictEqual(completedAd.status, 'completed');
        const deactivatedPost = await PostModel.findById(boostedFresh.linkedPostId).lean();
        assert.strictEqual(deactivatedPost.isHiddenByMod, true, 'Exhausted ad linked post must deactivate automatically');

        console.log('[PASS] Sponsored Ad campaign lifecycle, boost post, map targeting, multi-placement, reaction/DM reply, and usage deduction verified.');

        // Verify an expired 25h-old story is filtered out immediately and purged by purgeExpiredStories
        const Story = require('../models/Story');
        const { purgeExpiredStories } = require('../jobs/cleanupJobs');
        const past25h = new Date(Date.now() - 25 * 60 * 60 * 1000);
        await Story.create({
            authorId: testUser._id,
            items: [{ type: 'photo', url: '/images/post/1by1/01.jpg', createdAt: past25h, expiresAt: new Date(Date.now() - 60000) }],
            expiresAt: new Date(Date.now() + 3600000),
        });
        const expiredProf = await request(port, 'GET', `/u/${testUser.username}`, { Cookie: adminCookie });
        assert.ok(!expiredProf.body.includes('avatar-story"'), 'Expired (>24h) story item must NOT render blue ring');
        await purgeExpiredStories();
        assert.strictEqual(await Story.countDocuments({ authorId: testUser._id }), 0, 'purgeExpiredStories must delete expired story automatically');

        const storyCreate = await request(port, 'POST', '/api/stories', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: tuCookie, 'x-csrf-token': tuCsrf,
        }, JSON.stringify({ type: 'photo', url: '/images/post/1by1/02.jpg', linkText: 'Check out status 1' }));
        assert.strictEqual(storyCreate.status, 201);
        const storyCreate2 = await request(port, 'POST', '/api/stories', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: tuCookie, 'x-csrf-token': tuCsrf,
        }, JSON.stringify({ type: 'photo', url: '/images/post/1by1/03.jpg', linkText: 'Check out status 2' }));
        assert.strictEqual(storyCreate2.status, 201);
        const createdStory = JSON.parse(storyCreate2.body).story;
        assert.strictEqual(createdStory.items.length, 2, 'Story should contain 2 items');
        const firstStoryItem = createdStory.items[0];
        const secondStoryItem = createdStory.items[1];

        // Verify Home feed renders #stories container
        const adminHome = await request(port, 'GET', '/', { Cookie: adminCookie });
        assert.strictEqual(adminHome.status, 200);
        assert.ok(adminHome.body.includes('id="stories"'), 'Home feed must include #stories Zuck container');

        // Admin visits Test Member profile BEFORE viewing: blue ring `.avatar-story` should be present & API unseenCount === 2
        const beforeView = await request(port, 'GET', `/u/${testUser.username}`, { Cookie: adminCookie });
        assert.strictEqual(beforeView.status, 200);
        assert.ok(beforeView.body.includes('id="profileAvatarRing" class="avatar avatar-xxl mt-n5 mb-3 position-relative avatar-story"'), 'Blue story ring must appear on unviewed profile status');
        assert.ok(beforeView.body.includes('profileSingleStoryHost') && beforeView.body.includes('zuck.min.js'), 'Profile story viewer must use single-user Zuck story viewer');

        const apiStoriesBefore = JSON.parse((await request(port, 'GET', '/api/stories', { Accept: 'application/json', Cookie: adminCookie })).body).stories;
        const tuStoryBefore = apiStoriesBefore.find((s) => s.id === String(createdStory._id));
        assert.ok(tuStoryBefore && tuStoryBefore.unseenCount === 2, 'Admin should see unseenCount=2 before viewing');

        // Admin marks ONLY story item 1 as seen -> blue ring MUST remain until item 2 is also seen
        const seenRes1 = await request(port, 'POST', `/api/stories/${createdStory._id}/items/${firstStoryItem._id}/seen`, {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: adminCookie, 'x-csrf-token': adminCsrf,
        });
        assert.strictEqual(seenRes1.status, 200);

        const afterPartialView = await request(port, 'GET', `/u/${testUser.username}`, { Cookie: adminCookie });
        assert.strictEqual(afterPartialView.status, 200);
        assert.ok(afterPartialView.body.includes('id="profileAvatarRing" class="avatar avatar-xxl mt-n5 mb-3 position-relative avatar-story"'), 'Blue ring must remain while second story item is still unviewed');

        // Admin marks story item 2 as seen -> grey ring (.avatar-story-seen) and unseenCount === 0
        const seenRes2 = await request(port, 'POST', `/api/stories/${createdStory._id}/items/${secondStoryItem._id}/seen`, {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: adminCookie, 'x-csrf-token': adminCsrf,
        });
        assert.strictEqual(seenRes2.status, 200);

        const afterView = await request(port, 'GET', `/u/${testUser.username}`, { Cookie: adminCookie });
        assert.strictEqual(afterView.status, 200);
        assert.ok(afterView.body.includes('id="profileAvatarRing" class="avatar avatar-xxl mt-n5 mb-3 position-relative avatar-story-seen"'), 'Grey story ring (.avatar-story-seen) must appear after viewing complete multi-item status');

        const apiStoriesAfter = JSON.parse((await request(port, 'GET', '/api/stories', { Accept: 'application/json', Cookie: adminCookie })).body).stories;
        const tuStoryAfter = apiStoriesAfter.find((s) => s.id === String(createdStory._id));
        assert.ok(tuStoryAfter && tuStoryAfter.unseenCount === 0 && tuStoryAfter.items.every((i) => i.seen), 'All story items must report seen=true for Admin after viewing');

        // Unauthenticated / another viewer who has not seen the status still sees the blue ring and unseenCount=2
        const otherBeforeView = await request(port, 'GET', `/u/${testUser.username}`);
        assert.strictEqual(otherBeforeView.status, 200);
        assert.ok(otherBeforeView.body.includes('id="profileAvatarRing" class="avatar avatar-xxl mt-n5 mb-3 position-relative avatar-story"'), 'Other users who have not viewed status must still see blue ring');
        const apiStoriesOther = JSON.parse((await request(port, 'GET', '/api/stories', { Accept: 'application/json' })).body).stories;
        const tuStoryOther = apiStoriesOther.find((s) => s.id === String(createdStory._id));
        assert.ok(tuStoryOther && tuStoryOther.unseenCount === 2, 'Other viewers must still see unseenCount=2');

        // Upgrade testuser to Pro and ensure verified tick renders on profile & sidebar even if isVerifiedBadge=false
        await require('../models/User').updateOne({ _id: testUser._id }, { $set: { planTier: 'pro', isVerifiedBadge: false } });
        const proProfile = await request(port, 'GET', `/u/${testUser.username}`, { Cookie: tuCookie });
        assert.strictEqual(proProfile.status, 200);
        assert.ok(proProfile.body.includes('bi-patch-check-fill'), 'Pro member must display verified badge tick on profile');

        console.log('[PASS] Profile status per-user blue->grey ring & Pro verified badge verified.');

        // 7. Verify Multi-Member Group Call UI + Chat timestamps, unread divider, typing, and all-members-read ticks
        const msgHtml = await request(port, 'GET', '/messaging', { Cookie: adminCookie });
        assert.strictEqual(msgHtml.status, 200);
        assert.ok(!msgHtml.body.includes('fa-circle'), 'Chat status must not render circle dot beside Online or Choose a chat to view messages');
        assert.ok(msgHtml.body.includes('formatChatSessionStamp') && msgHtml.body.includes('haveAllOthersRead') && msgHtml.body.includes('chatNewMessagesDivider'), 'Messaging UI must include formatted session timestamps, unread divider, and all-member read tick logic');
        assert.ok(msgHtml.body.includes('id="mainChatTyping"'), 'Messaging UI must include typing indicator element');
        assert.ok(msgHtml.body.includes('chat-widget-container') && msgHtml.body.includes('id="chatToastCompose"'), 'Messaging UI must wrap New message modal in responsive chat-widget-container');
        assert.ok(msgHtml.body.includes('id="activeConvCallBanner"'), 'Ongoing call banner must exist in messaging');

        const grpIds = [String(testUser._id)];
        if (judyUser) grpIds.push(String(judyUser._id));
        const grpConvRes = await request(port, 'POST', '/api/conversations/group', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: adminCookie, 'x-csrf-token': adminCsrf,
        }, JSON.stringify({ title: 'Team Call Room', participantIds: grpIds }));
        assert.ok([200, 201].includes(grpConvRes.status));
        const grpConv = JSON.parse(grpConvRes.body).conversation;

        // Send 2 messages as Admin, test Typing + Unread Divider + partial vs full group read receipts
        await request(port, 'POST', `/api/conversations/${grpConv._id}/messages`, {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: adminCookie, 'x-csrf-token': adminCsrf,
        }, JSON.stringify({ body: 'Hello group 1' }));
        const msg2Res = await request(port, 'POST', `/api/conversations/${grpConv._id}/messages`, {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: adminCookie, 'x-csrf-token': adminCsrf,
        }, JSON.stringify({ body: 'Hello group 2' }));
        const msg2 = JSON.parse(msg2Res.body).message;

        await request(port, 'POST', '/api/messaging/typing', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: tuCookie, 'x-csrf-token': tuCsrf,
        }, JSON.stringify({ conversationId: grpConv._id, isTyping: true }));

        const adminLiveBeforeRead = await request(port, 'GET', `/api/conversations/${grpConv._id}/live`, { Accept: 'application/json', Cookie: adminCookie });
        const adminLiveJson = JSON.parse(adminLiveBeforeRead.body);
        assert.ok(adminLiveJson.activeTypers.some((t) => String(t.userId) === String(testUser._id)), 'Admin must see Test User typing via /live');
        assert.strictEqual(adminLiveJson.readReceipts[String(msg2._id)].length, 1, 'Before others read, only sender is in readBy (single tick)');

        // Test user opens conversation -> sees unreadDividerCount=2 before marking read
        const tuOpenRes = await request(port, 'GET', `/api/conversations/${grpConv._id}/messages`, { Accept: 'application/json', Cookie: tuCookie });
        const tuOpenJson = JSON.parse(tuOpenRes.body);
        assert.strictEqual(tuOpenJson.unreadDividerCount, 2, 'Recipient opening 2 unread messages must receive unreadDividerCount=2');

        const adminLivePartialRead = await request(port, 'GET', `/api/conversations/${grpConv._id}/live`, { Accept: 'application/json', Cookie: adminCookie });
        const partialReads = JSON.parse(adminLivePartialRead.body).readReceipts[String(msg2._id)];
        assert.ok(partialReads.length === 2 && partialReads.length < grpIds.length + 1, 'Group message with 1 of 2 peers reading must remain single tick until all members read');

        const callId = 'e2e_call_group_1';
        const inviteRes = await request(port, 'POST', '/api/calls/signal', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: adminCookie, 'x-csrf-token': adminCsrf,
        }, JSON.stringify({
            conversationId: grpConv._id,
            eventType: 'webrtc:invite',
            payload: { callId, title: 'Team Call Room', kind: 'video' },
        }));
        assert.strictEqual(inviteRes.status, 200);
        const inviteData = JSON.parse(inviteRes.body);
        assert.ok(inviteData.callState.joinedIds.includes(String(adminUser._id)));
        assert.ok(inviteData.callState.ringingIds.includes(String(testUser._id)));

        // Participant 2 polls signal and receives webrtc:invite
        const tuPoll1 = await request(port, 'GET', '/api/calls/poll', { Accept: 'application/json', Cookie: tuCookie });
        assert.strictEqual(tuPoll1.status, 200);
        const tuSigs = JSON.parse(tuPoll1.body).signals || [];
        assert.ok(tuSigs.some((s) => s.eventType === 'webrtc:invite' && String(s.conversationId) === String(grpConv._id)), 'Member must receive group call invite');

        // Conversation messages endpoint reports activeCall
        const convMsgsRes = await request(port, 'GET', `/api/conversations/${grpConv._id}/messages?markRead=0`, { Accept: 'application/json', Cookie: tuCookie });
        assert.strictEqual(convMsgsRes.status, 200);
        assert.strictEqual(JSON.parse(convMsgsRes.body).activeCall.callId, callId);

        // Participant 2 joins call + toggles media state + leaves
        const joinRes = await request(port, 'POST', '/api/calls/signal', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: tuCookie, 'x-csrf-token': tuCsrf,
        }, JSON.stringify({ conversationId: grpConv._id, eventType: 'webrtc:join', payload: { callId, kind: 'video', camEnabled: false } }));
        assert.strictEqual(joinRes.status, 200);
        assert.strictEqual(JSON.parse(joinRes.body).callState.joinedIds.length, 2);

        const mediaStateRes = await request(port, 'POST', '/api/calls/signal', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: tuCookie, 'x-csrf-token': tuCsrf,
        }, JSON.stringify({ conversationId: grpConv._id, eventType: 'webrtc:media-state', payload: { callId, micEnabled: true, camEnabled: false } }));
        assert.strictEqual(mediaStateRes.status, 200);

        // Host rings remaining member
        if (judyUser) {
            const ringRes = await request(port, 'POST', '/api/calls/signal', {
                Accept: 'application/json', 'Content-Type': 'application/json', Cookie: adminCookie, 'x-csrf-token': adminCsrf,
            }, JSON.stringify({ conversationId: grpConv._id, targetUserIds: [String(judyUser._id)], eventType: 'webrtc:ring', payload: { callId, title: 'Team Call Room', kind: 'video' } }));
            assert.strictEqual(ringRes.status, 200);
        }

        // Host leaves/ends -> activeCall terminates immediately and sends webrtc:end to remaining members
        const hostEnd = await request(port, 'POST', '/api/calls/signal', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: adminCookie, 'x-csrf-token': adminCsrf,
        }, JSON.stringify({ conversationId: grpConv._id, eventType: 'webrtc:leave', payload: { callId } }));
        assert.strictEqual(JSON.parse(hostEnd.body).callState, null);
        const tuPollAfterHostEnd = await request(port, 'GET', '/api/calls/poll', { Accept: 'application/json', Cookie: tuCookie });
        const tuEndSigs = JSON.parse(tuPollAfterHostEnd.body).signals || [];
        assert.ok(tuEndSigs.some((s) => s.eventType === 'webrtc:end' && s.payload?.callState === null), 'Peer must receive webrtc:end immediately when initiator ends call');
        console.log('[PASS] Multi-member group audio/video call invite, ring, join, media-state, and instant host end verified.');

        // 8. Chat Attachment Policy (image-only & size limit), Ad Pacing (never clustered), PYMK, Admin CRUD + User Ban, and EN/FR Language + Google Translation
        // 8a. Chat upload restriction & size limit + messaging preview UI
        assert.ok(msgHtml.body.includes('glightbox.min.js') && msgHtml.body.includes('accept="image/*"'), 'Messaging must load GLightbox and default to image-only accept filter');
        const pdfRejectRes = await request(port, 'POST', '/api/media/presign', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: tuCookie, 'x-csrf-token': tuCsrf,
        }, JSON.stringify({ filename: 'doc.pdf', mimeType: 'application/pdf', sizeBytes: 120000, purpose: 'chat' }));
        assert.strictEqual(pdfRejectRes.status, 400, 'PDF chat upload must be blocked until admin enables other file types');
        const bigImgRejectRes = await request(port, 'POST', '/api/media/presign', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: tuCookie, 'x-csrf-token': tuCsrf,
        }, JSON.stringify({ filename: 'huge.png', mimeType: 'image/png', sizeBytes: 8 * 1024 * 1024, purpose: 'chat' }));
        assert.strictEqual(bigImgRejectRes.status, 400, 'Chat image exceeding 5 MB limit must be rejected');

        // Admin enables other chat file types + sets maxChatFileMb=10
        const enableChatFilesRes = await request(port, 'POST', '/admin/config', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: adminCookie, 'x-csrf-token': adminCsrf,
        }, JSON.stringify({ chatAllowOtherFiles: true, maxChatFileMb: 10 }));
        assert.strictEqual(enableChatFilesRes.status, 200);
        const pdfAllowedRes = await request(port, 'POST', '/api/media/presign', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: tuCookie, 'x-csrf-token': tuCsrf,
        }, JSON.stringify({ filename: 'doc.pdf', mimeType: 'application/pdf', sizeBytes: 120000, purpose: 'chat' }));
        assert.strictEqual(pdfAllowedRes.status, 200, 'Admin enabling chatAllowOtherFiles must allow PDF presign in chat');

        // 8b. Facebook-style Ad Pacing (never clustered consecutive ads even with multiple active campaigns)
        for (const label of ['Cluster Ad A', 'Cluster Ad B', 'Cluster Ad C']) {
            const c = await request(port, 'POST', '/api/ads', {
                Accept: 'application/json', 'Content-Type': 'application/json', Cookie: adminCookie, 'x-csrf-token': adminCsrf,
            }, JSON.stringify({
                sponsorName: label,
                content: `${label} full stack promotion`,
                ctaUrl: 'https://example.com/ad',
                durationDays: 3,
            }));
            const cDoc = JSON.parse(c.body).campaign;
            await finalizeCampaignPayment(cDoc._id, { reference: `SOCAD-PACE-${Date.now()}-${Math.random()}`, autoApprove: true });
        }
        const pacedFeedRes = await request(port, 'GET', '/api/posts?limit=12', { Accept: 'application/json', Cookie: adminCookie });
        assert.strictEqual(pacedFeedRes.status, 200);
        const pacedPosts = JSON.parse(pacedFeedRes.body).posts || [];
        for (let i = 1; i < pacedPosts.length; i++) {
            assert.ok(
                !(pacedPosts[i - 1].type === 'sponsored' && pacedPosts[i].type === 'sponsored'),
                'Sponsored ads must NEVER render back-to-back in feed'
            );
        }

        // 8c. Multi-signal People You May Know (Facebook-style)
        const pymkRes = await request(port, 'GET', '/api/recommendations/people?limit=5', { Accept: 'application/json', Cookie: tuCookie });
        assert.strictEqual(pymkRes.status, 200);
        const pymkList = JSON.parse(pymkRes.body).users || [];
        assert.ok(pymkList.length > 0, 'People You May Know must return scored suggestions');

        // 8d. Full Admin CRUD (User Profile Picture, Inspect, Create, Edit, Ban blocking Login, Delete, plus Post/Blog CRUD)
        const adminPageRes = await request(port, 'GET', '/admin', { Cookie: adminCookie });
        assert.strictEqual(adminPageRes.status, 200);
        assert.ok(
            adminPageRes.body.includes('adminUserProfileModal') && adminPageRes.body.includes('adminCreateUserModal') && adminPageRes.body.includes('js-gov-ban'),
            '/admin must render user profile modal, create user modal, ban action, and avatars'
        );
        const createUsrRes = await request(port, 'POST', '/admin/users', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: adminCookie, 'x-csrf-token': adminCsrf,
        }, JSON.stringify({ firstName: 'Jean', lastName: 'Dupont', email: 'jean.dupont@mygrovia.com', password: 'User@1234', role: 'user', location: 'Paris, France' }));
        assert.strictEqual(createUsrRes.status, 201);
        const createdUsr = JSON.parse(createUsrRes.body).user;

        const inspectUsrRes = await request(port, 'GET', `/admin/users/${createdUsr._id}`, { Accept: 'application/json', Cookie: adminCookie });
        assert.strictEqual(inspectUsrRes.status, 200);
        assert.ok(JSON.parse(inspectUsrRes.body).user.avatarUrl, 'Admin inspect must expose user avatarUrl and profile');

        const patchUsrRes = await request(port, 'PATCH', `/admin/users/${createdUsr._id}`, {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: adminCookie, 'x-csrf-token': adminCsrf,
        }, JSON.stringify({ headline: 'Edited by Admin', status: 'banned', statusReason: 'Spam policy violation' }));
        assert.strictEqual(patchUsrRes.status, 200);
        assert.strictEqual(JSON.parse(patchUsrRes.body).user.status, 'banned');

        // Banned user MUST be blocked from logging in with clear ban message
        const bannedLoginPage = await request(port, 'GET', '/sign-in');
        const bannedSignIn = await request(port, 'POST', '/auth/sign-in', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: extractCookie(bannedLoginPage), 'x-csrf-token': extractCsrf(bannedLoginPage.body),
        }, JSON.stringify({ email: 'jean.dupont@mygrovia.com', password: 'User@1234' }));
        assert.strictEqual(bannedSignIn.status, 401);
        assert.ok(bannedSignIn.body.toLowerCase().includes('banned'), 'Banned user login attempt must report banned message');

        const delUsrRes = await request(port, 'DELETE', `/admin/users/${createdUsr._id}`, {
            Accept: 'application/json', Cookie: adminCookie, 'x-csrf-token': adminCsrf,
        });
        assert.strictEqual(delUsrRes.status, 200);

        // 8e. Language switch (EN <-> FR) + Translation pipeline verification
        const langFrRes = await request(port, 'POST', '/api/preferences/language', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: tuCookie, 'x-csrf-token': tuCsrf,
        }, JSON.stringify({ language: 'fr' }));
        assert.strictEqual(langFrRes.status, 200);
        const frHomeRes = await request(port, 'GET', '/', { Cookie: `${tuCookie}; social_lang=fr` });
        assert.strictEqual(frHomeRes.status, 200);
        assert.ok(
            frHomeRes.body.includes('Messagerie')
            && frHomeRes.body.includes('Paramètres')
            && frHomeRes.body.includes('Mon profil')
            && frHomeRes.body.includes('Voir le profil')
            && frHomeRes.body.includes('À propos')
            && frHomeRes.body.includes('Aide'),
            'French language switch must localize navbar & sidebar profile/menu UI'
        );
        const frProfRes = await request(port, 'GET', '/my-profile', { Cookie: `${tuCookie}; social_lang=fr` });
        assert.strictEqual(frProfRes.status, 200);
        assert.ok(
            frProfRes.body.includes('Modifier le profil')
            && frProfRes.body.includes('Médias')
            && frProfRes.body.includes('Activité')
            && frProfRes.body.includes('Enregistrer les modifications'),
            'French language switch must localize profile header buttons, edit modal, & tabs'
        );
        const frAboutRes = await request(port, 'GET', '/my-profile-about', { Cookie: `${tuCookie}; social_lang=fr` });
        assert.strictEqual(frAboutRes.status, 200);
        assert.ok(
            frAboutRes.body.includes('Informations du profil')
            && frAboutRes.body.includes('Tout modifier')
            && frAboutRes.body.includes('Expérience et formation'),
            'French language switch must localize profile about page & edit modals'
        );
        const frConnRes = await request(port, 'GET', '/my-profile-connections', { Cookie: `${adminCookie}; social_lang=fr` });
        assert.strictEqual(frConnRes.status, 200);
        assert.ok(
            frConnRes.body.includes('Connexions') && frConnRes.body.includes('Connaissez-vous ?'),
            'French language switch must localize connections page'
        );
        const whoIdsInConnPage = Array.from(frConnRes.body.matchAll(/class="btn btn-sm btn-primary-soft flex-fill js-conn-request"\s*data-user-id="([^"]+)"/g)).map((m) => m[1]);
        assert.strictEqual(new Set(whoIdsInConnPage).size, whoIdsInConnPage.length, 'Connections page must NEVER render duplicate suggested profiles');

        // Verify Post/Message localization with persisted bidirectional translation fields
        const { resolveTextForViewer } = require('../services/translationService');
        const trFrToEn = await resolveTextForViewer({
            content: 'Bonjour mes amis, comment allez-vous aujourd hui ?',
            detectedLang: 'fr',
            translations: { en: 'Hello my friends, how are you today?', fr: 'Bonjour mes amis, comment allez-vous aujourd hui ?' },
        }, 'content', 'en');
        assert.strictEqual(trFrToEn.isTranslated, true);
        assert.strictEqual(trFrToEn.label, 'Translated from French');

        const trEnToFr = await resolveTextForViewer({
            body: 'Hello team, check out this update!',
            detectedLang: 'en',
            translations: { en: 'Hello team, check out this update!', fr: 'Bonjour l equipe, decouvrez cette mise a jour !' },
        }, 'body', 'fr');
        assert.strictEqual(trEnToFr.isTranslated, true);
        assert.strictEqual(trEnToFr.label, 'Traduit de l’anglais', 'FR viewer must see clean Traduit de l’anglais attribution without (Translated from English)');
        assert.ok(!trEnToFr.label.includes('(Translated from English)'), 'Attribution label must NOT include (Translated from English)');

        // 8f. Future-post auto-translation persistence on Post creation & hydration
        const futurePostRes = await request(port, 'POST', '/api/posts', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: tuCookie, 'x-csrf-token': tuCsrf,
        }, JSON.stringify({ content: 'Bonjour tout le monde, voici une nouvelle publication sur le reseau.' }));
        assert.strictEqual(futurePostRes.status, 201);
        const futurePostBody = JSON.parse(futurePostRes.body);
        assert.ok(
            futurePostBody.cardHtml && futurePostBody.cardHtml.includes('js-post-card') && futurePostBody.cardHtml.includes('Bonjour tout le monde'),
            'POST /api/posts must return rendered cardHtml so newly created post prepends instantly at top of feed'
        );
        const futurePostId = futurePostBody.post._id;
        await PostModel.updateOne({ _id: futurePostId }, {
            $set: {
                detectedLang: 'fr',
                'translations.en': 'Hello everyone, here is a new post on the network.',
                'translations.fr': 'Bonjour tout le monde, voici une nouvelle publication sur le reseau.',
            },
        });
        const enViewPost = await request(port, 'GET', `/posts/${futurePostId}`, { Cookie: `${adminCookie}; social_lang=en` });
        assert.strictEqual(enViewPost.status, 200);
        assert.ok(
            enViewPost.body.includes('Hello everyone, here is a new post on the network.') && enViewPost.body.includes('Translated from French'),
            'Future French post must auto-display English translation with attribution'
        );

        // 8g. Expanded Who-to-follow pool when app users are small
        const pymkLarge = await request(port, 'GET', '/api/recommendations/people?limit=15', { Accept: 'application/json', Cookie: tuCookie });
        assert.strictEqual(pymkLarge.status, 200);
        assert.ok((JSON.parse(pymkLarge.body).users || []).length >= 2, 'Expanded PYMK must include remaining community users when user count is small');

        // 8h. Messaging UI removes "X members" badge/status, composer mobile hides text labels, dynamic copyright year, language modal, mobile search margin
        const msgHtmlRes = await request(port, 'GET', '/messaging', { Cookie: tuCookie });
        assert.strictEqual(msgHtmlRes.status, 200);
        assert.ok(!msgHtmlRes.body.includes('activeChatMembersBtn') && !msgHtmlRes.body.includes('members ('), 'Messaging UI must NOT display "X members" user count');
        const expectedYear = String(new Date().getFullYear());
        const homeNavRes = await request(port, 'GET', '/', { Cookie: tuCookie });
        assert.strictEqual(homeNavRes.status, 200);
        assert.ok(homeNavRes.body.includes('langSwitchDropdown'), 'Navbar must restore standard language switcher dropdown (#langSwitchDropdown)');
        assert.ok(!homeNavRes.body.includes('modalLanguageSelect') && /<\/header>\s*<!-- Header END -->\s*<main>/i.test(homeNavRes.body), 'No blocking element should sit between </header> and <main> so header.fixed-top + main keeps top spacing for stories');
        assert.ok(homeNavRes.body.includes('mb-3 mb-lg-0'), 'Mobile search wrapper must include bottom spacing (mb-3 mb-lg-0)');
        assert.ok(homeNavRes.body.includes('<span class="d-none d-sm-inline">Photo</span>'), 'Composer toolbar buttons must hide text labels on small mobile screens');
        assert.ok(/©\s*20\d{2}\s*<a[^>]*>Grovia/i.test(homeNavRes.body) && homeNavRes.body.includes(`©${expectedYear}`) && !/©\s*20\d{2}[^<]*StackBros/i.test(homeNavRes.body), 'Copyright year must dynamically use current year Grovia');
        assert.ok(homeNavRes.body.includes('/images/logo.svg') && homeNavRes.body.includes('/images/logo-dark.svg'), 'Navbar must include Grovia light & dark logos');
        const feedIdx = homeNavRes.body.indexOf('id="feedPostsContainer"');
        const storiesIdx = homeNavRes.body.indexOf('id="inlineSuggestedStoriesBlock"');
        const sentinelIdx = homeNavRes.body.indexOf('id="feedInfiniteSentinel"');
        assert.ok(feedIdx > -1 && storiesIdx > feedIdx && (sentinelIdx === -1 || storiesIdx < sentinelIdx), 'Suggested stories must render inline inside #feedPostsContainer above infinite scroll sentinel');

        const authAdvanceRes = await request(port, 'GET', '/sign-in-advance');
        assert.ok(/©\s*20\d{2}\s*<a[^>]*>Grovia/i.test(authAdvanceRes.body) && authAdvanceRes.body.includes(`©${expectedYear}`) && !authAdvanceRes.body.includes('StackBros'), 'Auth screen copyright must dynamically use current year Grovia');
        assert.ok(authAdvanceRes.body.includes('/images/logo.svg') && authAdvanceRes.body.includes('alt="Grovia"'), 'Auth screen must display Grovia logo');

        const signUpAdvRes = await request(port, 'GET', '/sign-up-advance');
        assert.ok(signUpAdvRes.body.includes('/images/logo.svg') && signUpAdvRes.body.includes('Grovia'), 'Sign-up advance screen must display Grovia logo');

        // Verify Group page avatar-stack spacing & FR localization across Pages, Events, and Groups
        const frGroupsRes = await request(port, 'GET', '/groups', { Cookie: `${tuCookie}; social_lang=fr` });
        assert.strictEqual(frGroupsRes.status, 200);
        assert.ok(frGroupsRes.body.includes('Groupes') && frGroupsRes.body.includes('Créer un groupe'), '/groups must translate to French');

        const frGroupDetRes = await request(port, 'GET', '/groups/apple-education', { Cookie: `${tuCookie}; social_lang=fr` });
        assert.strictEqual(frGroupDetRes.status, 200);
        assert.ok(
            frGroupDetRes.body.includes('ont rejoint') && frGroupDetRes.body.includes('</ul>\n                            <span class="small text-secondary ms-1">'),
            '/groups/:slug must separate avatar-group ul from joined text span and localize to French'
        );

        const frPagesRes = await request(port, 'GET', '/pages', { Cookie: `${tuCookie}; social_lang=fr` });
        assert.strictEqual(frPagesRes.status, 200);
        assert.ok(frPagesRes.body.includes('Découvrir les Pages') && frPagesRes.body.includes('Créer une Page'), '/pages must translate to French');

        const frCreatePageRes = await request(port, 'GET', '/create-page', { Cookie: `${tuCookie}; social_lang=fr` });
        assert.strictEqual(frCreatePageRes.status, 200);
        assert.ok(frCreatePageRes.body.includes('Nom de la Page') && frCreatePageRes.body.includes('Créer la Page'), '/create-page must translate to French');

        const frEventsRes = await request(port, 'GET', '/events', { Cookie: `${tuCookie}; social_lang=fr` });
        assert.strictEqual(frEventsRes.status, 200);
        assert.ok(frEventsRes.body.includes('Découvrir les événements') && frEventsRes.body.includes('Créer un événement'), '/events must translate to French');

        const frEvents2Res = await request(port, 'GET', '/events-2', { Cookie: `${tuCookie}; social_lang=fr` });
        assert.strictEqual(frEvents2Res.status, 200);
        assert.ok(frEvents2Res.body.includes('Filtrer par dates'), '/events-2 must translate to French');

        // Verify brand color stylesheet, PWA manifest, and service worker delivery
        assert.ok(homeNavRes.body.includes('/css/color.css') && homeNavRes.body.includes('/manifest.webmanifest') && homeNavRes.body.includes('content="#ffffff"'), 'Views must link logo color.css and PWA manifest + white status bar theme color');
        const manifestRes = await request(port, 'GET', '/manifest.webmanifest');
        assert.strictEqual(manifestRes.status, 200);
        const manifestJson = JSON.parse(manifestRes.body);
        assert.strictEqual(manifestJson.name, 'Grovia');
        assert.strictEqual(manifestJson.theme_color, '#ffffff');
        const swRes = await request(port, 'GET', '/sw.js');
        assert.strictEqual(swRes.status, 200);
        assert.ok(swRes.body.includes('grovia-shell-v5') && swRes.body.includes('babagang-prefetch-v1'), 'Service worker must serve Grovia v5 cache-first shell & prefetch cache cleanly at /sw.js');
        const offlineRes = await request(port, 'GET', '/offline');
        assert.strictEqual(offlineRes.status, 200);
        assert.ok(offlineRes.body.includes('No internet connection') && !offlineRes.body.includes('under maintenance'), 'Offline fallback must show network connection prompt instead of maintenance message');
        assert.ok(homeNavRes.body.includes('type="speculationrules"') && !homeNavRes.body.includes('feed-single-photo-wrap'), 'Views must include speculationrules for instant navigation and unconstrained feed images');
        assert.ok(homeNavRes.body.includes('viewport-fit=cover') && homeNavRes.body.includes('pwa-status-bar-shield'), 'PWA views must fill top status bar cleanly on iOS and Android');

        // 8i. Local timezone sync & Geo-aware USD vs NGN ad pricing switcher
        const tzSyncRes = await request(port, 'POST', '/api/preferences/timezone', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: tuCookie, 'x-csrf-token': tuCsrf,
        }, JSON.stringify({ timeZone: 'America/New_York' }));
        assert.strictEqual(tzSyncRes.status, 200);
        assert.strictEqual(JSON.parse(tzSyncRes.body).timeZone, 'America/New_York');

        // User outside Nigeria (US geo) defaults to USD pricing on /ads, can still toggle NGN
        const outsideGeoCookie = encodeURIComponent(JSON.stringify({ lat: 40.7128, lng: -74.006, country: 'United States', city: 'New York', state: 'New York', ts: Date.now() }));
        const usAdsRes = await request(port, 'GET', '/ads', { Cookie: `${tuCookie}; social_user_geo=${outsideGeoCookie}` });
        assert.strictEqual(usAdsRes.status, 200);
        assert.ok(usAdsRes.body.includes('Funds Remaining (USD)') && usAdsRes.body.includes('Campaign Budget (USD)'), 'Users outside Nigeria must default to USD pricing on /ads');

        const ngSwitchRes = await request(port, 'POST', '/api/preferences/currency', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: tuCookie, 'x-csrf-token': tuCsrf,
        }, JSON.stringify({ currency: 'NGN' }));
        assert.strictEqual(ngSwitchRes.status, 200);
        const ngPreferredAdsRes = await request(port, 'GET', '/ads', { Cookie: `${tuCookie}; social_user_geo=${outsideGeoCookie}; social_currency=NGN` });
        assert.strictEqual(ngPreferredAdsRes.status, 200);
        assert.ok(ngPreferredAdsRes.body.includes('Funds Remaining (NGN)'), 'Users outside Nigeria who select Naira must see NGN pricing on /ads');

        const usdAdRes = await request(port, 'POST', '/api/ads', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: tuCookie, 'x-csrf-token': tuCsrf,
        }, JSON.stringify({
            sponsorName: 'Global USD Promo',
            content: 'Available worldwide in USD!',
            ctaLabel: 'Shop now',
            ctaUrl: 'https://example.com/usd',
            currency: 'USD',
            durationDays: 2,
            budgetAmount: 5,
            targetScope: 'all',
        }));
        assert.strictEqual(usdAdRes.status, 201);
        assert.strictEqual(JSON.parse(usdAdRes.body).campaign.currency, 'USD', 'Advertiser creating USD campaign must save USD currency & rates');

        console.log('[PASS] Chat attachment policy, Ad pacing, PYMK, Admin CRUD + user ban, EN/FR translation, mobile/i18n/tz UI, and geo USD/NGN ad pricing verified.');

        // 9. Verify new UX & Governance controls: hidden landing/app-download, admin unfollow protection, followers follow-back, story viewers & delete, legal page
        const landingBlocked = await request(port, 'GET', '/landing');
        assert.strictEqual(landingBlocked.status, 404, '/landing must be hidden by default');
        const downloadBlocked = await request(port, 'GET', '/app-download');
        assert.strictEqual(downloadBlocked.status, 404, '/app-download must be hidden by default');

        const legalRes = await request(port, 'GET', '/privacy-and-terms');
        assert.strictEqual(legalRes.status, 200);
        assert.ok(legalRes.body.includes('Privacy Policy') && legalRes.body.includes('Terms of Service') && legalRes.body.includes('privacy@mygrovia.com'));

        // Non-admin user cannot unfollow Founder/Admin while allowUnfollowAdmin is false
        const { User: UserModel } = require('../models');
        const founderDoc = await UserModel.findOne({ isFounder: true }).select('_id').lean();
        if (founderDoc) {
            const unfollowDenied = await request(port, 'POST', `/api/users/${founderDoc._id}/follow`, {
                Accept: 'application/json', 'Content-Type': 'application/json', Cookie: tuCookie, 'x-csrf-token': tuCsrf,
            }, '{}');
            assert.strictEqual(unfollowDenied.status, 403, 'Users must not be allowed to unfollow Admin by default');
        }

        // Verify Followers tab renders cleanly
        const connsPageRes = await request(port, 'GET', '/my-profile-connections?tab=followers', { Cookie: tuCookie });
        assert.strictEqual(connsPageRes.status, 200);
        assert.ok(connsPageRes.body.includes('tab-btn-followers'), 'Followers tab must render on connections page');

        // Story create -> admin views -> owner checks view count & viewers -> delete
        const storyCreateRes = await request(port, 'POST', '/api/stories', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: tuCookie, 'x-csrf-token': tuCsrf,
        }, JSON.stringify({
            url: '/images/post/16by9/large/01.jpg',
            previewUrl: '/images/post/16by9/large/01.jpg',
            type: 'photo',
            linkText: 'View update',
        }));
        assert.strictEqual(storyCreateRes.status, 201);
        const createdStoryRes = JSON.parse(storyCreateRes.body).story;
        const createdStoryItemId = createdStoryRes.items[createdStoryRes.items.length - 1]._id;

        await new Promise((r) => setTimeout(r, 20));
        const videoStoryRes = await request(port, 'POST', '/api/stories', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: tuCookie, 'x-csrf-token': tuCsrf,
        }, JSON.stringify({
            url: '/videos/demo-status.mp4',
            previewUrl: '/videos/demo-status.mp4',
            type: 'video',
            linkText: 'Watch status',
        }));
        assert.strictEqual(videoStoryRes.status, 201);
        const updatedStoryObj = JSON.parse(videoStoryRes.body).story;
        const videoStoryItemId = updatedStoryObj.items[updatedStoryObj.items.length - 1]._id;

        const feedStoriesRes = await request(port, 'GET', '/api/stories', { Accept: 'application/json', Cookie: tuCookie });
        assert.strictEqual(feedStoriesRes.status, 200);
        const myFeedStory = JSON.parse(feedStoriesRes.body).stories.find((s) => String(s.id) === String(createdStoryRes._id));
        assert.ok(myFeedStory && myFeedStory.items.length >= 2, 'Feed story must contain both statuses');
        const prevSlide = myFeedStory.items[myFeedStory.items.length - 2];
        const lastSlide = myFeedStory.items[myFeedStory.items.length - 1];
        assert.strictEqual(String(prevSlide.id), String(createdStoryItemId), 'Older status must appear before recent status');
        assert.strictEqual(String(lastSlide.id), String(videoStoryItemId), 'Recent status must appear last');
        for (let i = 1; i < myFeedStory.items.length; i += 1) {
            assert.ok(myFeedStory.items[i].time >= myFeedStory.items[i - 1].time, 'Status items must be sorted oldest first, recent last');
        }
        assert.strictEqual(lastSlide.hasImageThumb, false, 'Video status without separate poster must not use raw video URL as <img> preview');
        assert.ok(!lastSlide.preview.endsWith('.mp4'), 'Video status preview img fallback must never be raw .mp4');

        await request(port, 'DELETE', `/api/stories/${createdStoryRes._id}/items/${videoStoryItemId}`, {
            Accept: 'application/json', Cookie: tuCookie, 'x-csrf-token': tuCsrf,
        });

        const mineStoriesRes = await request(port, 'GET', '/api/stories/mine', { Accept: 'application/json', Cookie: tuCookie });
        assert.strictEqual(mineStoriesRes.status, 200);
        assert.ok(JSON.parse(mineStoriesRes.body).items.some((x) => String(x.id) === String(createdStoryItemId)));

        const seenRes = await request(port, 'POST', `/api/stories/${createdStoryRes._id}/items/${createdStoryItemId}/seen`, {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: adminCookie, 'x-csrf-token': adminCsrf,
        }, '{}');
        assert.strictEqual(seenRes.status, 200);
        assert.ok(JSON.parse(seenRes.body).viewsCount >= 1);

        const viewersRes = await request(port, 'GET', `/api/stories/${createdStoryRes._id}/items/${createdStoryItemId}/viewers`, {
            Accept: 'application/json', Cookie: tuCookie,
        });
        assert.strictEqual(viewersRes.status, 200);
        assert.ok(JSON.parse(viewersRes.body).viewers.length >= 1, 'Story owner must see list of viewers');

        const delStoryRes = await request(port, 'DELETE', `/api/stories/${createdStoryRes._id}/items/${createdStoryItemId}`, {
            Accept: 'application/json', Cookie: tuCookie, 'x-csrf-token': tuCsrf,
        });
        assert.strictEqual(delStoryRes.status, 200);

        // Admin toggles allowUnfollowAdmin + showLandingPage -> verified working
        const toggleEnableRes = await request(port, 'POST', '/admin/config', {
            Accept: 'application/json', 'Content-Type': 'application/json', Cookie: adminCookie, 'x-csrf-token': adminCsrf,
        }, JSON.stringify({ allowUnfollowAdmin: true, showLandingPage: true, showAppDownloadPage: true }));
        assert.strictEqual(toggleEnableRes.status, 200);

        const landingShown = await request(port, 'GET', '/landing');
        assert.strictEqual(landingShown.status, 200, '/landing must render 200 when admin enables it');
        const dlShown = await request(port, 'GET', '/app-download');
        assert.strictEqual(dlShown.status, 200, '/app-download must render 200 when admin enables it');
        if (founderDoc) {
            const unfollowAllowed = await request(port, 'POST', `/api/users/${founderDoc._id}/follow`, {
                Accept: 'application/json', 'Content-Type': 'application/json', Cookie: tuCookie, 'x-csrf-token': tuCsrf,
            }, '{}');
            assert.strictEqual(unfollowAllowed.status, 200, 'Admin unfollow succeeds when enabled by admin');
        }
        console.log('[PASS] Hidden landing/download defaults, admin unfollow lock, followers follow-back, story viewers/delete, and legal center verified.');
    } finally {
        server.close();
        await disconnectDB();
        await mongod.stop();
    }
    process.exit(0);
})().catch((err) => {
    console.error('[E2E FAIL]', err);
    process.exit(1);
});
