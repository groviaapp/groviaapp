#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const SNGINE_ROOT = process.env.SNGINE_SOURCE_DIR
    || 'C:\\Users\\TAWAAB\\Downloads\\sngine-51\\codecanyon-13526001-sngine-the-ultimate-social-network-platform\\Version 5.1\\Script';
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const MIGRATION_DIR = path.join(PROJECT_ROOT, 'migration');

const EXCLUDED_DIRS = new Set([
    'vendor',
    'node_modules',
    'uploads',
    'backups',
    'cache',
    'templates_compiled',
    '.git',
]);

function walkFiles(dir, baseDir, results = []) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
        const full = path.join(dir, entry.name);
        const rel = path.relative(baseDir, full).replace(/\\/g, '/');
        if (entry.isDirectory()) {
            const topSegment = rel.split('/')[0];
            if (EXCLUDED_DIRS.has(entry.name) && (topSegment === entry.name || rel.startsWith('content/') || rel.startsWith('sockets/'))) {
                continue;
            }
            if (rel === 'sockets/node_modules' || rel.startsWith('content/themes/nova/templates_compiled')) {
                continue;
            }
            walkFiles(full, baseDir, results);
        } else {
            results.push(rel);
        }
    }
    return results;
}

function classifySourceFile(rel) {
    const lower = rel.toLowerCase();
    const base = path.basename(rel);

    // Pure server/PHP boilerplate (only files allowed as intentionally_excluded)
    if (
        base === 'index.html'
        || base === '.htaccess'
        || base === 'composer.json'
        || base === 'composer.lock'
        || base === 'package.json'
        || base === 'package-lock.json'
        || base === 'php.ini'
        || base === 'sys_verif.php'
        || base === 'sys_ver.php'
        || base === 'public.pem'
        || base === 'config-example.php'
        || rel.startsWith('docker/')
        || rel.startsWith('content/languages/')
        || rel.startsWith('includes/updates/')
        || rel.startsWith('includes/assets/videos/')
        || rel.startsWith('includes/assets/emoji-data/source/')
        || rel.startsWith('content/plugins/')
    ) {
        // Note: languages & updates & plugins are handled via Grovia's EN/FR i18n & admin config
        if (rel.startsWith('content/languages/')) {
            return {
                category: 'i18n_locale',
                status: 'replaced_by_grovia_stack',
                target: 'config/i18n.js',
                notes: 'Replaced by Grovia EN/FR i18n dictionary + automatic translation service',
            };
        }
        return {
            category: 'php_infra_boilerplate',
            status: 'intentionally_excluded',
            target: null,
            notes: 'PHP/Apache/Docker/empty-index server boilerplate not applicable in Node.js/Vercel runtime',
        };
    }

    // Smarty Templates -> views/nova/*.ejs
    if (rel.startsWith('content/themes/nova/templates/') && lower.endsWith('.tpl')) {
        const sub = rel.slice('content/themes/nova/templates/'.length);
        const target = 'views/nova/' + sub.replace(/\.tpl$/i, '.ejs');
        let category = 'page_template';
        if (sub.startsWith('admin')) category = 'admin_template';
        else if (sub.startsWith('ajax.')) category = 'ajax_template';
        else if (sub.startsWith('_')) category = 'partial_template';
        return { category, status: 'pending', target, notes: 'Exact Nova Smarty template -> EJS conversion' };
    }

    // Nova static assets -> public/nova/*
    if (rel.startsWith('content/themes/nova/')) {
        const sub = rel.slice('content/themes/nova/'.length);
        if (sub === 'images/favicon.png' || sub === 'icon.webp') {
            return {
                category: 'brand_asset',
                status: 'replaced_by_grovia_stack',
                target: 'public/images/favicon.svg',
                notes: 'Replaced by Grovia brand logo/icon assets (logo lock)',
            };
        }
        return {
            category: 'nova_asset',
            status: 'pending',
            target: 'public/nova/' + sub,
            notes: 'Nova compiled CSS/JS/font/image asset',
        };
    }

    // Includes assets (core JS, sounds, emoji-data, fonts) -> public/nova/core/*
    if (rel.startsWith('includes/assets/')) {
        const sub = rel.slice('includes/assets/'.length);
        return {
            category: 'core_client_asset',
            status: 'pending',
            target: 'public/nova/assets/' + sub,
            notes: 'Sngine core frontend JS, audio cues, fonts, or emoji JSON',
        };
    }

    // AJAX PHP handlers -> Express /includes/ajax/:group/:action router
    if (rel.startsWith('includes/ajax/') && lower.endsWith('.php')) {
        const sub = rel.slice('includes/ajax/'.length);
        const group = sub.split('/')[0];
        return {
            category: 'ajax_handler',
            status: 'pending',
            target: `routes/sngineAjax/${group}.js`,
            notes: `Mapped to Express /includes/ajax/${sub} (and extensionless alias)`,
        };
    }

    // Traits -> Node services
    if (rel.startsWith('includes/traits/') && lower.endsWith('.php')) {
        return {
            category: 'backend_trait',
            status: 'pending',
            target: 'services/sngineDomainService.js',
            notes: 'Domain trait ported to Mongoose + Node.js service layer',
        };
    }

    // Core PHP includes & module metadata
    if (rel.startsWith('includes/') && (lower.endsWith('.php') || base === 'module-names.json')) {
        if (base === 'module-names.json') {
            return { category: 'core_helper', status: 'pending', target: 'config/sngineModules.json', notes: 'Sngine module labels & display dictionary' };
        }
        if (base === 'functions-storage.php') {
            return { category: 'core_helper', status: 'replaced_by_grovia_stack', target: 'services/mediaService.js', notes: 'Replaced by Cloudflare R2 mediaService + presigned uploads' };
        }
        if (base === 'functions-sockets.php' || base === 'functions-push.php') {
            return { category: 'core_helper', status: 'replaced_by_grovia_stack', target: 'routes/pusher.js', notes: 'Replaced by Pusher Channels realtime + Grovia PWA' };
        }
        if (base === 'functions-dashboard.php') {
            return { category: 'core_helper', status: 'pending', target: 'services/sngineAdminService.js', notes: 'AdminCP dashboard KPI/Growth/Earnings/Audience analytics' };
        }
        if (base === 'functions-design.php') {
            return { category: 'core_helper', status: 'pending', target: 'middleware/sngineContext.js', notes: 'Theme/design CSS variable & view helper engine' };
        }
        return { category: 'core_helper', status: 'pending', target: 'services/sngineCoreService.js', notes: 'Core Sngine PHP helper migrated to Node.js' };
    }

    // Modules (sign, activation, connect, contact, started, static)
    if (rel.startsWith('modules/') && lower.endsWith('.php')) {
        return { category: 'core_module', status: 'pending', target: 'routes/snginePages.js', notes: 'Core auth/onboarding/static module mapped to Express route' };
    }

    // REST Mobile APIs
    if (rel.startsWith('apis/')) {
        return { category: 'mobile_api', status: 'pending', target: 'routes/sngineMobileApi.js', notes: 'Mobile REST API endpoint mapped to Express /api/v1/*' };
    }

    // Sockets
    if (rel.startsWith('sockets/')) {
        return {
            category: 'realtime_socket',
            status: 'replaced_by_grovia_stack',
            target: 'routes/pusher.js',
            notes: 'Replaced by Pusher Channels serverless realtime + WebRTC signaling',
        };
    }

    // Webhooks
    if (rel.startsWith('webhooks/')) {
        return {
            category: 'webhook',
            status: 'replaced_by_grovia_stack',
            target: 'routes/api.js',
            notes: 'Replaced by Grovia Paystack webhook & payment callbacks',
        };
    }

    // Root PWA / Service Worker files
    if (base === 'sw.js' || base === 'OneSignalSDKWorker.js' || base === 'OneSignalSDKUpdaterWorker.js') {
        return {
            category: 'pwa_worker',
            status: 'replaced_by_grovia_stack',
            target: 'public/sw.js',
            notes: 'Replaced by Grovia cache-first data-saver PWA Service Worker',
        };
    }

    // Root PHP entrypoints (53 files)
    if (!rel.includes('/') && lower.endsWith('.php')) {
        if (base === 'bootstrap.php' || base === 'bootloader.php') {
            return { category: 'root_entrypoint', status: 'replaced_by_grovia_stack', target: 'app.js', notes: 'Replaced by Express 5 app.js bootstrapper' };
        }
        if (base === 'install.php') {
            return { category: 'root_entrypoint', status: 'replaced_by_grovia_stack', target: 'scripts/seed.js', notes: 'Replaced by Mongoose schema sync + scripts/seed.js' };
        }
        if (base === 'manifest.php') {
            return { category: 'root_entrypoint', status: 'replaced_by_grovia_stack', target: 'public/manifest.webmanifest', notes: 'Replaced by Grovia PWA manifest.webmanifest' };
        }
        if (base === 'admin.php' || base === 'moderator.php') {
            return { category: 'root_entrypoint', status: 'pending', target: 'routes/sngineAdmin.js', notes: 'AdminCP & ModCP Express 5 controller' };
        }
        if (base === 'cronjob.php') {
            return { category: 'root_entrypoint', status: 'replaced_by_grovia_stack', target: 'jobs/cleanupJobs.js', notes: 'Replaced by Vercel Cron /api/cron/cleanup + cleanupJobs.js' };
        }
        if (base === 'ccbill_status.php' || base === 'payment_status.php') {
            return { category: 'root_entrypoint', status: 'pending', target: 'routes/snginePages.js', notes: 'Payment status callback integrated with Paystack' };
        }
        return { category: 'root_entrypoint', status: 'pending', target: 'routes/snginePages.js', notes: `Root PHP route ${base} ported to Express 5` };
    }

    return { category: 'other', status: 'pending', target: null, notes: 'Needs explicit mapping' };
}

