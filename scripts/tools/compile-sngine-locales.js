#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const SNGINE_LOCALE_DIR = process.env.SNGINE_LOCALE_DIR
    || 'C:\\Users\\TAWAAB\\Downloads\\sngine-51\\codecanyon-13526001-sngine-the-ultimate-social-network-platform\\Version 5.1\\Script\\content\\languages\\locale';
const OUT_DIR = path.resolve(__dirname, '..', '..', 'config', 'locales');

function unescapePo(str) {
    return str
        .replace(/\\n/g, '\n')
        .replace(/\\r/g, '\r')
        .replace(/\\t/g, '\t')
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\');
}

function parsePo(content) {
    const map = {};
    const lines = content.split(/\r?\n/);
    let mode = null;
    let msgid = '';
    let msgstr = '';

    const flush = () => {
        if (msgid && msgstr) {
            const cleanId = msgid;
            const cleanVal = msgstr.replace(/Sngine/g, 'Grovia').replace(/sngine/g, 'grovia');
            if (cleanId !== cleanVal) {
                map[cleanId] = cleanVal;
            }
        }
        msgid = '';
        msgstr = '';
        mode = null;
    };

    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) {
            flush();
            continue;
        }
        if (line.startsWith('#')) continue;
        if (line.startsWith('msgid ')) {
            flush();
            mode = 'id';
            const m = line.match(/^msgid\s+"(.*)"$/);
            if (m) msgid += unescapePo(m[1]);
        } else if (line.startsWith('msgstr ')) {
            mode = 'str';
            const m = line.match(/^msgstr\s+"(.*)"$/);
            if (m) msgstr += unescapePo(m[1]);
        } else if (line.startsWith('"') && line.endsWith('"')) {
            const val = unescapePo(line.slice(1, -1));
            if (mode === 'id') msgid += val;
            else if (mode === 'str') msgstr += val;
        }
    }
    flush();
    return map;
}

function main() {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    if (!fs.existsSync(SNGINE_LOCALE_DIR)) {
        console.error('[Locales] Sngine locale directory not found:', SNGINE_LOCALE_DIR);
        process.exit(1);
    }

    const entries = fs.readdirSync(SNGINE_LOCALE_DIR, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort();

    let totalStrings = 0;
    for (const code of entries) {
        const poPath = path.join(SNGINE_LOCALE_DIR, code, 'LC_MESSAGES', 'messages.po');
        if (!fs.existsSync(poPath)) continue;
        const poText = fs.readFileSync(poPath, 'utf8');
        const dict = parsePo(poText);
        const count = Object.keys(dict).length;
        totalStrings += count;
        fs.writeFileSync(path.join(OUT_DIR, `${code}.json`), JSON.stringify(dict), 'utf8');
        console.log(`[Locales] Compiled ${code}: ${count} translated phrases`);
    }
    console.log(`[Locales] Finished compiling ${entries.length} Sngine PHP locales (${totalStrings} total phrases) -> config/locales/`);
}

main();
