'use strict';

const sharp = require('sharp');
const { UserSocialMeta } = require('../../models');
const {
    getProviderConfig,
    cleanAiHyphens,
    generateTextWithProvider,
    generateImageWithProvider,
} = require('../../services/aiProviders');

function escapeXml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function wrapText(text, maxChars = 28, maxLines = 4) {
    const words = String(text || '').trim().split(/\s+/).filter(Boolean);
    const lines = [];
    let current = '';
    for (const w of words) {
        const next = current ? `${current} ${w}` : w;
        if (next.length > maxChars && current) {
            lines.push(current);
            current = w;
            if (lines.length === maxLines - 1) break;
        } else {
            current = next;
        }
    }
    if (current) lines.push(current);
    const usedWords = lines.join(' ').split(/\s+/).filter(Boolean).length;
    if (usedWords < words.length && lines.length > 0) {
        lines[lines.length - 1] = lines[lines.length - 1].replace(/[.,;:\s]*$/, '') + '…';
    }
    return lines.slice(0, maxLines);
}

function parseImageSize(raw) {
    const s = String(raw || '1024x1024').toLowerCase().trim();
    if (s === '1024x1536') return { width: 1024, height: 1536, sizeParam: '1024x1536' };
    if (s === '1536x1024') return { width: 1536, height: 1024, sizeParam: '1536x1024' };
    return { width: 1024, height: 1024, sizeParam: '1024x1024' };
}

function hashHue(str) {
    let h = 0;
    for (let i = 0; i < str.length; i += 1) {
        h = ((h << 5) - h + str.charCodeAt(i)) | 0;
    }
    return Math.abs(h) % 360;
}