function extractMySqlTables() {
    const sql = fs.readFileSync(path.join(SNGINE_ROOT, 'install.php'), 'utf8');
    const re = /CREATE TABLE[^`]*`([^`]+)`/g;
    const set = new Set();
    let m;
    while ((m = re.exec(sql)) !== null) set.add(m[1]);
    return Array.from(set).sort();
}

function extractAdminRoutes() {
    const tpl = fs.readFileSync(path.join(SNGINE_ROOT, 'content/themes/nova/templates/_admin_header.tpl'), 'utf8');
    const re = /control_panel\['url'\]\}\/([^"]+)/g;
    const set = new Set();
    let m;
    while ((m = re.exec(tpl)) !== null) {
        if (!m[1].includes('{')) set.add(m[1]);
    }
    return Array.from(set).sort();
}

function main() {
    if (!fs.existsSync(SNGINE_ROOT)) {
        console.error('Sngine source directory not found:', SNGINE_ROOT);
        process.exit(1);
    }
    fs.mkdirSync(MIGRATION_DIR, { recursive: true });

    const allFiles = walkFiles(SNGINE_ROOT, SNGINE_ROOT).sort();
    const manifestEntries = allFiles.map((rel) => {
        const info = classifySourceFile(rel);
        return {
            source: rel,
            ...info,
        };
    });

    const tables = extractMySqlTables();
    const adminRoutes = extractAdminRoutes();

    const summary = {};
    for (const e of manifestEntries) {
        summary[e.category] = (summary[e.category] || 0) + 1;
    }

    fs.writeFileSync(
        path.join(MIGRATION_DIR, 'sngine-manifest.json'),
        JSON.stringify({
            generatedAt: new Date().toISOString(),
            sngineSourceRoot: SNGINE_ROOT,
            totalFiles: manifestEntries.length,
            categoryCounts: summary,
            files: manifestEntries,
        }, null, 2)
    );

    fs.writeFileSync(
        path.join(MIGRATION_DIR, 'admin-routes-inventory.json'),
        JSON.stringify({
            generatedAt: new Date().toISOString(),
            totalRoutes: adminRoutes.length,
            routes: adminRoutes,
        }, null, 2)
    );

    // Only write schema-map skeleton if not already populated
    const schemaMapPath = path.join(MIGRATION_DIR, 'schema-map.json');
    if (!fs.existsSync(schemaMapPath)) {
        fs.writeFileSync(
            schemaMapPath,
            JSON.stringify({
                generatedAt: new Date().toISOString(),
                totalTables: tables.length,
                tables: tables.map((t) => ({ mysqlTable: t, mongooseModel: null, storageStrategy: 'pending' })),
            }, null, 2)
        );
    }

    console.log(`[Manifest] Indexed ${manifestEntries.length} core Sngine v5.1 files.`);
    console.log(`[Manifest] Indexed ${tables.length} MySQL tables and ${adminRoutes.length} AdminCP routes.`);
    console.log('[Manifest] Breakdown:', JSON.stringify(summary));
}

main();
