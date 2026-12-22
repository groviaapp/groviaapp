'use strict';

const AI_PROVIDER_DEFS = {
    openai: {
        id: 'openai',
        title: 'OpenAI',
        text: true,
        image: true,
        fetch: true,
        keys: 'https://platform.openai.com/api-keys',
        envKey: 'OPENAI_API_KEY',
        presets: {
            text: {
                'gpt-4o-mini': 'GPT-4o mini (Fast & affordable)',
                'gpt-4o': 'GPT-4o (Flagship)',
                'gpt-4.1-mini': 'GPT-4.1 mini',
                'gpt-4.1': 'GPT-4.1',
            },
            image: {
                'gpt-image-1': 'GPT Image 1',
                'dall-e-3': 'DALL·E 3',
            },
        },
        defaults: { text: 'gpt-4o-mini', image: 'gpt-image-1' },
    },
    gemini: {
        id: 'gemini',
        title: 'Google Gemini',
        text: true,
        image: true,
        fetch: true,
        keys: 'https://aistudio.google.com/apikey',
        envKey: 'GEMINI_API_KEY',
        presets: {
            text: {
                'gemini-2.5-flash': 'Gemini 2.5 Flash',
                'gemini-2.5-flash-lite': 'Gemini 2.5 Flash Lite',
                'gemini-2.5-pro': 'Gemini 2.5 Pro',
                'gemini-3.5-flash': 'Gemini 3.5 Flash',
                'gemini-3.5-flash-lite': 'Gemini 3.5 Flash Lite',
                'gemini-2.0-flash': 'Gemini 2.0 Flash',
            },
            image: {
                'gemini-2.5-flash-image': 'Gemini 2.5 Flash Image',
                'gemini-3.1-flash-image': 'Gemini 3.1 Flash Image',
                'gemini-3-pro-image': 'Gemini 3 Pro Image',
                'imagen-3.0-generate-002': 'Imagen 3',
            },
        },
        defaults: { text: 'gemini-2.5-flash', image: 'gemini-2.5-flash-image' },
    },
    anthropic: {
        id: 'anthropic',
        title: 'Anthropic Claude',
        text: true,
        image: false,
        fetch: false,
        keys: 'https://console.anthropic.com/settings/keys',
        envKey: 'ANTHROPIC_API_KEY',
        presets: {
            text: {
                'claude-3-5-haiku-latest': 'Claude 3.5 Haiku',
                'claude-3-7-sonnet-latest': 'Claude 3.7 Sonnet',
                'claude-sonnet-4-0': 'Claude Sonnet 4',
            },
        },
        defaults: { text: 'claude-3-5-haiku-latest' },
    },
    deepseek: {
        id: 'deepseek',
        title: 'DeepSeek',
        text: true,
        image: false,
        fetch: false,
        keys: 'https://platform.deepseek.com/api_keys',
        envKey: 'DEEPSEEK_API_KEY',
        presets: {
            text: {
                'deepseek-chat': 'DeepSeek Chat (V3)',
                'deepseek-reasoner': 'DeepSeek Reasoner (R1)',
            },
        },
        defaults: { text: 'deepseek-chat' },
    },
    xai: {
        id: 'xai',
        title: 'xAI (Grok)',
        text: true,
        image: true,
        fetch: false,
        keys: 'https://console.x.ai/',
        envKey: 'XAI_API_KEY',
        presets: {
            text: {
                'grok-3-mini': 'Grok 3 mini',
                'grok-3': 'Grok 3',
            },
            image: {
                'grok-2-image': 'Grok 2 Image',
            },
        },
        defaults: { text: 'grok-3-mini', image: 'grok-2-image' },
    },
    openrouter: {
        id: 'openrouter',
        title: 'OpenRouter',
        text: true,
        image: false,
        fetch: false,
        keys: 'https://openrouter.ai/keys',
        envKey: 'OPENROUTER_API_KEY',
        presets: {
            text: {
                'openai/gpt-4o-mini': 'OpenAI GPT-4o mini',
                'anthropic/claude-3.5-haiku': 'Claude 3.5 Haiku',
                'google/gemini-2.0-flash-001': 'Gemini 2.0 Flash',
                'meta-llama/llama-3.3-70b-instruct': 'Llama 3.3 70B',
            },
        },
        defaults: { text: 'openai/gpt-4o-mini' },
    },
    replicate: {
        id: 'replicate',
        title: 'Replicate',
        text: false,
        image: true,
        fetch: false,
        keys: 'https://replicate.com/account/api-tokens',
        envKey: 'REPLICATE_API_TOKEN',
        presets: {
            image: {
                'black-forest-labs/flux-schnell': 'FLUX Schnell (Fast)',
                'black-forest-labs/flux-dev': 'FLUX Dev',
                'stability-ai/sdxl': 'Stable Diffusion XL',
            },
        },
        defaults: { image: 'black-forest-labs/flux-schnell' },
    },
};

