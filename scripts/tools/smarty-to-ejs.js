#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const ejs = require('ejs');

const SNGINE_ROOT = process.env.SNGINE_SOURCE_DIR
    || 'C:\\Users\\TAWAAB\\Downloads\\sngine-51\\codecanyon-13526001-sngine-the-ultimate-social-network-platform\\Version 5.1\\Script';
const TPL_ROOT = path.join(SNGINE_ROOT, 'content', 'themes', 'nova', 'templates');
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const OUT_ROOT = path.join(PROJECT_ROOT, 'views', 'nova');
const MANIFEST_PATH = path.join(PROJECT_ROOT, 'migration', 'sngine-manifest.json');

const KNOWN_FUNCS = new Set([
    '__', 'in_array', 'isset', 'empty', 'count', 'strlen', 'substr', 'strtolower', 'strtoupper',
    'ucfirst', 'trim', 'explode', 'implode', 'json_encode', 'urlencode', 'is_array', 'is_file',
    'filemtime', 'date', 'str_replace', 'str_contains', 'str_starts_with', 'strpos', 'array_slice',
    'array_keys', 'array_merge', 'intval', 'floatval', 'round', 'floor', 'ceil', 'abs', 'min',
    'max', 'uniqid', 'sprintf', 'number_format', 'html_entity_decode', 'strip_tags', 'nl2br',
    'str_repeat', 'get_youtube_id', 'get_vimeo_id', 'get_feeling_emoji',
    'get_payment_vat_value', 'get_payment_fees_value', 'get_payment_total_value',
    'print_money', 'abbreviate_count', 'theme_assets', 'theme_module_icon', 'bottom_bar_items',
    'sidebar_items', 'explore_items', 'settings_nav_items', 'photo_layout', 'user_card_details',
]);

/**
 * Scan balanced Smarty tag starting at idx (where src[idx] === '{').
 * Respects quoted strings and nested braces/backticks.
 */
function findTagEnd(src, startIdx) {
    let i = startIdx + 1;
    let depth = 1;
    let quote = null;
    while (i < src.length) {
        const ch = src[i];
        if (quote) {
            if (ch === '\\') { i += 2; continue; }
            if (ch === quote) quote = null;
            i += 1;
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            i += 1;
            continue;
        }
        if (ch === '{') { depth += 1; i += 1; continue; }
        if (ch === '}') {
            depth -= 1;
            if (depth === 0) return i;
            i += 1;
            continue;
        }
        i += 1;
    }
    return -1;
}

function isSmartyTagStart(src, i) {
    if (src[i] !== '{') return false;
    const next = src[i + 1];
    if (!next || /\s/.test(next) || next === '{' || next === '}') return false;
    // Ignore CSS/JS object literals like {key: val} or {return ...} unless valid Smarty tag
    const ahead = src.slice(i + 1, i + 40);
    if (next === '*' || next === '$' || next === '/') return true;
    if (/^(if|elseif|else|foreach|foreachelse|for|while|section|break|append|assign|capture|include|literal|strip|theme_assets|hook|math|counter|cycle|ldelim|rdelim)(?=[\s\}])/i.test(ahead)) {
        return true;
    }
    const fnMatch = ahead.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/);
    if (fnMatch && KNOWN_FUNCS.has(fnMatch[1])) return true;
    if (/^["']/.test(ahead) && /\|/.test(src.slice(i, i + 120))) return true;
    return false;
}

/**
 * Convert Smarty double-quoted string with embedded `{$expr}` or `$var` or `` `...` `` interpolations into JS template/concat expression.
 */
function convertDoubleQuoted(strContent) {
    // Handle Smarty backtick interpolations `$a.b` or `$a['b']` and bare $var or {$expr}
    if (!strContent.includes('$') && !strContent.includes('`')) {
        return JSON.stringify(strContent);
    }
    let out = '';
    let i = 0;
    const parts = [];
    const flush = () => { if (out) { parts.push(JSON.stringify(out)); out = ''; } };

    while (i < strContent.length) {
        if (strContent[i] === '\\' && i + 1 < strContent.length) {
            out += strContent[i + 1];
            i += 2;
            continue;
        }
        if (strContent[i] === '`') {
            const end = strContent.indexOf('`', i + 1);
            if (end !== -1) {
                flush();
                parts.push(`(${convertExpr(strContent.slice(i + 1, end))})`);
                i = end + 1;
                continue;
            }
        }
        if (strContent[i] === '{' && /^if\s+/i.test(strContent.slice(i + 1))) {
            const condEnd = findTagEnd(strContent, i);
            if (condEnd !== -1) {
                const condRaw = strContent.slice(i + 1, condEnd).replace(/^if\s+/i, '');
                // Scan balanced {if}...{else}...{/if} inside string
                let depth = 1, p = condEnd + 1, elsePos = -1, closePos = -1;
                while (p < strContent.length && depth > 0) {
                    if (strContent[p] === '{' && /^if\s+/i.test(strContent.slice(p + 1))) {
                        depth += 1;
                        const e = findTagEnd(strContent, p);
                        p = e !== -1 ? e + 1 : p + 1;
                        continue;
                    }
                    if (strContent[p] === '{' && /^\/if\}/i.test(strContent.slice(p + 1))) {
                        depth -= 1;
                        if (depth === 0) { closePos = p; break; }
                        p += 5;
                        continue;
                    }
                    if (depth === 1 && strContent[p] === '{' && /^else\}/i.test(strContent.slice(p + 1))) {
                        elsePos = p;
                        p += 6;
                        continue;
                    }
                    p += 1;
                }
                if (closePos !== -1) {
                    flush();
                    const thenStr = elsePos !== -1 ? strContent.slice(condEnd + 1, elsePos) : strContent.slice(condEnd + 1, closePos);
                    const elseStr = elsePos !== -1 ? strContent.slice(elsePos + 6, closePos) : '';
                    parts.push(`((${convertExpr(condRaw)}) ? (${convertDoubleQuoted(thenStr)}) : (${convertDoubleQuoted(elseStr)}))`);
                    i = closePos + 5;
                    continue;
                }
            }
        }
        if (strContent[i] === '{' && strContent[i + 1] === '$') {
            const end = findTagEnd(strContent, i);
            if (end !== -1) {
                flush();
                parts.push(`(${convertExpr(strContent.slice(i + 1, end))})`);
                i = end + 1;
                continue;
            }
        }
        if (strContent[i] === '$' && /[a-zA-Z_]/.test(strContent[i + 1] || '')) {
            // In Smarty double-quoted strings, bare $var does not consume `.ext` filename suffixes (use backticks or {$var.prop} for property access)
            const m = strContent.slice(i).match(/^\$([a-zA-Z_][a-zA-Z0-9_]*(?:\[[^\]]+\]|->[a-zA-Z_][a-zA-Z0-9_]*)*)/);
            if (m) {
                flush();
                parts.push(`(${convertExpr(m[0])})`);
                i += m[0].length;
                continue;
            }
        }
        out += strContent[i];
        i += 1;
    }
    flush();
    if (!parts.length) return '""';
    if (parts.length === 1) return parts[0];
    return `(${parts.join(' + ')})`;
}

