#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const SNG = process.env.SNGINE_SOURCE_DIR
    || 'C:\\Users\\TAWAAB\\Downloads\\sngine-51\\codecanyon-13526001-sngine-the-ultimate-social-network-platform\\Version 5.1\\Script';
const INSTALL_PHP = path.join(SNG, 'install.php');
const OUT_FILE = path.resolve(__dirname, '..', '..', 'config', 'sngine-seed-data.json');

function parseSqlValues(valuesSql) {
    const rows = [];
    let i = 0;
    const n = valuesSql.length;
    while (i < n) {
        while (i < n && valuesSql[i] !== '(') i += 1;
        if (i >= n) break;
        i += 1; // skip '('
        const cols = [];
        while (i < n) {
            while (i < n && /\s/.test(valuesSql[i])) i += 1;
            if (valuesSql[i] === ')') { i += 1; break; }
            if (valuesSql[i] === "'") {
                i += 1;
                let s = '';
                while (i < n) {
                    if (valuesSql[i] === '\\' && i + 1 < n) {
                        s += valuesSql[i + 1];
                        i += 2;
                    } else if (valuesSql[i] === "'" && valuesSql[i + 1] === "'") {
                        s += "'";
                        i += 2;
                    } else if (valuesSql[i] === "'") {
                        i += 1;
                        break;
                    } else {
                        s += valuesSql[i];
                        i += 1;
                    }
                }
                cols.push(s);
            } else {
                let raw = '';
                while (i < n && valuesSql[i] !== ',' && valuesSql[i] !== ')') {
                    raw += valuesSql[i];
                    i += 1;
                }
                const t = raw.trim();
                cols.push(t.toUpperCase() === 'NULL' ? null : (Number.isFinite(Number(t)) && t !== '' ? Number(t) : t));
            }
            while (i < n && /\s/.test(valuesSql[i])) i += 1;
            if (valuesSql[i] === ',') i += 1;
            else if (valuesSql[i] === ')') { i += 1; break; }
        }
        if (cols.length) rows.push(cols);
    }
    return rows;
}

function extractTable(sql, table) {
    const re = new RegExp('INSERT\\s+INTO\\s+`?' + table + '`?[^;]*?VALUES\\s*([\\s\\S]*?);', 'gi');
    const out = [];
    for (const m of sql.matchAll(re)) {
        out.push(...parseSqlValues(m[1]));
    }
    return out;
}

function main() {
    const sql = fs.readFileSync(INSTALL_PHP, 'utf8');

    const countries = extractTable(sql, 'system_countries').map((r, idx) => ({
        code: String(r[1] || '').toUpperCase(),
        flag: String(r[2] || ''),
        name: String(r[3] || '').trim(),
        phoneCode: String(r[4] || ''),
        vatPercent: Number(r[5] || 0),
        isDefault: String(r[1] || '').toUpperCase() === 'NG',
        enabled: true,
        order: Number(r[8] || idx + 1),
    })).filter((c) => c.code && c.name);

    const datingInterests = extractTable(sql, 'dating_interests').map((r, idx) => ({
        code: String(r[1] || '').toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        name: String(r[1] || '').trim(),
        icon: String(r[2] || '✨'),
        order: Number(r[3] || idx + 1),
    })).filter((d) => d.name);

    const gamesGenres = extractTable(sql, 'games_genres').map((r, idx) => ({
        code: String(r[1] || '').toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        name: String(r[1] || '').trim(),
        description: String(r[2] || '').trim(),
        order: Number(r[3] || idx + 1),
    })).filter((g) => g.name);

    const moviesGenres = extractTable(sql, 'movies_genres').map((r, idx) => ({
        code: String(r[1] || '').toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        name: String(r[1] || '').trim(),
        description: String(r[2] || '').trim(),
        order: Number(r[3] || idx + 1),
    })).filter((g) => g.name);

    const meritsCategories = extractTable(sql, 'merits_categories').map((r, idx) => ({
        code: String(r[2] || '').toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        name: String(r[2] || '').trim(),
        description: String(r[3] || '').trim(),
        image: r[4] ? `/nova/images/${String(r[4]).replace(/^\/+/, '')}` : '',
        order: Number(r[5] || idx + 1),
    })).filter((m) => m.name);

    const photoDeclineReasons = extractTable(sql, 'profile_photos_reasons').map((r, idx) => ({
        title: String(r[1] || '').trim(),
        order: Number(r[2] || idx + 1),
    })).filter((p) => p.title);

    const data = {
        countries,
        datingInterests,
        gamesGenres,
        moviesGenres,
        meritsCategories,
        photoDeclineReasons,
    };

    fs.writeFileSync(OUT_FILE, JSON.stringify(data, null, 2), 'utf8');
    console.log('[Extract Sngine Seeds] Done:', {
        countries: countries.length,
        datingInterests: datingInterests.length,
        gamesGenres: gamesGenres.length,
        moviesGenres: moviesGenres.length,
        meritsCategories: meritsCategories.length,
        photoDeclineReasons: photoDeclineReasons.length,
    });
}

main();