function maskApiKey(key) {
    const s = String(key || '').trim();
    if (!s) return '';
    if (s.length <= 10) return '••••••••';
    return `${s.slice(0, 4)}••••••${s.slice(-4)}`;
}

function normalizeModelId(providerId, rawModel) {
    let m = String(rawModel || '').trim();
    if (!m) return '';
    if (providerId === 'gemini') {
        m = m.replace(/^models\//i, '');
        if (/\s/.test(m)) {
            m = m.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9.\-_]/g, '');
        }
    }
    return m;
}

function getProviderConfig(sng = {}, providerId) {
    const def = AI_PROVIDER_DEFS[providerId];
    if (!def) return null;
    const savedMap = sng.ai_providers && typeof sng.ai_providers === 'object' ? sng.ai_providers : {};
    const saved = savedMap[providerId] && typeof savedMap[providerId] === 'object' ? savedMap[providerId] : {};
    const legacyKey = providerId === 'openai' ? (sng.openai_api_key || sng.chatgpt_api_key || '') : '';
    const rawKey = String(saved.api_key || legacyKey || process.env[def.envKey] || '').trim();
    const textModel = def.text ? normalizeModelId(providerId, saved.text_model || def.defaults.text || '') : '';
    const imageModel = def.image ? normalizeModelId(providerId, saved.image_model || def.defaults.image || '') : '';
    return {
        ...def,
        apiKey: rawKey,
        enabled: Boolean(rawKey),
        masked: maskApiKey(rawKey),
        textModel,
        imageModel,
        fetchedTextModels: saved.fetched_text || null,
        fetchedImageModels: saved.fetched_image || null,
    };
}

function buildAiProvidersTemplateData(sng = {}) {
    const out = {};
    for (const id of Object.keys(AI_PROVIDER_DEFS)) {
        const cfg = getProviderConfig(sng, id);
        const types = {};
        if (cfg.text) {
            const presets = cfg.presets.text || {};
            types.text = {
                model: cfg.textModel,
                known: Boolean(presets[cfg.textModel] || (cfg.fetchedTextModels && cfg.fetchedTextModels[cfg.textModel])),
                presets,
                fetched: cfg.fetchedTextModels || null,
            };
        }
        if (cfg.image) {
            const presets = cfg.presets.image || {};
            types.image = {
                model: cfg.imageModel,
                known: Boolean(presets[cfg.imageModel] || (cfg.fetchedImageModels && cfg.fetchedImageModels[cfg.imageModel])),
                presets,
                fetched: cfg.fetchedImageModels || null,
            };
        }
        out[id] = {
            id: cfg.id,
            title: cfg.title,
            text: cfg.text,
            image: cfg.image,
            keys: cfg.keys,
            fetch: cfg.fetch,
            enabled: cfg.enabled,
            masked: cfg.masked,
            types,
        };
    }
    return out;
}

function parseImageSize(raw) {
    const s = String(raw || '1024x1024').toLowerCase().trim();
    if (s === '1024x1536') return { width: 1024, height: 1536, sizeParam: '1024x1536', aspect: '2:3' };
    if (s === '1536x1024') return { width: 1536, height: 1024, sizeParam: '1536x1024', aspect: '3:2' };
    return { width: 1024, height: 1024, sizeParam: '1024x1024', aspect: '1:1' };
}