/**
 * Split string by delimiter at top-level (ignoring quotes, parens, brackets, braces).
 */
function splitTopLevel(expr, delimChar) {
    const parts = [];
    let cur = '';
    let pDepth = 0, bDepth = 0, cDepth = 0;
    let quote = null;
    for (let i = 0; i < expr.length; i += 1) {
        const ch = expr[i];
        if (quote) {
            cur += ch;
            if (ch === '\\' && i + 1 < expr.length) { cur += expr[++i]; continue; }
            if (ch === quote) quote = null;
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') { quote = ch; cur += ch; continue; }
        if (ch === '(') pDepth += 1;
        else if (ch === ')') pDepth = Math.max(0, pDepth - 1);
        else if (ch === '[') bDepth += 1;
        else if (ch === ']') bDepth = Math.max(0, bDepth - 1);
        else if (ch === '{') cDepth += 1;
        else if (ch === '}') cDepth = Math.max(0, cDepth - 1);
        else if (ch === delimChar && pDepth === 0 && bDepth === 0 && cDepth === 0) {
            // Avoid splitting on || when delimChar is |
            if (delimChar === '|' && (expr[i + 1] === '|' || expr[i - 1] === '|')) {
                cur += ch;
                continue;
            }
            parts.push(cur);
            cur = '';
            continue;
        }
        cur += ch;
    }
    parts.push(cur);
    return parts;
}

/**
 * Consume inline Smarty modifier chain starting at expr[idx] (where expr[idx] === '|' and expr[idx+1] !== '|').
 * Returns { js, nextIdx }.
 */
function consumeInlineModifiers(expr, startIdx, baseJs) {
    let i = startIdx;
    let acc = baseJs;
    while (i < expr.length && expr[i] === '|' && expr[i + 1] !== '|') {
        i += 1;
        if (expr[i] === '@') i += 1;
        const nm = expr.slice(i).match(/^([a-zA-Z_][a-zA-Z0-9_]*)/);
        if (!nm) break;
        const modName = nm[1];
        i += nm[0].length;
        const modArgs = [];
        while (i < expr.length && expr[i] === ':') {
            i += 1;
            // Read one modifier argument: quoted string, variable chain, parenthesized expr, number, or identifier
            const c = expr[i];
            if (c === "'" || c === '"') {
                let j = i + 1;
                while (j < expr.length) {
                    if (expr[j] === '\\' && j + 1 < expr.length) { j += 2; continue; }
                    if (expr[j] === c) break;
                    j += 1;
                }
                modArgs.push(convertExpr(expr.slice(i, j + 1)));
                i = j + 1;
            } else if (c === '(') {
                let d = 1, j = i + 1, q = null;
                while (j < expr.length && d > 0) {
                    const ch = expr[j];
                    if (q) { if (ch === '\\') { j += 2; continue; } if (ch === q) q = null; }
                    else if (ch === '"' || ch === "'") q = ch;
                    else if (ch === '(') d += 1;
                    else if (ch === ')') d -= 1;
                    j += 1;
                }
                modArgs.push(convertExpr(expr.slice(i, j)));
                i = j;
            } else if (c === '$') {
                let j = i + 1;
                while (j < expr.length && /[a-zA-Z0-9_]/.test(expr[j])) j += 1;
                while (j < expr.length) {
                    if (expr.startsWith('->', j)) { j += 2; while (j < expr.length && /[a-zA-Z0-9_]/.test(expr[j])) j += 1; }
                    else if (expr[j] === '.' && /[a-zA-Z0-9_]/.test(expr[j + 1] || '')) { j += 1; while (j < expr.length && /[a-zA-Z0-9_]/.test(expr[j])) j += 1; }
                    else if (expr[j] === '[') {
                        let d = 1, q = null; j += 1;
                        while (j < expr.length && d > 0) {
                            const ch = expr[j];
                            if (q) { if (ch === '\\') { j += 2; continue; } if (ch === q) q = null; }
                            else if (ch === '"' || ch === "'") q = ch;
                            else if (ch === '[') d += 1;
                            else if (ch === ']') d -= 1;
                            j += 1;
                        }
                    } else break;
                }
                modArgs.push(convertExpr(expr.slice(i, j)));
                i = j;
            } else {
                // Bare token up to whitespace, ), ], ,, |, :, &&, ||, etc.
                let j = i;
                while (j < expr.length && !/[\s\)\],\|:&=!<>\+\*\?\/]/.test(expr[j])) j += 1;
                modArgs.push(convertExpr(expr.slice(i, j)));
                i = j;
            }
        }
        if (modName !== 'nofilter') {
            acc = `_mod(${acc}, ${JSON.stringify(modName)}${modArgs.length ? ', ' + modArgs.join(', ') : ''})`;
        }
    }
    return { js: acc, nextIdx: i };
}

/**
 * Parse a Smarty variable path `$a['b']->c` into an array of JS key expressions for `_setPath(L, [...], val)`.
 */
function parseAssignPath(lhs) {
    const rootMatch = lhs.match(/^\$([a-zA-Z_][a-zA-Z0-9_]*)/);
    if (!rootMatch) return null;
    const keys = [JSON.stringify(rootMatch[1])];
    let i = rootMatch[0].length;
    while (i < lhs.length) {
        if (lhs.startsWith('->', i)) {
            i += 2;
            const pm = lhs.slice(i).match(/^([a-zA-Z_][a-zA-Z0-9_]*)/);
            if (!pm) return null;
            keys.push(JSON.stringify(pm[1]));
            i += pm[0].length;
        } else if (lhs[i] === '.') {
            i += 1;
            const pm = lhs.slice(i).match(/^([a-zA-Z0-9_]+)/);
            if (!pm) return null;
            keys.push(/^\d+$/.test(pm[1]) ? pm[1] : JSON.stringify(pm[1]));
            i += pm[0].length;
        } else if (lhs[i] === '[') {
            let d = 1, j = i + 1, q = null;
            while (j < lhs.length && d > 0) {
                const c = lhs[j];
                if (q) { if (c === '\\') { j += 2; continue; } if (c === q) q = null; }
                else if (c === '"' || c === "'") q = c;
                else if (c === '[') d += 1;
                else if (c === ']') d -= 1;
                j += 1;
            }
            const inner = lhs.slice(i + 1, j - 1).trim();
            if (!inner) return null;
            keys.push(convertExpr(inner));
            i = j;
        } else {
            return null;
        }
    }
    return keys;
}