async function generateSandboxImageBase64(prompt, imageSize) {
    const { width, height } = parseImageSize(imageSize);
    const hueA = hashHue(prompt);
    const hueB = (hueA + 48) % 360;
    const hueC = (hueA + 165) % 360;
    const maxChars = width > height ? 36 : 26;
    const lines = wrapText(prompt, maxChars, 5);
    const fontSize = width > height ? 48 : 44;
    const lineHeight = Math.round(fontSize * 1.32);
    const startY = Math.round(height / 2 - ((lines.length - 1) * lineHeight) / 2);

    const textSpans = lines
        .map((line, idx) => `<text x="${Math.round(width / 2)}" y="${startY + idx * lineHeight}" font-family="Inter, Segoe UI, Arial, sans-serif" font-size="${fontSize}" font-weight="700" fill="#ffffff" text-anchor="middle">${escapeXml(line)}</text>`)
        .join('\n  ');

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="hsl(${hueA}, 62%, 18%)"/>
      <stop offset="50%" stop-color="hsl(${hueB}, 68%, 28%)"/>
      <stop offset="100%" stop-color="hsl(${hueC}, 58%, 20%)"/>
    </linearGradient>
    <radialGradient id="glow1" cx="22%" cy="24%" r="48%">
      <stop offset="0%" stop-color="hsl(${hueB}, 90%, 62%)" stop-opacity="0.55"/>
      <stop offset="100%" stop-color="hsl(${hueB}, 90%, 62%)" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="glow2" cx="82%" cy="76%" r="52%">
      <stop offset="0%" stop-color="#f0442c" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="#f0442c" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#bg)"/>
  <rect width="${width}" height="${height}" fill="url(#glow1)"/>
  <rect width="${width}" height="${height}" fill="url(#glow2)"/>
  <circle cx="${Math.round(width * 0.8)}" cy="${Math.round(height * 0.18)}" r="${Math.round(Math.min(width, height) * 0.16)}" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="2"/>
  <circle cx="${Math.round(width * 0.18)}" cy="${Math.round(height * 0.82)}" r="${Math.round(Math.min(width, height) * 0.22)}" fill="none" stroke="rgba(255,255,255,0.09)" stroke-width="2"/>
  <rect x="${Math.round(width * 0.08)}" y="${Math.round(height * 0.08)}" width="${Math.round(width * 0.84)}" height="${Math.round(height * 0.84)}" rx="36" fill="rgba(255,255,255,0.06)" stroke="rgba(255,255,255,0.16)" stroke-width="2"/>
  <g transform="translate(${Math.round(width / 2 - 96)}, ${Math.round(height * 0.13)})">
    <rect x="0" y="0" width="192" height="44" rx="22" fill="rgba(0,0,0,0.28)" stroke="rgba(255,255,255,0.22)" stroke-width="1"/>
    <circle cx="28" cy="22" r="6" fill="#f0442c"/>
    <circle cx="44" cy="22" r="4.5" fill="#ffffff"/>
    <text x="112" y="29" font-family="Inter, Segoe UI, Arial, sans-serif" font-size="18" font-weight="600" fill="#ffffff" text-anchor="middle" letter-spacing="0.06em">GROVIA AI</text>
  </g>
  ${textSpans}
  <text x="${Math.round(width / 2)}" y="${Math.round(height * 0.87)}" font-family="Inter, Segoe UI, Arial, sans-serif" font-size="22" font-weight="500" fill="rgba(255,255,255,0.72)" text-anchor="middle">Sandbox Preview · ${width}×${height}</text>
</svg>`;

    const pngBuffer = await sharp(Buffer.from(svg)).png({ quality: 92 }).toBuffer();
    return pngBuffer.toString('base64');
}

function generateSandboxPostText(prompt, maxWordsRaw) {
    const parsed = Math.floor(Number(maxWordsRaw) || 0);
    const maxWords = parsed > 0 ? Math.max(5, Math.min(800, parsed)) : 80;
    const clean = String(prompt || '').trim();
    const hashtags = clean
        .replace(/[^a-zA-Z0-9\s]/g, '')
        .split(/\s+/)
        .filter((w) => w.length >= 4)
        .slice(0, 2)
        .map((w) => `#${w[0].toUpperCase()}${w.slice(1).toLowerCase()}`)
        .join(' ');
    const draft = `${clean}\n\nThoughts worth sharing with the community today. What is your take on this? Drop your perspective in the comments and let us learn from one another.\n\n#Grovia ${hashtags}`.trim();
    const cleaned = cleanAiHyphens(draft);
    const words = cleaned.split(/\s+/);
    return words.length > maxWords ? words.slice(0, maxWords).join(' ') : cleaned;
}

function generateSandboxBlog(prompt, maxWordsRaw) {
    const parsed = Math.floor(Number(maxWordsRaw) || 0);
    const maxWords = parsed > 0 ? Math.max(10, Math.min(1200, parsed)) : 220;
    const clean = String(prompt || '').trim();
    const title = clean.length > 72 ? `${clean.slice(0, 69).trim()}…` : clean.charAt(0).toUpperCase() + clean.slice(1);
    const body = [
        `${clean}. Across Africa and beyond, students and professionals are finding practical ways to turn ideas into measurable impact.`,
        `Start by defining a clear outcome, sharing early progress with trusted peers, and iterating rapidly based on real feedback. Consistency beats perfection when building momentum.`,
        `As you explore this topic further, consider collaborating with others in the Grovia community. Real growth happens when we combine curiosity, discipline, and shared knowledge.`,
    ].join('\n\n');
    const words = body.split(/\s+/);
    return {
        generated_title: title,
        generated_text: words.length > maxWords ? words.slice(0, maxWords).join(' ') : body,
    };
}

function getOpenAiKey(req) {
    const sng = req.platformConfig?.sngineOptions || {};
    if (process.env.OPENAI_API_KEY && process.env.OPENAI_API_KEY.trim()) {
        return process.env.OPENAI_API_KEY.trim();
    }
    const providerKey = sng.ai_providers?.openai?.api_key || sng.openai_api_key || sng.chatgpt_api_key || '';
    return String(providerKey).trim();
}

