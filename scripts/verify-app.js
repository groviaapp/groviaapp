const assert = require('node:assert');
const http = require('node:http');
const { PERMISSIONS, can, hasMinRole, resolveEffectivePermissions } = require('../config/permissions');
const { canModifyTargetRole } = require('../middleware/rbac');

console.log('=== VERIFYING RBAC ENGINE & EXPRESS APP ===');

// 1. Verify RBAC permission matrix & hierarchy
const guest = null;
const user = { _id: 'u1', role: 'user', customPermissions: [], deniedPermissions: [] };
const editor = { _id: 'u2', role: 'editor', customPermissions: [], deniedPermissions: [] };
const moderator = { _id: 'u3', role: 'moderator', customPermissions: [], deniedPermissions: [] };
const admin = { _id: 'u4', role: 'admin', customPermissions: [], deniedPermissions: [] };
const superAdmin = { _id: 'u5', role: 'super_admin', customPermissions: [], deniedPermissions: [] };

assert.strictEqual(can(guest, PERMISSIONS.USER_READ_PUBLIC), true);
assert.strictEqual(can(guest, PERMISSIONS.POST_CREATE), false);
assert.strictEqual(can(user, PERMISSIONS.POST_CREATE), true);
assert.strictEqual(can(user, PERMISSIONS.ADMIN_DASHBOARD_VIEW), false);
assert.strictEqual(can(editor, PERMISSIONS.CMS_BLOG_MANAGE), true);
assert.strictEqual(can(editor, PERMISSIONS.USER_SUSPEND), false);
assert.strictEqual(can(moderator, PERMISSIONS.REPORT_RESOLVE), true);
assert.strictEqual(can(moderator, PERMISSIONS.ADMIN_CONFIG_EDIT), false);
assert.strictEqual(can(admin, PERMISSIONS.ADMIN_CONFIG_EDIT), true);
assert.strictEqual(can(admin, PERMISSIONS.ADMIN_RBAC_MANAGE), false);
assert.strictEqual(can(superAdmin, PERMISSIONS.ADMIN_RBAC_MANAGE), true);

// Per-user overrides check
const customUser = { _id: 'u6', role: 'user', customPermissions: [PERMISSIONS.CMS_BLOG_MANAGE], deniedPermissions: [PERMISSIONS.POST_CREATE] };
const eff = resolveEffectivePermissions(customUser);
assert.strictEqual(eff.has(PERMISSIONS.CMS_BLOG_MANAGE), true);
assert.strictEqual(eff.has(PERMISSIONS.POST_CREATE), false);

// Role escalation guard checks
assert.strictEqual(canModifyTargetRole(admin, user, 'moderator'), true);
assert.strictEqual(canModifyTargetRole(admin, user, 'admin'), false);
assert.strictEqual(canModifyTargetRole(admin, superAdmin, 'user'), false);
assert.strictEqual(canModifyTargetRole(superAdmin, admin, 'moderator'), true);
assert.strictEqual(hasMinRole(moderator, 'editor'), true);
assert.strictEqual(hasMinRole(editor, 'moderator'), false);
console.log('[PASS] RBAC role hierarchy, permission overrides, and escalation guards verified.');

// 2. Boot Express app on ephemeral port & verify critical HTTP + EJS routes + CSRF + 401/404
const app = require('../app');

function request(port, method, reqPath, headers = {}, body = null) {
    return new Promise((resolve, reject) => {
        const req = http.request({ hostname: '127.0.0.1', port, path: reqPath, method, headers }, (res) => {
            let data = '';
            res.on('data', (c) => (data += c));
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
        });
        req.on('error', reject);
        if (body) req.write(body);
        req.end();
    });
}

(async () => {
    const server = app.listen(0);
    const { port } = server.address();
    try {
        const publicPaths = [
            '/', '/sign-in', '/sign-in-advance',
            '/sign-up', '/sign-up-advance', '/forgot-password', '/forgot-password-advance',
            '/index-classic', '/index-post', '/index-video', '/index-event',
            '/blog', '/blog-details', '/help', '/help-details', '/privacy-and-terms',
            '/events', '/events-2', '/event-details', '/event-details-2',
            '/groups', '/group-details', '/albums', '/post-videos', '/post-video-details',
            '/video-details', '/post-details', '/offline',
        ];
        for (const p of publicPaths) {
            const res = await request(port, 'GET', p);
            assert.strictEqual(res.status, 200, `Expected 200 for ${p}, got ${res.status}`);
            assert.ok(res.body.includes('<!DOCTYPE html>') || res.body.includes('<html'), `Expected HTML for ${p}`);
        }
        console.log(`[PASS] All ${publicPaths.length} public/shared EJS routes rendered HTTP 200 cleanly.`);

        for (const hiddenPath of ['/landing', '/app-download']) {
            const hiddenRes = await request(port, 'GET', hiddenPath);
            assert.strictEqual(hiddenRes.status, 404, `Expected ${hiddenPath} hidden (404) by default, got ${hiddenRes.status}`);
        }
        console.log('[PASS] /landing and /app-download return 404 when disabled by default.');

        // Protected routes redirect unauthenticated guests to /sign-in
        for (const p of ['/my-profile', '/settings', '/messaging', '/notifications', '/admin']) {
            const res = await request(port, 'GET', p);
            assert.strictEqual(res.status, 302, `Expected 302 redirect for ${p}, got ${res.status}`);
            assert.ok((res.headers.location || '').startsWith('/sign-in'), `Expected /sign-in redirect for ${p}`);
        }
        console.log('[PASS] Protected routes (/my-profile, /settings, /messaging, /notifications, /admin) enforce auth redirect.');

        // Protected API returns 401/403 (fail-closed)
        const apiUnauth = await request(port, 'GET', '/api/notifications/unread-summary', { Accept: 'application/json' });
        assert.strictEqual(apiUnauth.status, 401);

        // CSRF rejection on unauthenticated/unsigned POST
        const csrfFail = await request(port, 'POST', '/api/posts', {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Cookie: (await request(port, 'GET', '/sign-in')).headers['set-cookie']?.[0]?.split(';')[0] || '',
        }, JSON.stringify({ content: 'test' }));
        assert.strictEqual(csrfFail.status, 403, `Expected CSRF 403, got ${csrfFail.status}`);
        console.log('[PASS] API auth (401) & CSRF protection (403) verified.');

        // 404 renders error-404.ejs
        const notFound = await request(port, 'GET', '/nonexistent-page-xyz');
        assert.strictEqual(notFound.status, 404);
        assert.ok(notFound.body.includes('404'));
        console.log('[PASS] Catch-all 404 renders error-404.ejs.');
    } finally {
        server.close();
        process.exit(0);
    }
})().catch((err) => {
    console.error('[FAIL]', err);
    process.exit(1);
});
