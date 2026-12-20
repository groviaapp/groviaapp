#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const SNGINE_ROOT = process.env.SNGINE_SOURCE_DIR
    || 'C:\\Users\\TAWAAB\\Downloads\\sngine-51\\codecanyon-13526001-sngine-the-ultimate-social-network-platform\\Version 5.1\\Script';
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const MANIFEST_PATH = path.join(PROJECT_ROOT, 'migration', 'sngine-manifest.json');

function copyFileEnsuringDir(src, dst) {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
}

function copyDirRecursive(srcDir, dstDir, filterFn = () => true) {
    if (!fs.existsSync(srcDir)) return 0;
    let count = 0;
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
        const s = path.join(srcDir, entry.name);
        const d = path.join(dstDir, entry.name);
        if (entry.isDirectory()) {
            count += copyDirRecursive(s, d, filterFn);
        } else if (filterFn(s, entry.name)) {
            copyFileEnsuringDir(s, d);
            count += 1;
        }
    }
    return count;
}

function main() {
    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    let copiedManifest = 0;

    for (const item of manifest.files) {
        if (item.category === 'nova_asset' || item.category === 'core_client_asset' || item.source === 'includes/module-names.json') {
            const absSrc = path.join(SNGINE_ROOT, item.source);
            const absDst = path.join(PROJECT_ROOT, item.target);
            if (fs.existsSync(absSrc)) {
                copyFileEnsuringDir(absSrc, absDst);
                item.status = 'migrated';
                copiedManifest += 1;
            }
        }
    }

    // Copy required client-side vendor libraries from Sngine's node_modules -> public/nova/vendor/
    const vendorDst = path.join(PROJECT_ROOT, 'public', 'nova', 'vendor');
    const vendorItems = [
        ['jquery/dist/jquery.min.js', 'jquery/dist/jquery.min.js'],
        ['flyonui/flyonui.js', 'flyonui/flyonui.js'],
        ['flyonui/dist/datatable.js', 'flyonui/dist/datatable.js'],
        ['mustache/mustache.min.js', 'mustache/mustache.min.js'],
        ['autosize/dist/autosize.min.js', 'autosize/dist/autosize.min.js'],
        ['moment/min/moment.min.js', 'moment/min/moment.min.js'],
        ['moment/locale/fr.js', 'moment/locale/fr.js'],
        ['moment/locale/en-gb.js', 'moment/locale/en-gb.js'],
        ['plyr/dist/plyr.css', 'plyr/dist/plyr.css'],
        ['plyr/dist/plyr.min.js', 'plyr/dist/plyr.min.js'],
        ['hls.js/dist/hls.min.js', 'hls.js/dist/hls.min.js'],
        ['sortablejs/Sortable.min.js', 'sortablejs/Sortable.min.js'],
        ['rcrop/dist/rcrop.min.css', 'rcrop/dist/rcrop.min.css'],
        ['rcrop/dist/rcrop.min.js', 'rcrop/dist/rcrop.min.js'],
        ['quill/dist/quill.bubble.css', 'quill/dist/quill.bubble.css'],
        ['quill/dist/quill.js', 'quill/dist/quill.js'],
        ['quill-mention/dist/quill.mention.min.css', 'quill-mention/dist/quill.mention.min.css'],
        ['quill-mention/dist/quill.mention.min.js', 'quill-mention/dist/quill.mention.min.js'],
        ['datatables.net/js/dataTables.min.js', 'datatables.net/js/dataTables.min.js'],
        ['@yaireo/tagify/dist/tagify.css', '@yaireo/tagify/dist/tagify.css'],
        ['@yaireo/tagify/dist/tagify.js', '@yaireo/tagify/dist/tagify.js'],
        ['apexcharts/dist/apexcharts.min.js', 'apexcharts/dist/apexcharts.min.js'],
        ['vanilla-cookieconsent/dist/cookieconsent.css', 'vanilla-cookieconsent/dist/cookieconsent.css'],
        ['vanilla-cookieconsent/dist/cookieconsent.umd.js', 'vanilla-cookieconsent/dist/cookieconsent.umd.js'],
    ];

    let vendorCount = 0;
    for (const [srcRel, dstRel] of vendorItems) {
        const s = path.join(SNGINE_ROOT, 'node_modules', srcRel);
        const d = path.join(vendorDst, dstRel);
        if (fs.existsSync(s)) {
            copyFileEnsuringDir(s, d);
            vendorCount += 1;
        }
    }

    // Copy WebAudioRecorder lib-minified & TinyMCE runtime
    vendorCount += copyDirRecursive(
        path.join(SNGINE_ROOT, 'node_modules', 'web-audio-recorder-js', 'lib-minified'),
        path.join(vendorDst, 'web-audio-recorder-js', 'lib-minified')
    );
    vendorCount += copyDirRecursive(
        path.join(SNGINE_ROOT, 'node_modules', 'tinymce'),
        path.join(vendorDst, 'tinymce'),
        (_full, name) => !name.endsWith('.ts') && !name.endsWith('.md') && !name.endsWith('.map')
    );

    // Fix font relative paths inside public/nova/fonts/fonts.css if needed
    fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2));
    console.log(`[Assets] Copied ${copiedManifest} manifest Nova/Core assets and ${vendorCount} client vendor files.`);
}

main();