function cleanAiHyphens(text) {
    let s = String(text || '');
    if (!s) return s;
    // Replace em-dashes and en-dashes used as separators in prose with commas
    s = s.replace(/\s*[—–]\s*/g, ', ');
    // Replace spaced hyphens in mid-sentence prose (preserve newlines and leading list bullets)
    s = s.replace(/([^\n\s])[ \t]+-[ \t]+(?=\S)/g, '$1, ');
    // Normalize accidental double punctuation or space before punctuation
    s = s.replace(/,\s*,+/g, ',');
    s = s.replace(/([.!?])\s*,+/g, '$1');
    s = s.replace(/,\s*([.!?])/g, '$1');
    s = s.replace(/[ \t]+([,.;!?])/g, '$1');
    s = s.replace(/[ \t]{2,}/g, ' ');
    return s.trim();
}

function buildWordLimitInstruction(maxWords) {
    const n = Math.floor(Number(maxWords) || 0);
    if (n <= 0) return '';
    return `\n\nImportant: Keep your response strictly within ${n} words (aim for about ${Math.max(10, Math.round(n * 0.9))} words and do not exceed ${n} words).`;
}

function enforceMaxWords(text, maxWords) {
    const clean = cleanAiHyphens(text);
    const limit = Math.floor(Number(maxWords) || 0);
    if (!clean || limit <= 0) return clean;
    const words = clean.split(/\s+/);
    if (words.length <= limit) return clean;
    const sliced = words.slice(0, limit).join(' ').replace(/[,;:\s]+$/, '');
    // Prefer ending cleanly at the last sentence boundary if within the last 30% of the slice
    const lastEnd = Math.max(sliced.lastIndexOf('.'), sliced.lastIndexOf('!'), sliced.lastIndexOf('?'));
    if (lastEnd > Math.floor(sliced.length * 0.7)) {
        return sliced.slice(0, lastEnd + 1).trim();
    }
    return sliced;
}

const NO_HYPHENS_RULE = ' Do not use unnecessary hyphens, em dashes, or en dashes. Write naturally using commas and periods.';

async function callOpenAiCompatText({ url, apiKey, model, prompt, maxWords, isBlog, jsonMode = false, extraHeaders = {} }) {
    const wordLimit = jsonMode ? 0 : Math.floor(Number(maxWords) || 0);
    const maxTokens = jsonMode
        ? 4096
        : (wordLimit > 0
            ? Math.max(40, Math.min(2400, Math.round(wordLimit * 2.0) + (isBlog ? 120 : 40)))
            : (isBlog ? 1600 : 2048));
    const sysPrompt = jsonMode
        ? 'You are a strict JSON API. Return valid JSON only with no markdown fences, no commentary, and no prose.'
        : (isBlog
            ? `You are Grovia AI, a helpful writing assistant. Respond strictly as JSON with keys "title" and "content". Keep content concise and engaging.${NO_HYPHENS_RULE}`
            : `You are Grovia AI, a helpful social media writing assistant. Write an engaging social post in plain text matching the user prompt.${NO_HYPHENS_RULE}`);
    const userContent = jsonMode ? prompt : `${prompt}${buildWordLimitInstruction(wordLimit)}`;
    const resp = await fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
            ...extraHeaders,
        },
        body: JSON.stringify({
            model,
            messages: [
                { role: 'system', content: sysPrompt },
                { role: 'user', content: userContent },
            ],
            max_tokens: maxTokens,
            temperature: jsonMode ? 0.4 : 0.7,
        }),
    });
    if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        throw new Error(`AI provider error (${resp.status}): ${errText.slice(0, 160)}`);
    }
    const data = await resp.json();
    const raw = data?.choices?.[0]?.message?.content || '';
    if (jsonMode) return { generated_text: String(raw || '').trim() };
    if (isBlog) {
        try {
            const parsed = JSON.parse(raw.replace(/^```json\s*|\s*```$/g, '').trim());
            return {
                generated_title: String(parsed.title || prompt).trim(),
                generated_text: enforceMaxWords(parsed.content || raw, wordLimit),
            };
        } catch {
            return { generated_title: prompt.slice(0, 72), generated_text: enforceMaxWords(raw, wordLimit) };
        }
    }
    return { generated_text: enforceMaxWords(raw, wordLimit) };
}

