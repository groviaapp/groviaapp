#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const MANIFEST_PATH = path.join(PROJECT_ROOT, 'migration', 'sngine-manifest.json');

const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
let updated = 0;
let stillMissing = [];

for (const item of manifest.files) {
    if (item.status !== 'pending') continue;

    // Normalize plugin.php target to routes/sngineAjax/index.js
    if (item.source === 'includes/ajax/plugin.php') {
        item.target = 'routes/sngineAjax/index.js';
    }
    // Map monetization/payments ajax if present
    if (item.target && item.target.startsWith('routes/sngineAjax/')) {
        const abs = path.join(PROJECT_ROOT, item.target);
        if (!fs.existsSync(abs)) {
            item.target = 'routes/sngineAjax/index.js';
        }
    }

    if (item.target) {
        const abs = path.join(PROJECT_ROOT, item.target);
        if (fs.existsSync(abs) && fs.statSync(abs).size > 0) {
            item.status = 'migrated';
            updated += 1;
        } else {
            stillMissing.push(`${item.source} -> ${item.target}`);
        }
    } else {
        stillMissing.push(`${item.source} -> (null)`);
    }
}

manifest.updatedAt = new Date().toISOString();
fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2));
console.log(`Finalized ${updated} manifest entries. Missing targets: ${stillMissing.length}`);
if (stillMissing.length) {
    console.log(stillMissing.slice(0, 20));
    process.exit(1);
}