function convertVariableChain(token) {
    // Handle Smarty foreach meta properties like $item@iteration, $item@first, $item@last, $item@index, $item@total
    const metaMatch = token.match(/^\$([a-zA-Z_][a-zA-Z0-9_]*)@(iteration|index|first|last|total|key)$/);
    if (metaMatch) {
        return `(L.__loop_${metaMatch[1]}?.${metaMatch[2]})`;
    }

    // Parse root variable $name and any chained ->prop, .prop, [idx]
    const rootMatch = token.match(/^\$([a-zA-Z_][a-zA-Z0-9_]*)/);
    if (!rootMatch) return token;
    let js = `L.${rootMatch[1]}`;
    let i = rootMatch[0].length;
    while (i < token.length) {
        if (token.startsWith('->', i)) {
            i += 2;
            const pm = token.slice(i).match(/^([a-zA-Z_][a-zA-Z0-9_]*)/);
            if (!pm) break;
            js += `?.${pm[1]}`;
            i += pm[0].length;
        } else if (token[i] === '.') {
            i += 1;
            const pm = token.slice(i).match(/^([a-zA-Z0-9_]+)/);
            if (!pm) break;
            if (/^\d+$/.test(pm[1])) js += `?.[${pm[1]}]`;
            else js += `?.${pm[1]}`;
            i += pm[0].length;
        } else if (token[i] === '[') {
            let depth = 1;
            let j = i + 1;
            let q = null;
            while (j < token.length && depth > 0) {
                const c = token[j];
                if (q) { if (c === '\\') { j += 2; continue; } if (c === q) q = null; }
                else if (c === '"' || c === "'") q = c;
                else if (c === '[') depth += 1;
                else if (c === ']') depth -= 1;
                j += 1;
            }
            const inner = token.slice(i + 1, j - 1).trim();
            js += `?.[${convertExpr(inner)}]`;
            i = j;
        } else {
            break;
        }
    }
    return js;
}

function convertSmartyArrayLiteral(inner) {
    const trimmed = inner.trim();
    if (!trimmed) return '[]';
    // Check if PHP associative array ['a' => 1, 'b' => 2]
    const items = splitTopLevel(trimmed, ',');
    const isAssoc = items.some((it) => {
        // check top-level =>
        let q = null, d = 0;
        for (let i = 0; i < it.length - 1; i++) {
            const c = it[i];
            if (q) { if (c === '\\') { i++; continue; } if (c === q) q = null; continue; }
            if (c === '"' || c === "'") { q = c; continue; }
            if (c === '(' || c === '[') d++;
            else if (c === ')' || c === ']') d--;
            else if (d === 0 && c === '=' && it[i + 1] === '>') return true;
        }
        return false;
    });
    if (!isAssoc) {
        return `[${items.map((x) => convertExpr(x.trim())).filter(Boolean).join(', ')}]`;
    }
    const pairs = items.map((it) => {
        const idx = it.indexOf('=>');
        if (idx === -1) return null;
        const k = convertExpr(it.slice(0, idx).trim());
        const v = convertExpr(it.slice(idx + 2).trim());
        return `[${k}]: ${v}`;
    }).filter(Boolean);
    return `({ ${pairs.join(', ')} })`;
}