async function callOpenAiText(apiKey, prompt, maxWords, isBlog) {
    const maxTokens = Math.max(120, Math.min(1200, Math.round((Number(maxWords) || 120) * 1.8)));
    const sysPrompt = isBlog
        ? 'You are Grovia AI, a helpful writing assistant. Respond strictly as JSON with keys "title" and "content". Keep content concise and engaging.'
        : 'You are Grovia AI, a helpful social media writing assistant. Write an engaging social post in plain text matching the user prompt.';

    const resp = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
            model: 'gpt-4o-mini',
            messages: [
                { role: 'system', content: sysPrompt },
                { role: 'user', content: maxWords ? `${prompt}\n\nTarget length: about ${maxWords} words.` : prompt },
            ],
            max_tokens: maxTokens,
            temperature: 0.7,
        }),
    });
    if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        throw new Error(`OpenAI text error (${resp.status}): ${errText.slice(0, 160)}`);
    }
    const data = await resp.json();
    const raw = data?.choices?.[0]?.message?.content || '';
    if (isBlog) {
        try {
            const parsed = JSON.parse(raw.replace(/^```json\s*|\s*```$/g, '').trim());
            return {
                generated_title: String(parsed.title || prompt).trim(),
                generated_text: String(parsed.content || raw).trim(),
            };
        } catch {
            return { generated_title: prompt.slice(0, 72), generated_text: raw.trim() };
        }
    }
    return { generated_text: raw.trim() };
}

async function callOpenAiImage(apiKey, prompt, imageSize) {
    const { sizeParam } = parseImageSize(imageSize);
    const resp = await fetch('https://api.openai.com/v1/images/generations', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
            model: 'gpt-image-1',
            prompt,
            size: sizeParam,
            n: 1,
        }),
    });
    if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        throw new Error(`OpenAI image error (${resp.status}): ${errText.slice(0, 160)}`);
    }
    const data = await resp.json();
    const b64 = data?.data?.[0]?.b64_json || '';
    if (b64) return b64;
    const url = data?.data?.[0]?.url || '';
    if (url) {
        const imgResp = await fetch(url);
        const buf = Buffer.from(await imgResp.arrayBuffer());
        return buf.toString('base64');
    }
    throw new Error('OpenAI did not return image data.');
}

/**
 * Handles all 3 Sngine includes/ajax/ai/*.php actions: modal.php, generate.php, credit.php.
 */