async function generateTextWithProvider({ sng, providerId, prompt, maxWords, isBlog, jsonMode = false }) {
    const cfg = getProviderConfig(sng, providerId || 'openai');
    if (!cfg || !cfg.text || !cfg.apiKey) {
        throw new Error(`AI provider "${providerId}" has no API key configured.`);
    }
    const wordLimit = jsonMode ? 0 : Math.floor(Number(maxWords) || 0);

    if (cfg.id === 'openai') {
        return callOpenAiCompatText({ url: 'https://api.openai.com/v1/chat/completions', apiKey: cfg.apiKey, model: cfg.textModel, prompt, maxWords: wordLimit, isBlog, jsonMode });
    }
    if (cfg.id === 'deepseek') {
        return callOpenAiCompatText({ url: 'https://api.deepseek.com/chat/completions', apiKey: cfg.apiKey, model: cfg.textModel, prompt, maxWords: wordLimit, isBlog, jsonMode });
    }
    if (cfg.id === 'xai') {
        return callOpenAiCompatText({ url: 'https://api.x.ai/v1/chat/completions', apiKey: cfg.apiKey, model: cfg.textModel, prompt, maxWords: wordLimit, isBlog, jsonMode });
    }
    if (cfg.id === 'openrouter') {
        return callOpenAiCompatText({
            url: 'https://openrouter.ai/api/v1/chat/completions',
            apiKey: cfg.apiKey,
            model: cfg.textModel,
            prompt,
            maxWords: wordLimit,
            isBlog,
            jsonMode,
            extraHeaders: { 'HTTP-Referer': 'https://mygrovia.com', 'X-Title': 'Grovia' },
        });
    }
    if (cfg.id === 'anthropic') {
        const maxTokens = jsonMode
            ? 4096
            : (wordLimit > 0
                ? Math.max(40, Math.min(2400, Math.round(wordLimit * 2.0) + (isBlog ? 120 : 40)))
                : (isBlog ? 1600 : 2048));
        const resp = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': cfg.apiKey,
                'anthropic-version': '2023-06-01',
            },
            body: JSON.stringify({
                model: cfg.textModel,
                max_tokens: maxTokens,
                system: jsonMode
                    ? 'You are a strict JSON API. Return valid JSON only with no markdown or commentary.'
                    : (isBlog
                        ? `You are Grovia AI. Respond strictly as JSON with keys "title" and "content".${NO_HYPHENS_RULE}`
                        : `You are Grovia AI. Write an engaging social post in plain text.${NO_HYPHENS_RULE}`),
                messages: [{ role: 'user', content: jsonMode ? prompt : `${prompt}${buildWordLimitInstruction(wordLimit)}` }],
            }),
        });
        if (!resp.ok) throw new Error(`Anthropic error (${resp.status})`);
        const data = await resp.json();
        const raw = data?.content?.[0]?.text || '';
        if (jsonMode) return { generated_text: String(raw || '').trim() };
        if (isBlog) {
            try {
                const parsed = JSON.parse(raw.replace(/^```json\s*|\s*```$/g, '').trim());
                return { generated_title: String(parsed.title || prompt).trim(), generated_text: enforceMaxWords(parsed.content || raw, wordLimit) };
            } catch {
                return { generated_title: prompt.slice(0, 72), generated_text: enforceMaxWords(raw, wordLimit) };
            }
        }
        return { generated_text: enforceMaxWords(raw, wordLimit) };
    }
    if (cfg.id === 'gemini') {
        const modelId = normalizeModelId('gemini', cfg.textModel || 'gemini-2.5-flash');
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
        const sysPrompt = jsonMode
            ? 'You are a strict JSON API. Return valid JSON only with no markdown fences or commentary. '
            : (isBlog
                ? `Respond strictly as JSON with keys "title" and "content".${NO_HYPHENS_RULE} `
                : `Write an engaging social media post in plain text.${NO_HYPHENS_RULE} `);
        const maxOutputTokens = jsonMode
            ? 4096
            : (wordLimit > 0
                ? Math.max(40, Math.min(2400, Math.round(wordLimit * 2.0) + (isBlog ? 120 : 40)))
                : (isBlog ? 1600 : 2048));
        const genConfig = {
            maxOutputTokens,
            temperature: jsonMode ? 0.4 : 0.7,
        };
        if (jsonMode) genConfig.responseMimeType = 'application/json';
        const resp = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                contents: [{ parts: [{ text: jsonMode ? `${sysPrompt}${prompt}` : `${sysPrompt}${prompt}${buildWordLimitInstruction(wordLimit)}` }] }],
                generationConfig: genConfig,
            }),
        });
        if (!resp.ok) {
            let detail = '';
            try {
                const errJson = await resp.json();
                detail = errJson?.error?.message || '';
            } catch {
                detail = (await resp.text().catch(() => '')).slice(0, 160);
            }
            throw new Error(`Gemini error (${resp.status})${detail ? ': ' + detail : ''}`);
        }
        const data = await resp.json();
        const parts = data?.candidates?.[0]?.content?.parts || [];
        // Skip Gemini thinking parts when extracting text/JSON output
        const nonThought = parts.filter((p) => p && !p.thought && typeof p.text === 'string').map((p) => p.text).join('');
        const raw = nonThought || parts[0]?.text || '';
        if (jsonMode) return { generated_text: String(raw || '').trim() };
        if (isBlog) {
            try {
                const parsed = JSON.parse(raw.replace(/^```json\s*|\s*```$/g, '').trim());
                return { generated_title: String(parsed.title || prompt).trim(), generated_text: enforceMaxWords(parsed.content || raw, wordLimit) };
            } catch {
                return { generated_title: prompt.slice(0, 72), generated_text: enforceMaxWords(raw, wordLimit) };
            }
        }
        return { generated_text: enforceMaxWords(raw, wordLimit) };
    }
    throw new Error(`Unsupported text provider: ${providerId}`);
}