function convertExpr(rawExpr) {
    let expr = String(rawExpr || '').trim();
    if (!expr) return '""';

    // Strip trailing `nofilter`
    expr = expr.replace(/\s+nofilter\s*$/i, '').trim();

    // Handle Smarty `is [not] odd|even|div by N` expressions before tokenizing
    expr = expr
        .replace(/\bis\s+not\s+odd\b/gi, '% 2 === 0')
        .replace(/\bis\s+odd\b/gi, '% 2 !== 0')
        .replace(/\bis\s+not\s+even\b/gi, '% 2 !== 0')
        .replace(/\bis\s+even\b/gi, '% 2 === 0')
        .replace(/\bis\s+not\s+div\s+by\s+(\S+)/gi, '% ($1) !== 0')
        .replace(/\bis\s+div\s+by\s+(\S+)/gi, '% ($1) === 0');

    // Unwrap redundant outer Smarty braces like `{$foo}` or `{__("Bar")}`
    while (expr.startsWith('{') && expr.endsWith('}') && findTagEnd(expr, 0) === expr.length - 1) {
        expr = expr.slice(1, -1).trim();
    }

    // Tokenize expression cleanly: strings, variables, nested {expr}, parens, array literals, inline |modifiers, operators, keywords
    let out = '';
    let i = 0;
    while (i < expr.length) {
        const ch = expr[i];

        // Nested Smarty tag `{...}` inside expression (e.g. `{if {$row['x']}}` or `{__({$system['x']})}`)
        if (ch === '{') {
            const end = findTagEnd(expr, i);
            if (end !== -1) {
                let atom = `(${convertExpr(expr.slice(i + 1, end))})`;
                i = end + 1;
                if (expr[i] === '|' && expr[i + 1] !== '|') {
                    const m = consumeInlineModifiers(expr, i, atom);
                    atom = m.js;
                    i = m.nextIdx;
                }
                out += atom;
                continue;
            }
        }

        // Parenthesized expression `(...)`
        if (ch === '(') {
            let d = 1, j = i + 1, q = null;
            while (j < expr.length && d > 0) {
                const c = expr[j];
                if (q) { if (c === '\\') { j += 2; continue; } if (c === q) q = null; }
                else if (c === '"' || c === "'") q = c;
                else if (c === '(') d += 1;
                else if (c === ')') d -= 1;
                j += 1;
            }
            const inner = expr.slice(i + 1, j - 1);
            // If inside function call args (previous non-space char is identifier), convert each comma-separated arg
            const argParts = splitTopLevel(inner, ',');
            let atom = argParts.length > 1
                ? `(${argParts.map((a) => convertExpr(a)).join(', ')})`
                : `(${inner.trim() ? convertExpr(inner) : ''})`;
            i = j;
            if (expr[i] === '|' && expr[i + 1] !== '|') {
                const m = consumeInlineModifiers(expr, i, atom);
                atom = m.js;
                i = m.nextIdx;
            }
            out += atom;
            continue;
        }

        // Single-quoted string
        if (ch === "'") {
            let j = i + 1;
            let content = '';
            while (j < expr.length) {
                if (expr[j] === '\\' && j + 1 < expr.length) { content += expr[j + 1]; j += 2; continue; }
                if (expr[j] === "'") break;
                content += expr[j];
                j += 1;
            }
            let atom = JSON.stringify(content);
            i = j + 1;
            if (expr[i] === '|' && expr[i + 1] !== '|') {
                const m = consumeInlineModifiers(expr, i, atom);
                atom = m.js;
                i = m.nextIdx;
            }
            out += atom;
            continue;
        }

        // Double-quoted string
        if (ch === '"') {
            let j = i + 1;
            let content = '';
            while (j < expr.length) {
                if (expr[j] === '\\' && j + 1 < expr.length) { content += '\\' + expr[j + 1]; j += 2; continue; }
                if (expr[j] === '"') break;
                content += expr[j];
                j += 1;
            }
            let atom = convertDoubleQuoted(content);
            i = j + 1;
            if (expr[i] === '|' && expr[i + 1] !== '|') {
                const m = consumeInlineModifiers(expr, i, atom);
                atom = m.js;
                i = m.nextIdx;
            }
            out += atom;
            continue;
        }

        // Variable chain $foo['bar']->baz
        if (ch === '$' && /[a-zA-Z_]/.test(expr[i + 1] || '')) {
            let j = i + 1;
            while (j < expr.length && /[a-zA-Z0-9_]/.test(expr[j])) j += 1;
            // Optional @meta
            if (expr[j] === '@') {
                j += 1;
                while (j < expr.length && /[a-zA-Z0-9_]/.test(expr[j])) j += 1;
            } else {
                // Consume chained ->prop, .prop, [idx]
                while (j < expr.length) {
                    if (expr.startsWith('->', j)) {
                        j += 2;
                        while (j < expr.length && /[a-zA-Z0-9_]/.test(expr[j])) j += 1;
                    } else if (expr[j] === '.' && /[a-zA-Z0-9_]/.test(expr[j + 1] || '')) {
                        j += 1;
                        while (j < expr.length && /[a-zA-Z0-9_]/.test(expr[j])) j += 1;
                    } else if (expr[j] === '[') {
                        let d = 1;
                        j += 1;
                        let q = null;
                        while (j < expr.length && d > 0) {
                            const c = expr[j];
                            if (q) { if (c === '\\') { j += 2; continue; } if (c === q) q = null; }
                            else if (c === '"' || c === "'") q = c;
                            else if (c === '[') d += 1;
                            else if (c === ']') d -= 1;
                            j += 1;
                        }
                    } else {
                        break;
                    }
                }
            }
            const varTok = expr.slice(i, j);
            let atom = convertVariableChain(varTok);
            i = j;
            if (expr[i] === '|' && expr[i + 1] !== '|') {
                const m = consumeInlineModifiers(expr, i, atom);
                atom = m.js;
                i = m.nextIdx;
            }
            out += atom;
            continue;
        }

        // Standalone array literal [...] (not attached to a variable — those were already consumed above)
        if (ch === '[') {
            let d = 1;
            let j = i + 1;
            let q = null;
            while (j < expr.length && d > 0) {
                const c = expr[j];
                if (q) { if (c === '\\') { j += 2; continue; } if (c === q) q = null; }
                else if (c === '"' || c === "'") q = c;
                else if (c === '[') d += 1;
                else if (c === ']') d -= 1;
                j += 1;
            }
            let atom = convertSmartyArrayLiteral(expr.slice(i + 1, j - 1));
            i = j;
            if (expr[i] === '|' && expr[i + 1] !== '|') {
                const m = consumeInlineModifiers(expr, i, atom);
                atom = m.js;
                i = m.nextIdx;
            }
            out += atom;
            continue;
        }

        // Smarty string concatenation operator ` . ` (dot surrounded by whitespace) -> ` + `
        if (ch === '.' && (i > 0 && /\s/.test(expr[i - 1])) && (i + 1 < expr.length && /\s/.test(expr[i + 1]))) {
            out += '+';
            i += 1;
            continue;
        }

        // Smarty word operators (and, or, not, eq, neq, gt, lt, gte, lte, mod) & function calls fn(...)
        if (/[a-zA-Z_]/.test(ch)) {
            let j = i + 1;
            while (j < expr.length && /[a-zA-Z0-9_]/.test(expr[j])) j += 1;
            const word = expr.slice(i, j);
            const lw = word.toLowerCase();
            if (expr[j] === '(') {
                // Function call: parse args and optional trailing |modifier
                let d = 1, k = j + 1, q = null;
                while (k < expr.length && d > 0) {
                    const c = expr[k];
                    if (q) { if (c === '\\') { k += 2; continue; } if (c === q) q = null; }
                    else if (c === '"' || c === "'") q = c;
                    else if (c === '(') d += 1;
                    else if (c === ')') d -= 1;
                    k += 1;
                }
                const argInner = expr.slice(j + 1, k - 1);
                const args = argInner.trim()
                    ? splitTopLevel(argInner, ',').map((a) => convertExpr(a)).join(', ')
                    : '';
                let atom = `${word}(${args})`;
                i = k;
                if (expr[i] === '|' && expr[i + 1] !== '|') {
                    const m = consumeInlineModifiers(expr, i, atom);
                    atom = m.js;
                    i = m.nextIdx;
                }
                out += atom;
                continue;
            }
            if (lw === 'and') out += '&&';
            else if (lw === 'or') out += '||';
            else if (lw === 'not') out += '!';
            else if (lw === 'eq') out += '==';
            else if (lw === 'ne' || lw === 'neq') out += '!=';
            else if (lw === 'gt') out += '>';
            else if (lw === 'lt') out += '<';
            else if (lw === 'gte' || lw === 'ge') out += '>=';
            else if (lw === 'lte' || lw === 'le') out += '<=';
            else if (lw === 'mod') out += '%';
            else if (lw === 'true' || lw === 'false' || lw === 'null') out += lw;
            else out += word;
            i = j;
            continue;
        }

        out += ch;
        i += 1;
    }

    return out.trim();
}

function parseTagAttributes(attrStr) {
    const attrs = {};
    let i = 0;
    const s = attrStr.trim();
    while (i < s.length) {
        while (i < s.length && /\s/.test(s[i])) i += 1;
        if (i >= s.length) break;
        const km = s.slice(i).match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*/);
        if (!km) {
            // Skip stray token
            while (i < s.length && !/\s/.test(s[i])) i += 1;
            continue;
        }
        const key = km[1];
        i += km[0].length;
        // Read value until top-level whitespace
        let val = '';
        let quote = null;
        let pDepth = 0, bDepth = 0, cDepth = 0;
        while (i < s.length) {
            const c = s[i];
            if (quote) {
                val += c;
                if (c === '\\' && i + 1 < s.length) { val += s[++i]; i += 1; continue; }
                if (c === quote) quote = null;
                i += 1;
                continue;
            }
            if (c === '"' || c === "'") { quote = c; val += c; i += 1; continue; }
            if (c === '(') { pDepth += 1; val += c; i += 1; continue; }
            if (c === ')') { pDepth = Math.max(0, pDepth - 1); val += c; i += 1; continue; }
            if (c === '[') { bDepth += 1; val += c; i += 1; continue; }
            if (c === ']') { bDepth = Math.max(0, bDepth - 1); val += c; i += 1; continue; }
            if (c === '{') { cDepth += 1; val += c; i += 1; continue; }
            if (c === '}') { cDepth = Math.max(0, cDepth - 1); val += c; i += 1; continue; }
            if (/\s/.test(c) && pDepth === 0 && bDepth === 0 && cDepth === 0) break;
            val += c;
            i += 1;
        }
        attrs[key] = val.trim();
    }
    return attrs;
}

