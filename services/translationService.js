const { normalizeLanguage, resolveLanguageMeta } = require('../config/i18n');

const memCache = new Map();
const MAX_CACHE_ENTRIES = 1500;

const LANG_RULES = [
    { code: 'ar', script: /[\u0600-\u06FF]/ },
    { code: 'ru', script: /[\u0400-\u04FF]/ },
    { code: 'zh', script: /[\u4E00-\u9FFF]/ },
    { code: 'ja', script: /[\u3040-\u30FF]/ },
    { code: 'ko', script: /[\uAC00-\uD7AF]/ },
    { code: 'hi', script: /[\u0900-\u097F]/ },
    { code: 'bn', script: /[\u0980-\u09FF]/ },
    { code: 'el', script: /[\u0370-\u03FF]/ },
    { code: 'fr', re: /\b(bonjour|salut|bonsoir|merci|beaucoup|comment|allez|vous|nous|avec|pour|dans|cette|sont|suis|etre|être|avoir|maison|ami|amis|demain|aujourd'hui|maintenant|toujours|très|bien|faire|fait|quel|quelle|qui|que|quoi|où|est-ce|parce|francais|français|événement|bienvenue|bonne|journée|publication|partager|nouvelle|ça|c'est|j'ai)\b|[àâçéèêëîïôùûüÿœæ]/i },
    { code: 'es', re: /\b(hola|gracias|buenos|buenas|días|tardes|noches|cómo|como|estás|estas|amigo|amigos|para|pero|porque|cuando|donde|dónde|qué|quién|nosotros|ustedes|también|siempre|muy|hacer|tengo|tiene|vamos)\b|[¿¡ñáéíóú]/i },
    { code: 'pt', re: /\b(olá|ola|obrigado|obrigada|bom|boa|tarde|noite|como|você|voce|vocês|nós|para|com|isso|está|estou|muito|também|sempre|fazer|tenho|nosso|amigos)\b|[ãõç]/i },
    { code: 'de', re: /\b(hallo|guten|morgen|abend|danke|bitte|wie|geht|ihnen|dir|wir|ihr|mit|für|und|nicht|auch|sehr|heute|morgen|freund|freunde|machen|haben)\b|[äöüß]/i },
    { code: 'it', re: /\b(ciao|grazie|buongiorno|buonasera|come|stai|state|molto|anche|sempre|questo|questa|sono|siamo|avere|fare|amici|oggi|domani|perché)\b/i },
    { code: 'tr', re: /\b(merhaba|teşekkür|tesekkur|nasılsın|nasilsin|güzel|iyi|günler|evet|hayır|için|ama|çok|bugün|yarın|arkadaş)\b|[ğışçöü]/i },
    { code: 'nl', re: /\b(hallo|bedankt|dank|goedemorgen|hoe|gaat|het|met|jou|wij|voor|niet|ook|zeer|vandaag|morgen|vrienden)\b/i },
    { code: 'sw', re: /\b(habari|asante|karibu|rafiki|mzuri|sana|leo|kesho|ndiyo|hapana|tafadhali|shikamoo|mambo|poa|kweli)\b/i },
    { code: 'yo', re: /\b(bawo|ẹnlẹ|ekaro|ekaasan|ekaale|ese|ore|dara|pupo|oni|ola|jowo|kilode)\b|[ẹọṣ]/i },
    { code: 'en', re: /\b(the|and|for|with|this|that|from|you|your|are|was|were|have|has|had|will|would|could|should|what|where|when|how|hello|hey|hi|thanks|thank|please|friend|friends|today|tomorrow|great|good|nice|awesome|looking|sharing|meeting|community|welcome|let|lets|let's|can|need|want|about|just|here|there|our|team|work|group|live|post)\b/i },
];

function stripNonLinguisticText(text) {
    return String(text || '')
        .replace(/:sticker-\d+:/gi, ' ')
        .replace(/<[^>]*>/g, ' ')
        .replace(/https?:\/\/\S+/gi, ' ')
        .replace(/[@#][\w.-]+/g, ' ')
        .replace(/[\d\s.,!?'"()[\]{}<>/\\|+=_*^%$~`-]+/g, ' ')
        .replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}]/gu, ' ')
        .trim();
}

function heuristicDetectLang(text) {
    const clean = stripNonLinguisticText(text);
    if (!clean || clean.length < 2) return null;
    for (const rule of LANG_RULES) {
        if (rule.script && rule.script.test(clean)) return rule.code;
    }
    let bestCode = null;
    let bestHits = 0;
    for (const rule of LANG_RULES) {
        if (!rule.re) continue;
        const matches = clean.match(new RegExp(rule.re.source, 'gi'));
        const count = matches ? matches.length : 0;
        if (count > bestHits) {
            bestHits = count;
            bestCode = rule.code;
        }
    }
    return bestCode;
}

function shouldShowMessageTranslator(messageDoc, rawText, viewerLang = 'en') {
    const clean = stripNonLinguisticText(rawText);
    if (!clean || clean.length < 3) return false;
    const viewerMeta = resolveLanguageMeta(viewerLang);
    const viewerShort = String(viewerMeta.short || viewerLang || 'en').toLowerCase().slice(0, 2);

    const heuristicLang = heuristicDetectLang(clean);
    const storedLang = String(messageDoc?.detectedLang || '').trim().toLowerCase().slice(0, 2);

    // Prefer explicit non-default stored detection (e.g. Google 'sl=auto' detected 'es', 'fr', 'ar', 'sw') or strong heuristic detection
    let msgLang = '';
    if (heuristicLang && heuristicLang !== viewerShort) {
        msgLang = heuristicLang;
    } else if (storedLang && storedLang.length === 2 && storedLang !== viewerShort && (!heuristicLang || heuristicLang !== viewerShort)) {
        msgLang = storedLang;
    } else if (heuristicLang) {
        msgLang = heuristicLang;
    } else if (storedLang && storedLang.length === 2) {
        msgLang = storedLang;
    }

    if (msgLang) {
        return msgLang !== viewerShort;
    }
    // Unrecognized multi-word non-viewer text: allow one-tap translation check (Google returns `same: true` if identical)
    const words = clean.split(/\s+/).filter((w) => w.length >= 2);
    return words.length >= 2;
}

function getAttributionLabel(sourceLang, targetLang) {
    const src = normalizeLanguage(sourceLang);
    const tgt = normalizeLanguage(targetLang);
    if (src === tgt) return '';
    if (tgt === 'fr') {
        return src === 'en' ? 'Traduit de l’anglais' : 'Traduit automatiquement';
    }
    return src === 'fr' ? 'Translated from French' : 'Translated from English';
}

function setCache(key, value) {
    if (memCache.size >= MAX_CACHE_ENTRIES) {
        const firstKey = memCache.keys().next().value;
        if (firstKey) memCache.delete(firstKey);
    }
    memCache.set(key, value);
}

/**
 * Translate text using Google Translate endpoint (`translate.googleapis.com/translate_a/single`)
 * with language detection, in-memory LRU caching, and graceful offline handling.
 */
async function translateWithGoogle(text, targetLang = 'en') {
    const input = String(text || '').trim();
    const meta = resolveLanguageMeta(targetLang);
    const target = meta.google || 'en';
    const targetShort = meta.short || 'en';
    if (!input || input.length < 2) {
        return { text: input, translated: false, sourceLang: targetShort, targetLang: targetShort, label: '' };
    }
    // Skip URLs/pure handles/numbers
    if (/^(https?:\/\/\S+|[@#\d\s.,!?-]+)$/i.test(input)) {
        return { text: input, translated: false, sourceLang: targetShort, targetLang: targetShort, label: '' };
    }

    const cacheKey = `${target}::${input}`;
    if (memCache.has(cacheKey)) {
        return memCache.get(cacheKey);
    }

    try {
        const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(target)}&dt=t&q=${encodeURIComponent(input.slice(0, 2500))}`;
        const res = await fetch(url, {
            method: 'GET',
            headers: { 'User-Agent': 'Mozilla/5.0' },
            signal: AbortSignal.timeout(4500),
        });
        if (res.ok) {
            const data = await res.json();
            const translatedParts = Array.isArray(data?.[0])
                ? data[0].map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : '')).join('')
                : '';
            const rawDetected = String(data?.[2] || '').toLowerCase();
            const srcLang = rawDetected.split('-')[0] || '';
            const cleanOut = translatedParts.trim();

            if (
                cleanOut
                && cleanOut.toLowerCase() !== input.toLowerCase()
                && (!srcLang || srcLang !== targetShort)
            ) {
                const result = {
                    text: cleanOut,
                    translated: true,
                    sourceLang: srcLang || 'auto',
                    targetLang: targetShort,
                    label: getAttributionLabel(srcLang || 'en', targetShort),
                };
                setCache(cacheKey, result);
                return result;
            }
            const same = {
                text: input,
                translated: false,
                sourceLang: srcLang || targetShort,
                targetLang: targetShort,
                label: '',
            };
            setCache(cacheKey, same);
            return same;
        }
    } catch {
        // Offline or network timeout -> graceful non-blocking fallback
    }

    const guessed = heuristicDetectLang(input);
    const out = {
        text: input,
        translated: false,
        sourceLang: guessed || targetShort,
        targetLang: targetShort,
        label: '',
    };
    setCache(cacheKey, out);
    return out;
}

/**
 * Translate text into both EN and FR for real-time persistence (Posts, Comments, Messages)
 * so concurrent English and French viewers immediately see translated content without delays.
 */
async function translateBiDirectional(text, persistedDoc = null) {
    const clean = String(text || '').trim();
    if (!clean) return { detectedLang: '', translations: { en: '', fr: '' } };

    const existingDetected = persistedDoc?.detectedLang || '';
    const existingEn = persistedDoc?.translations?.en || '';
    const existingFr = persistedDoc?.translations?.fr || '';
    if (existingDetected && existingEn && existingFr) {
        return {
            detectedLang: existingDetected,
            translations: { en: existingEn, fr: existingFr },
        };
    }

    const [resEn, resFr] = await Promise.all([
        translateWithGoogle(clean, 'en'),
        translateWithGoogle(clean, 'fr'),
    ]);

    const rawCandidate = (resEn.translated && resEn.sourceLang && resEn.sourceLang !== 'auto')
        ? resEn.sourceLang
        : ((resFr.translated && resFr.sourceLang && resFr.sourceLang !== 'auto')
            ? resFr.sourceLang
            : (heuristicDetectLang(clean) || resEn.sourceLang || 'en'));
    const detectedLang = String(rawCandidate || 'en').toLowerCase().split(/[-_]/)[0].slice(0, 2) || 'en';
    const translations = {};
    if (detectedLang === 'en' || resEn.translated) translations.en = resEn.text || clean;
    if (detectedLang === 'fr' || resFr.translated) translations.fr = resFr.text || clean;
    return {
        detectedLang,
        translations,
    };
}

/**
 * Resolve localized text + attribution info for a single persisted document (`Post`, `Comment`, `Message`).
 */
async function resolveTextForViewer(doc, fieldName, viewerLang = 'en', { persistModel = null } = {}) {
    const target = normalizeLanguage(viewerLang);
    const original = String(doc?.[fieldName] || '').trim();
    if (!original) {
        return {
            displayText: original,
            originalText: original,
            isTranslated: false,
            sourceLang: target,
            label: '',
        };
    }

    const cachedSrc = doc?.detectedLang ? normalizeLanguage(doc.detectedLang) : '';
    const cachedTrans = doc?.translations?.[target] || '';

    if (cachedSrc && cachedTrans && (cachedSrc === target || cachedTrans.toLowerCase() !== original.toLowerCase())) {
        const isTranslated = cachedSrc !== target && cachedTrans.toLowerCase() !== original.toLowerCase();
        return {
            displayText: isTranslated ? cachedTrans : original,
            originalText: original,
            isTranslated,
            sourceLang: cachedSrc,
            label: isTranslated ? getAttributionLabel(cachedSrc, target) : '',
        };
    }

    const live = await translateWithGoogle(original, target);
    const detected = normalizeLanguage(live.sourceLang || heuristicDetectLang(original) || target);
    if (persistModel && doc?._id && (fieldName === 'content' || fieldName === 'body')) {
        const patch = {
            detectedLang: detected,
        };
        if (live.translated || detected === target) {
            patch[`translations.${target}`] = live.text || original;
        }
        if (detected !== target) {
            patch[`translations.${detected}`] = original;
        }
        persistModel.updateOne({ _id: doc._id }, { $set: patch }).catch(() => {});
    }
    return {
        displayText: live.translated ? live.text : original,
        originalText: original,
        isTranslated: live.translated,
        sourceLang: detected,
        label: live.label || '',
    };
}

module.exports = {
    heuristicDetectLang,
    shouldShowMessageTranslator,
    getAttributionLabel,
    translateWithGoogle,
    translateBiDirectional,
    resolveTextForViewer,
};