async function generateImageWithProvider({ sng, providerId, prompt, imageSize }) {
    const cfg = getProviderConfig(sng, providerId || 'openai');
    if (!cfg || !cfg.image || !cfg.apiKey) {
        throw new Error(`AI image provider "${providerId}" has no API key configured.`);
    }
    const { sizeParam, aspect } = parseImageSize(imageSize);

    if (cfg.id === 'openai' || cfg.id === 'xai') {
        const url = cfg.id === 'xai'
            ? 'https://api.x.ai/v1/images/generations'
            : 'https://api.openai.com/v1/images/generations';
        const resp = await fetch(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${cfg.apiKey}`,
            },
            body: JSON.stringify({
                model: cfg.imageModel,
                prompt,
                ...(cfg.id === 'openai' ? { size: sizeParam } : {}),
                n: 1,
            }),
        });
        if (!resp.ok) throw new Error(`${cfg.title} image error (${resp.status})`);
        const data = await resp.json();
        const b64 = data?.data?.[0]?.b64_json || '';
        if (b64) return b64;
        const imgUrl = data?.data?.[0]?.url || '';
        if (imgUrl) {
            const imgResp = await fetch(imgUrl);
            return Buffer.from(await imgResp.arrayBuffer()).toString('base64');
        }
        throw new Error(`${cfg.title} returned no image data.`);
    }

    if (cfg.id === 'gemini') {
        const imgModel = normalizeModelId('gemini', cfg.imageModel || 'gemini-2.5-flash-image');
        // Native Gemini image models (gemini-*-image*) use generateContent with IMAGE modality
        if (/^gemini-.*image/i.test(imgModel)) {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(imgModel)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
            const resp = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    contents: [{ parts: [{ text: prompt }] }],
                    generationConfig: {
                        responseModalities: ['IMAGE'],
                        imageConfig: { aspectRatio: aspect },
                    },
                }),
            });
            if (!resp.ok) {
                let detail = '';
                try { detail = (await resp.json())?.error?.message || ''; } catch {}
                throw new Error(`Gemini image error (${resp.status})${detail ? ': ' + detail : ''}`);
            }
            const data = await resp.json();
            const parts = data?.candidates?.[0]?.content?.parts || [];
            const imgPart = parts.find((p) => p?.inlineData?.data);
            if (!imgPart) throw new Error('Gemini returned no image bytes.');
            return { b64: imgPart.inlineData.data, mimeType: imgPart.inlineData.mimeType || 'image/png' };
        }
        // Imagen models use :predict endpoint
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(imgModel)}:predict?key=${encodeURIComponent(cfg.apiKey)}`;
        const resp = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                instances: [{ prompt }],
                parameters: { sampleCount: 1, aspectRatio: aspect },
            }),
        });
        if (!resp.ok) {
            let detail = '';
            try { detail = (await resp.json())?.error?.message || ''; } catch {}
            throw new Error(`Gemini Imagen error (${resp.status})${detail ? ': ' + detail : ''}`);
        }
        const data = await resp.json();
        const b64 = data?.predictions?.[0]?.bytesBase64Encoded || '';
        if (!b64) throw new Error('Gemini returned no image bytes.');
        return b64;
    }

    if (cfg.id === 'replicate') {
        const input = { prompt, aspect_ratio: aspect };
        if (sng.replicate_denoising_steps) input.num_inference_steps = Number(sng.replicate_denoising_steps);
        if (sng.replicate_guidance_scale) input.guidance_scale = Number(sng.replicate_guidance_scale);
        if (sng.replicate_seed) input.seed = Number(sng.replicate_seed);
        const resp = await fetch(`https://api.replicate.com/v1/models/${cfg.imageModel}/predictions`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${cfg.apiKey}`,
                Prefer: 'wait',
            },
            body: JSON.stringify({ input }),
        });
        if (!resp.ok) throw new Error(`Replicate error (${resp.status})`);
        const data = await resp.json();
        const outUrl = Array.isArray(data.output) ? data.output[0] : data.output;
        if (!outUrl) throw new Error('Replicate returned no image URL.');
        const imgResp = await fetch(outUrl);
        return Buffer.from(await imgResp.arrayBuffer()).toString('base64');
    }

    throw new Error(`Unsupported image provider: ${providerId}`);
}

async function fetchAiProviderModels(sng, providerId) {
    const cfg = getProviderConfig(sng, providerId);
    if (!cfg || !cfg.apiKey) return { error: true, message: `Add an API key for ${cfg?.title || providerId} first.` };
    try {
        const textModels = {};
        const imageModels = {};
        if (cfg.id === 'gemini') {
            const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(cfg.apiKey)}`);
            if (!resp.ok) throw new Error(`Gemini HTTP ${resp.status}`);
            const data = await resp.json();
            for (const m of (data.models || [])) {
                const id = String(m.name || '').replace(/^models\//, '');
                const label = m.displayName ? `${m.displayName} (${id})` : id;
                if (/imagen|image/i.test(id)) imageModels[id] = label;
                else if (/gemini/i.test(id) && !/embedding|tts|robotics/i.test(id)) textModels[id] = label;
            }
        } else if (cfg.id === 'openai') {
            const resp = await fetch('https://api.openai.com/v1/models', {
                headers: { Authorization: `Bearer ${cfg.apiKey}` },
            });
            if (!resp.ok) throw new Error(`OpenAI HTTP ${resp.status}`);
            const data = await resp.json();
            for (const m of (data.data || [])) {
                const id = String(m.id || '');
                if (/gpt-image|dall-e/i.test(id)) imageModels[id] = id;
                else if (/^(gpt-|o1|o3|o4)/i.test(id)) textModels[id] = id;
            }
        }
        return { success: true, textModels, imageModels, message: `Loaded ${Object.keys(textModels).length} text and ${Object.keys(imageModels).length} image models for ${cfg.title}.` };
    } catch (err) {
        return { error: true, message: `Failed to refresh models for ${cfg.title}: ${err.message}` };
    }
}