function convertTemplateSource(src, relPath) {
    // Escape literal `<%` if any exist in HTML
    let input = src.replace(/<%/g, '<%%');

    // Grovia brand lock cleanups on visible Sngine literals (preserving internal config/cookie keys)
    input = input
        .replace(/<meta\s+name="generator"\s+content="Sngine"\s*\/?>/gi, '<meta name="generator" content="Grovia">')
        .replace(/Powered by Sngine/gi, 'Powered by Grovia')
        .replace(/Get the official Sngine native apps for your website\./gi, 'Get the official Grovia native apps for your platform.')
        .replace(/Sngine Messenger/gi, 'Grovia Messenger')
        .replace(/Sngine Timeline/gi, 'Grovia Timeline')
        .replace(/https:\/\/zamblek\.com\/products\/sngine-messaging-apps/gi, '/get-app')
        .replace(/https:\/\/zamblek\.com\/products\/sngine\/changelog/gi, '/admincp/updates')
        .replace(/https:\/\/zamblek\.com\/products\/sngine/gi, '/admincp/updates')
        .replace(/cloud\.sngine\.com/gi, 'cdn.grovia.app')
        .replace(/Run background tasks for Sngine and your plugins\./gi, 'Run background tasks for Grovia and your plugins.')
        .replace(/X-Sngine-Cron-Key/gi, 'X-Grovia-Cron-Key')
        .replace(/\bsngine-cron\b/gi, 'grovia-cron')
        .replace(/Sngine's default cronjob key/gi, "Grovia's default cronjob key")
        .replace(/Keep Sngine, your themes and your plugins on their latest versions\./gi, 'Keep Grovia, your themes and your plugins on their latest versions.')
        .replace(/The Sngine files were updated to/gi, 'Grovia was updated to')
        .replace(/Requires Sngine/gi, 'Requires Grovia')
        .replace(/Installs after Sngine/gi, 'Installs after Grovia')
        .replace(/Turn registration\/login via other Sngine website On and Off/gi, 'Turn registration/login via external OAuth partner website On and Off')
        .replace(/Please enter your Sngine App Domain/gi, 'Please enter your Partner OAuth App Domain')
        .replace(/Sngine App (ID|Secret|Domain|Name|Icon)/gi, 'Partner OAuth App $1')
        .replace(/__\(\s*"Sngine"\s*\)/g, '__("Grovia OAuth")')
        .replace(/__\(\s*'Sngine'\s*\)/g, "__('Grovia OAuth')")
        .replace(/>Sngine</g, '>Grovia<')
        .replace(/>Sngine\s+\{/g, '>Grovia {')
        .replace(/Sngine\{(else|\/if)\}/g, 'Grovia{$1}')
        .replace(/<!--\s*sngine([^>]*)-->/gi, '<!-- grovia$1-->')
        .replace(/\{\$system\['system_url'\]\}\/content\/themes\/\{\$system\['theme'\]\}\/images\/landing\/caelus\/sngine-logo-dark\.png/gi, '/images/logo-dark.svg')
        .replace(/\{\$system\['system_url'\]\}\/content\/themes\/\{\$system\['theme'\]\}\/images\/landing\/caelus\/sngine-logo\.png/gi, '/images/logo.svg')
        .replace(/\{\$system\['system_url'\]\}\/content\/themes\/\{\$system\['theme'\]\}\/images\/apps\/sngine-(messenger|timeline)\.png/gi, '/images/pwa/icon-192.png')
        .replace(/\{\$system\['system_url'\]\}\/content\/themes\/\{\$system\['theme'\]\}\/images\/favicon\.png/gi, '/images/favicon.svg');

    let out = '';
    let i = 0;
    const foreachStack = [];
    const captureStack = [];
    let loopCounter = 0;

    while (i < input.length) {
        if (!isSmartyTagStart(input, i)) {
            out += input[i];
            i += 1;
            continue;
        }

        // Smarty comment {* ... *}
        if (input[i + 1] === '*') {
            const endComment = input.indexOf('*}', i + 2);
            if (endComment === -1) break;
            i = endComment + 2;
            continue;
        }

        const end = findTagEnd(input, i);
        if (end === -1) {
            out += input[i];
            i += 1;
            continue;
        }

        const rawTag = input.slice(i + 1, end).trim();
        i = end + 1;

        // {literal} ... {/literal}
        if (/^literal$/i.test(rawTag)) {
            const closeIdx = input.search(/\{\/literal\}/i);
            const closeFrom = input.slice(i).search(/\{\/literal\}/i);
            if (closeFrom !== -1) {
                out += input.slice(i, i + closeFrom);
                i += closeFrom + '{/literal}'.length;
            }
            continue;
        }
        if (/^\/literal$/i.test(rawTag) || /^\/?strip$/i.test(rawTag)) {
            continue;
        }

        // {if ...}
        if (/^if\s+/i.test(rawTag)) {
            const cond = convertExpr(rawTag.slice(3));
            out += `<% if (${cond}) { %>`;
            continue;
        }
        // {elseif ...} or {else if ...}
        if (/^elseif\s+/i.test(rawTag)) {
            const cond = convertExpr(rawTag.slice(7));
            out += `<% } else if (${cond}) { %>`;
            continue;
        }
        if (/^else\s+if\s+/i.test(rawTag)) {
            const cond = convertExpr(rawTag.replace(/^else\s+if\s+/i, ''));
            out += `<% } else if (${cond}) { %>`;
            continue;
        }
        // {else}
        if (/^else$/i.test(rawTag)) {
            out += '<% } else { %>';
            continue;
        }
        // {/if}
        if (/^\/if$/i.test(rawTag)) {
            out += '<% } %>';
            continue;
        }
        // {ldelim} / {rdelim}
        if (/^ldelim$/i.test(rawTag)) { out += '{'; continue; }
        if (/^rdelim$/i.test(rawTag)) { out += '}'; continue; }
        // {break}
        if (/^break$/i.test(rawTag)) { out += '<% break; %>'; continue; }
        // {while ...} / {/while}
        if (/^while\s+/i.test(rawTag)) {
            const cond = convertExpr(rawTag.slice(6));
            out += `<% while (${cond}) { %>`;
            continue;
        }
        if (/^\/while$/i.test(rawTag)) {
            out += '<% } %>';
            continue;
        }
        // {section name=... loop=...} / {/section}
        if (/^section\s+/i.test(rawTag)) {
            const attrs = parseTagAttributes(rawTag.slice(8));
            const sid = ++loopCounter;
            const secName = (attrs.name || `sec_${sid}`).replace(/^['"]|['"]$/g, '');
            const loopVal = convertExpr(attrs.loop || '0');
            out += `<% { const __secLen_${sid} = Array.isArray(${loopVal}) ? (${loopVal}).length : (Number(${loopVal}) || 0); for (let __secIdx_${sid} = 0; __secIdx_${sid} < __secLen_${sid}; __secIdx_${sid}++) { L.__sec_${secName} = __secIdx_${sid}; %>`;
            continue;
        }
        if (/^\/section$/i.test(rawTag)) {
            out += '<% } } %>';
            continue;
        }
        // {counter name=... assign=...}
        if (/^counter\b/i.test(rawTag)) {
            const attrs = parseTagAttributes(rawTag.slice(7));
            const cname = (attrs.name || 'default').replace(/^['"]|['"]$/g, '');
            const assignVar = attrs.assign ? attrs.assign.replace(/^['"\$]+|['"]+$/g, '') : null;
            const startVal = attrs.start !== undefined ? Number(attrs.start) : 1;
            const stepVal = attrs.skip !== undefined ? Number(attrs.skip) : 1;
            out += `<% L.__counters = L.__counters || {}; L.__counters[${JSON.stringify(cname)}] = (L.__counters[${JSON.stringify(cname)}] === undefined ? ${startVal} : L.__counters[${JSON.stringify(cname)}] + ${stepVal}); ${assignVar ? `L.${assignVar} = L.__counters[${JSON.stringify(cname)}];` : ''} %>`;
            if (!assignVar && attrs.print !== 'false') {
                out += `<%- L.__counters[${JSON.stringify(cname)}] %>`;
            }
            continue;
        }
        // {append var="x" value=...}
        if (/^append\s+/i.test(rawTag)) {
            const attrs = parseTagAttributes(rawTag.slice(7));
            const varName = (attrs.var || '').replace(/^['"\$]+|['"]+$/g, '');
            if (varName) {
                const valExpr = convertExpr(attrs.value !== undefined ? attrs.value : '""');
                out += `<% if (!Array.isArray(L.${varName})) L.${varName} = []; L.${varName}.push(${valExpr}); %>`;
            }
            continue;
        }

        // {foreach ...}
        if (/^foreach\s+/i.test(rawTag)) {
            const body = rawTag.slice(8).trim();
            loopCounter += 1;
            const lid = loopCounter;
            let iterExpr = '[]';
            let keyVar = null;
            let valVar = '_item';

            const modern = body.match(/^([\s\S]+?)\s+as\s+\$([a-zA-Z_][a-zA-Z0-9_]*)(?:\s*=>\s*\$([a-zA-Z_][a-zA-Z0-9_]*))?/i);
            if (modern) {
                iterExpr = convertExpr(modern[1]);
                if (modern[3]) {
                    keyVar = modern[2];
                    valVar = modern[3];
                } else {
                    valVar = modern[2];
                }
            } else {
                const attrs = parseTagAttributes(body);
                iterExpr = convertExpr(attrs.from || '[]');
                valVar = (attrs.item || '_item').replace(/^['"\$]+|['"]+$/g, '');
                keyVar = attrs.key ? attrs.key.replace(/^['"\$]+|['"]+$/g, '') : null;
            }

            foreachStack.push({ lid, valVar, keyVar, hasElse: false });
            out += `<% { const __entries_${lid} = _each(${iterExpr}); if (__entries_${lid}.length > 0) { for (let __idx_${lid} = 0; __idx_${lid} < __entries_${lid}.length; __idx_${lid}++) { const [__k_${lid}, __v_${lid}] = __entries_${lid}[__idx_${lid}]; L.${valVar} = __v_${lid}; ${keyVar ? `L.${keyVar} = __k_${lid};` : ''} L.__loop_${valVar} = { index: __idx_${lid}, iteration: __idx_${lid} + 1, first: __idx_${lid} === 0, last: __idx_${lid} === __entries_${lid}.length - 1, total: __entries_${lid}.length, key: __k_${lid} }; %>`;
            continue;
        }
        if (/^foreachelse$/i.test(rawTag)) {
            const top = foreachStack[foreachStack.length - 1];
            if (top) top.hasElse = true;
            out += '<% } } else { %>';
            continue;
        }
        if (/^\/foreach$/i.test(rawTag)) {
            const top = foreachStack.pop();
            if (top && top.hasElse) {
                out += '<% } } %>';
            } else {
                out += '<% } } } %>';
            }
            continue;
        }

        // {for $i=start to end [step[=]s]}
        if (/^for\s+/i.test(rawTag)) {
            const fm = rawTag.match(/^for\s+\$([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.+?)\s+to\s+(.+?)(?:\s+step(?:\s*=\s*|\s+)(.+))?$/i);
            if (fm) {
                const v = fm[1];
                const startE = convertExpr(fm[2]);
                const endE = convertExpr(fm[3]);
                const stepE = fm[4] ? convertExpr(fm[4]) : '1';
                const fid = ++loopCounter;
                out += `<% { const __fStep_${fid} = (Number(${stepE}) || 1); const __fEnd_${fid} = (Number(${endE}) || 0); for (L.${v} = Number(${startE}) || 0; __fStep_${fid} > 0 ? L.${v} <= __fEnd_${fid} : L.${v} >= __fEnd_${fid}; L.${v} += __fStep_${fid}) { %>`;
            } else {
                out += '<% { if (false) { %>';
            }
            continue;
        }
        if (/^\/for$/i.test(rawTag)) {
            out += '<% } } %>';
            continue;
        }

        // {capture assign="name"} ... {/capture}
        if (/^capture\b/i.test(rawTag)) {
            const attrs = parseTagAttributes(rawTag.slice(7));
            const capVar = (attrs.assign || attrs.name || '_captured').replace(/^['"\$]+|['"]+$/g, '');
            const cid = ++loopCounter;
            captureStack.push({ cid, capVar });
            out += `<% const __capPrev_${cid} = __append; let __capBuf_${cid} = ''; __append = (s) => { __capBuf_${cid} += (s ?? ''); }; %>`;
            continue;
        }
        if (/^\/capture$/i.test(rawTag)) {
            const cap = captureStack.pop();
            if (cap) {
                out += `<% __append = __capPrev_${cap.cid}; L.${cap.capVar} = __capBuf_${cap.cid}; if (L.smarty) { L.smarty.capture = L.smarty.capture || {}; L.smarty.capture[${JSON.stringify(cap.capVar)}] = __capBuf_${cap.cid}; } %>`;
            }
            continue;
        }

        // {assign var="x" value=...}
        if (/^assign\s+/i.test(rawTag)) {
            const attrs = parseTagAttributes(rawTag.slice(7));
            const varName = (attrs.var || '').replace(/^['"\$]+|['"]+$/g, '');
            if (varName) {
                const valExpr = convertExpr(attrs.value !== undefined ? attrs.value : '""');
                out += `<% L.${varName} = (${valExpr}); %>`;
            }
            continue;
        }

        // {include file='...' k=v ...}
        if (/^include\s+/i.test(rawTag)) {
            const attrs = parseTagAttributes(rawTag.slice(8));
            const fileExpr = convertExpr(attrs.file || "''");
            const propPairs = [];
            for (const [k, v] of Object.entries(attrs)) {
                if (k === 'file') continue;
                propPairs.push(`${JSON.stringify(k)}: (${convertExpr(v)})`);
            }
            const propsObj = propPairs.length ? `{ ${propPairs.join(', ')} }` : '{}';
            out += `<%- _inc(${fileExpr}, ${propsObj}) %>`;
            continue;
        }

        // {theme_assets entry='...'}
        if (/^theme_assets\b/i.test(rawTag)) {
            const attrs = parseTagAttributes(rawTag.slice(12));
            const entry = convertExpr(attrs.entry || "'app'");
            const theme = attrs.theme ? convertExpr(attrs.theme) : "'nova'";
            out += `<%- theme_assets(${entry}, ${theme}) %>`;
            continue;
        }

        // {hook name="..." area="..."}
        if (/^hook\b/i.test(rawTag)) {
            const attrs = parseTagAttributes(rawTag.slice(4));
            const name = convertExpr(attrs.name || "''");
            const area = attrs.area ? convertExpr(attrs.area) : "''";
            out += `<%- hook(${name}, ${area}) %>`;
            continue;
        }

        // Inline assignment: {$foo = expr} or {$foo['k'] = expr} or {$foo[] = expr} or {$foo++}
        const incMatch = rawTag.match(/^\$([a-zA-Z_][a-zA-Z0-9_]*)(\+\+|--)$/);
        if (incMatch) {
            out += `<% L.${incMatch[1]} = (Number(L.${incMatch[1]}) || 0) ${incMatch[2] === '++' ? '+ 1' : '- 1'}; %>`;
            continue;
        }
        const pushMatch = rawTag.match(/^\$([a-zA-Z_][a-zA-Z0-9_]*)\[\]\s*=\s*([\s\S]+)$/);
        if (pushMatch) {
            out += `<% if (!Array.isArray(L.${pushMatch[1]})) L.${pushMatch[1]} = []; L.${pushMatch[1]}.push(${convertExpr(pushMatch[2])}); %>`;
            continue;
        }
        const assignMatch = rawTag.match(/^\$([a-zA-Z_][a-zA-Z0-9_]*)\s*=(?!=)\s*([\s\S]+)$/);
        if (assignMatch) {
            out += `<% L.${assignMatch[1]} = (${convertExpr(assignMatch[2])}); %>`;
            continue;
        }
        // Nested indexed/property assignment: {$_post['media']['vidoe_id'] = expr}
        if (rawTag.startsWith('$')) {
            // Find top-level single `=` (not ==, !=, <=, >=, =>)
            let eqIdx = -1;
            let q = null, pd = 0, bd = 0;
            for (let k = 0; k < rawTag.length; k += 1) {
                const c = rawTag[k];
                if (q) { if (c === '\\') { k += 1; continue; } if (c === q) q = null; continue; }
                if (c === '"' || c === "'") { q = c; continue; }
                if (c === '(') pd += 1;
                else if (c === ')') pd = Math.max(0, pd - 1);
                else if (c === '[') bd += 1;
                else if (c === ']') bd = Math.max(0, bd - 1);
                else if (c === '=' && pd === 0 && bd === 0) {
                    const prev = rawTag[k - 1];
                    const next = rawTag[k + 1];
                    if (prev !== '=' && prev !== '!' && prev !== '<' && prev !== '>' && next !== '=' && next !== '>') {
                        eqIdx = k;
                        break;
                    }
                }
            }
            if (eqIdx > 1) {
                const lhs = rawTag.slice(0, eqIdx).trim();
                const rhs = rawTag.slice(eqIdx + 1).trim();
                const keys = parseAssignPath(lhs);
                if (keys && keys.length >= 2) {
                    out += `<% _setPath(L, [${keys.join(', ')}], (${convertExpr(rhs)})); %>`;
                    continue;
                }
            }
        }

        // Output expression: {$var}, {__("...")}, {print_money(...)}
        const exprJs = convertExpr(rawTag);
        out += `<%- (${exprJs}) ?? '' %>`;
    }

    // Normalize `<%- (L.system?.["system_uploads"]) ?? '' %>/<%- (EXPR) ?? '' %>` to `_mediaUrl(...)` so R2 HTTPS URLs and leading-slash local paths work cleanly
    out = out.replace(
        /<%-\s*\(L\.system\?\.\["system_uploads"\]\)\s*\?\?\s*''\s*%>\s*\/\s*<%-\s*\(([^%\n]+)\)\s*\?\?\s*''\s*%>/g,
        '<%- _mediaUrl(L.system?.["system_uploads"], ($1)) %>'
    );

    // Quote unquoted MongoDB ObjectId EJS interpolations inside JSON `data-options='...'` (MySQL used numeric IDs; MongoDB uses 24-hex ObjectId strings)
    out = out.replace(/"([a-zA-Z0-9_]*id)":\s*(<%-(?:(?!%>).)+%>)(?=\s*[,}])/g, '"$1": "$2"');
    if (relPath === '__period.tpl') {
        out = out.trim();
    }

    // Post-process Grovia enhancements into head/header/js shells
    const XHR_CSRF_SNIPPET = '<script>(function(){var t=<%- JSON.stringify(L.csrfToken || "") %>;window.__GROVIA_CSRF__=t;if(!t)return;var oOpen=XMLHttpRequest.prototype.open,oSet=XMLHttpRequest.prototype.setRequestHeader,oSend=XMLHttpRequest.prototype.send;XMLHttpRequest.prototype.open=function(m,u){this.__gm=m;this.__gu=u;this.__ghCsrf=false;return oOpen.apply(this,arguments);};XMLHttpRequest.prototype.setRequestHeader=function(k,v){if(String(k||"").toLowerCase()==="x-csrf-token"){if(this.__ghCsrf)return;this.__ghCsrf=true;}return oSet.apply(this,arguments);};XMLHttpRequest.prototype.send=function(){try{if(!this.__ghCsrf&&this.__gm&&!/^(GET|HEAD|OPTIONS)$/i.test(this.__gm)&&(!this.__gu||this.__gu.indexOf("http")!==0||this.__gu.indexOf(location.origin)===0)){this.setRequestHeader("X-CSRF-Token",t);}}catch(e){}return oSend.apply(this,arguments);};})();</script>';
    const SELECT_CONTRAST_STYLE = '<style>select,select option,select optgroup{background-color:var(--color-base-100,#ffffff);color:var(--color-base-content,#18181b);} .dropdown-menu{background-color:var(--color-base-100,#ffffff);color:var(--color-base-content,#18181b);}</style>';
    if (relPath === '_head.tpl') {
        out = out
            .replace('<link rel="manifest" href="<%- (L.system?.["system_url"]) ?? \'\' %>/manifest.php">', '')
            .replace(
                '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
                '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">\n    <meta name="csrf-token" content="<%- L.csrfToken || \'\' %>">\n    <meta name="current-user-id" content="<%- L.user?._data?.user_id || \'\' %>">\n    <meta name="theme-color" id="pwaThemeColorMeta" content="<%- L.system?.theme_mode_night ? \'#0f0f10\' : \'#ffffff\' %>">\n    <meta name="mobile-web-app-capable" content="yes">\n    <meta name="apple-mobile-web-app-capable" content="yes">\n    <meta name="apple-mobile-web-app-title" content="Grovia">\n    <link rel="manifest" href="/manifest.webmanifest">\n    <link rel="apple-touch-icon" href="/images/pwa/apple-touch-icon.png">\n    ' + SELECT_CONTRAST_STYLE + '\n    ' + XHR_CSRF_SNIPPET
            );
    }
    if (relPath === '_admin_head.tpl') {
        out = out.replace(
            '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
            '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n    <meta name="csrf-token" content="<%- L.csrfToken || \'\' %>">\n    ' + SELECT_CONTRAST_STYLE + '\n    ' + XHR_CSRF_SNIPPET
        );
    }
    if (relPath === 'index.newsfeed.tpl') {
        out = out
            .replace(
                '<% if (L.stories?.["mine"]?.["preview"]) { %>\n                        <img class="absolute inset-0 size-full object-cover" src="<%- (L.stories?.["mine"]?.["preview"]) ?? \'\' %>" alt="" loading="lazy">\n                      <% } %>',
                '<% if (L.stories?.["mine"]?.["preview"]) { %>\n                        <img class="absolute inset-0 size-full object-cover" src="<%- (L.stories?.["mine"]?.["preview"]) ?? \'\' %>" alt="" loading="lazy">\n                      <% } else if (L.stories?.["mine"]?.["video_preview"]) { %>\n                        <video class="pointer-events-none absolute inset-0 size-full object-cover" src="<%- (L.stories?.["mine"]?.["video_preview"]) ?? \'\' %>#t=0.1" muted playsinline preload="metadata" data-grovia-preload-ok="1"></video>\n                      <% } %>'
            )
            .replace(
                '<% if (L._story?.["preview"]) { %>\n                        <img class="absolute inset-0 size-full object-cover transition duration-300 group-hover/card:scale-105 group-data-[seen=true]/card:opacity-75" src="<%- (L._story?.["preview"]) ?? \'\' %>" alt="" loading="lazy">\n                      <% } %>',
                '<% if (L._story?.["preview"]) { %>\n                        <img class="absolute inset-0 size-full object-cover transition duration-300 group-hover/card:scale-105 group-data-[seen=true]/card:opacity-75" src="<%- (L._story?.["preview"]) ?? \'\' %>" alt="" loading="lazy">\n                      <% } else if (L._story?.["video_preview"]) { %>\n                        <video class="pointer-events-none absolute inset-0 size-full object-cover transition duration-300 group-hover/card:scale-105 group-data-[seen=true]/card:opacity-75" src="<%- (L._story?.["video_preview"]) ?? \'\' %>#t=0.1" muted playsinline preload="metadata" data-grovia-preload-ok="1"></video>\n                      <% } %>'
            );
    }
    if (relPath === '_header.topbar.tpl') {
        out = '<div class="pwa-status-bar-shield" style="position:fixed;top:0;left:0;right:0;height:env(safe-area-inset-top,0px);background:var(--color-base-100,#ffffff);z-index:2150;pointer-events:none;" aria-hidden="true"></div>\n' + out;
    }
    if (relPath === '__auth_card.tpl') {
        out = out
            .replace(
                '<div class="relative z-1 flex items-center justify-center rounded-xl border border-primary/20 bg-base-100 p-2">',
                '<a href="<%- (L.system?.["system_url"]) ?? \'/\' %>" class="relative z-1 flex items-center justify-center rounded-xl border border-primary/20 bg-base-100 px-3 py-2" aria-label="<%- (__(L.system?.["system_title"])) ?? \'\' %>">'
            )
            .replace(
                'class="size-8 object-contain"',
                'class="h-8 w-auto max-w-36 object-contain"'
            )
            .replace(
                'alt="<%- (__(L.system?.["system_title"])) ?? \'\' %>">\n      </div>',
                'alt="<%- (__(L.system?.["system_title"])) ?? \'\' %>">\n      </a>'
            );
    }
    if (relPath === '_js_files.tpl') {
        out += '\n<!-- Grovia Platform Bridge (CSRF, Pusher, WebRTC, PWA, EN/FR, Geo) -->\n'
            + '<script>\n'
            + 'window.__GROVIA_CSRF__ = <%- JSON.stringify(L.csrfToken || "") %>;\n'
            + 'window.__PUSHER_CONFIG__ = <%- JSON.stringify(L.pusherPublicConfig || { enabled: false }) %>;\n'
            + 'window.__GROVIA_LANG__ = <%- JSON.stringify(L.viewerLang || "en") %>;\n'
            + 'window.__GROVIA_CURRENCY__ = <%- JSON.stringify(L.viewerCurrency || "NGN") %>;\n'
            + '</script>\n'
            + '<% if (L.pusherPublicConfig && L.pusherPublicConfig.enabled) { %><script src="https://js.pusher.com/8.2.0/pusher.min.js" defer></script><% } %>\n'
            + '<script src="/js/grovia-nova-bridge.js" defer></script>\n';
    }

    return out;
}

function walkTpl(dir, base, list = []) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walkTpl(full, base, list);
        else if (e.name.endsWith('.tpl')) list.push(path.relative(base, full).replace(/\\/g, '/'));
    }
    return list;
}

function main() {
    fs.mkdirSync(OUT_ROOT, { recursive: true });
    const tpls = walkTpl(TPL_ROOT, TPL_ROOT).sort();
    let okCount = 0;
    const compileErrors = [];

    const PRESERVE_CUSTOM_TPLS = new Set([
        'admin.affiliates.tpl',
        'admin.points.tpl',
        'admin.ads.tpl',
    ]);

    for (const rel of tpls) {
        const outRel = rel.replace(/\.tpl$/i, '.ejs');
        const outAbs = path.join(OUT_ROOT, outRel);
        if (PRESERVE_CUSTOM_TPLS.has(rel) && fs.existsSync(outAbs)) {
            try {
                ejs.compile(fs.readFileSync(outAbs, 'utf8'), { filename: outAbs, async: false });
                okCount += 1;
            } catch (err) {
                compileErrors.push({ file: outRel, error: err.message.split('\n').slice(0, 4).join(' | ') });
            }
            continue;
        }
        const src = fs.readFileSync(path.join(TPL_ROOT, rel), 'utf8');
        const ejsCode = convertTemplateSource(src, rel);
        fs.mkdirSync(path.dirname(outAbs), { recursive: true });
        fs.writeFileSync(outAbs, ejsCode, 'utf8');

        try {
            ejs.compile(ejsCode, { filename: outAbs, async: false });
            okCount += 1;
        } catch (err) {
            compileErrors.push({ file: outRel, error: err.message.split('\n').slice(0, 4).join(' | ') });
        }
    }

    // Update manifest for migrated templates
    if (fs.existsSync(MANIFEST_PATH)) {
        const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
        const errSet = new Set(compileErrors.map((e) => e.file));
        for (const item of manifest.files) {
            if (item.source.startsWith('content/themes/nova/templates/') && item.source.endsWith('.tpl')) {
                const rel = item.source.slice('content/themes/nova/templates/'.length).replace(/\.tpl$/i, '.ejs');
                if (!errSet.has(rel) && fs.existsSync(path.join(OUT_ROOT, rel))) {
                    item.status = 'migrated';
                }
            }
        }
        fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2));
    }

    console.log(`[Smarty->EJS] Converted ${tpls.length} templates: ${okCount} compiled cleanly, ${compileErrors.length} errors.`);
    if (compileErrors.length) {
        console.log('Sample errors:');
        compileErrors.slice(0, 25).forEach((e) => console.log(` - ${e.file}: ${e.error}`));
        process.exit(1);
    }
}

main();