async function handleAiAjax(req, res) {
    const action = String(req.params.action || '').replace(/\.php$/i, '').toLowerCase();
    const body = { ...(req.query || {}), ...(req.body || {}) };
    const viewer = req.user || null;
    const sng = req.platformConfig?.sngineOptions || {};
    const aiMode = String(sng.ai_mode || 'sandbox').toLowerCase();
    const credits = Number(viewer?.aiCreditsBalance ?? 1000);
    const wordCost = Math.max(1, Number(sng.ai_generated_word_cost) || 1);
    const imageCost = Math.max(1, Number(sng.ai_generated_image_cost) || 10);

    try {
        if (action === 'modal') {
            if (!viewer) {
                return res.json({ error: true, message: 'Please sign in to use Grovia AI.' });
            }
            const handle = String(body.handle || body.target || 'post').toLowerCase();
            let tpl = 'ajax.ai.post.tpl';
            if (handle === 'blog') tpl = 'ajax.ai.blog.tpl';
            else if (handle === 'image') tpl = 'ajax.ai.image.tpl';

            const html = res.renderNovaHtml(tpl, { target: handle });
            return res.json({
                template: html,
                modal: html,
                callback: 'modal_content(response.template);',
            });
        }

        if (action === 'credit') {
            return res.json({
                credits,
                ai_credits: credits,
                words_balance: Math.floor(credits / wordCost),
                images_balance: Math.floor(credits / imageCost),
                unlimited: !sng.ai_text_credit_enabled && !sng.ai_image_credit_enabled,
                ok: true,
            });
        }

        // generate.php
        if (!viewer) {
            return res.json({ error: true, message: 'Please sign in to use Grovia AI.' });
        }
        const handle = String(body.handle || body.target || 'post').toLowerCase();
        const prompt = String(body.prompt || body.text || '').trim();
        const maxResultLength = body.max_result_length || '';
        const imageSize = body.image_size || '1024x1024';

        if (!prompt) {
            return res.json({ error: true, message: 'Enter a topic or prompt for Grovia AI.' });
        }

        await UserSocialMeta.create({
            metaType: 'ai_usage',
            userId: viewer._id,
            title: handle,
            message: prompt.slice(0, 300),
        }).catch(() => {});

        const postProviderId = String(sng.ai_posts_provider || 'openai').toLowerCase();
        const blogProviderId = String(sng.ai_blogs_provider || 'openai').toLowerCase();
        const imageProviderId = String(sng.ai_images_provider || 'openai').toLowerCase();

        if (handle === 'image') {
            const provCfg = getProviderConfig(sng, imageProviderId);
            const useLive = aiMode === 'live' && Boolean(provCfg && provCfg.image && provCfg.apiKey);
            let generatedImage = '';
            let mimeType = 'image/png';
            if (useLive) {
                const imgRes = await generateImageWithProvider({ sng, providerId: imageProviderId, prompt, imageSize });
                if (imgRes && typeof imgRes === 'object') {
                    generatedImage = imgRes.b64 || '';
                    mimeType = imgRes.mimeType || 'image/png';
                } else {
                    generatedImage = String(imgRes || '');
                }
            } else {
                generatedImage = await generateSandboxImageBase64(prompt, imageSize);
            }
            return res.json({
                success: true,
                generated_image: generatedImage,
                mime_type: mimeType,
                ai_credits: credits,
                images_balance: Math.floor(credits / imageCost),
                provider: imageProviderId,
                mode: useLive ? 'live' : 'sandbox',
            });
        }

        if (handle === 'blog') {
            const provCfg = getProviderConfig(sng, blogProviderId);
            const useLive = aiMode === 'live' && Boolean(provCfg && provCfg.text && provCfg.apiKey);
            let result;
            if (useLive) {
                try {
                    result = await generateTextWithProvider({ sng, providerId: blogProviderId, prompt, maxWords: maxResultLength, isBlog: true });
                } catch (liveErr) {
                    console.warn(`[Grovia AI Blog ${blogProviderId} fallback]`, liveErr?.message || liveErr);
                    result = generateSandboxBlog(prompt, maxResultLength);
                }
            } else {
                result = generateSandboxBlog(prompt, maxResultLength);
            }
            return res.json({
                success: true,
                generated_title: result.generated_title,
                generated_text: result.generated_text,
                text: result.generated_text,
                content: result.generated_text,
                ai_credits: credits,
                words_balance: Math.floor(credits / wordCost),
                provider: blogProviderId,
                mode: useLive ? 'live' : 'sandbox',
            });
        }

        // Default: post
        const provCfg = getProviderConfig(sng, postProviderId);
        const useLive = aiMode === 'live' && Boolean(provCfg && provCfg.text && provCfg.apiKey);
        let generatedText;
        if (useLive) {
            try {
                const resText = await generateTextWithProvider({ sng, providerId: postProviderId, prompt, maxWords: maxResultLength, isBlog: false });
                generatedText = resText.generated_text;
            } catch (liveErr) {
                console.warn(`[Grovia AI Post ${postProviderId} fallback]`, liveErr?.message || liveErr);
                generatedText = generateSandboxPostText(prompt, maxResultLength);
            }
        } else {
            generatedText = generateSandboxPostText(prompt, maxResultLength);
        }

        return res.json({
            success: true,
            generated_text: generatedText,
            text: generatedText,
            content: generatedText,
            ai_credits: credits,
            words_balance: Math.floor(credits / wordCost),
            provider: postProviderId,
            mode: useLive ? 'live' : 'sandbox',
        });
    } catch (err) {
        return res.json({ error: true, message: err.message || 'AI request failed.' });
    }
}

module.exports = { handleAiAjax };