async function testAiProviderConnection(sng, providerId) {
    const cfg = getProviderConfig(sng, providerId);
    if (!cfg) return { error: true, message: 'Unknown AI provider.' };
    if (!cfg.apiKey) return { error: true, message: `Add an API key for ${cfg.title} first.` };
    try {
        if (cfg.text) {
            await generateTextWithProvider({ sng, providerId, prompt: 'Reply with OK.', maxWords: 5, isBlog: false });
        } else {
            // Replicate lightweight auth check
            const resp = await fetch('https://api.replicate.com/v1/account', {
                headers: { Authorization: `Bearer ${cfg.apiKey}` },
            });
            if (!resp.ok) throw new Error(`Replicate returned HTTP ${resp.status}`);
        }
        return { success: true, message: `${cfg.title} connection succeeded! (${cfg.textModel || cfg.imageModel})` };
    } catch (err) {
        return { error: true, message: `${cfg.title} test failed: ${err.message}` };
    }
}

module.exports = {
    AI_PROVIDER_DEFS,
    maskApiKey,
    normalizeModelId,
    getProviderConfig,
    buildAiProvidersTemplateData,
    cleanAiHyphens,
    generateTextWithProvider,
    generateImageWithProvider,
    fetchAiProviderModels,
    testAiProviderConnection,
};
