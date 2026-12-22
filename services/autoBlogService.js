'use strict';

const { BlogPost, Post, User, PlatformConfig } = require('../models');
const { generateTextWithProvider, getProviderConfig, cleanAiHyphens } = require('./aiProviders');

// 8 daily slots in WAT (UTC+1) across morning, afternoon, evening, and night
const DAILY_SLOTS = [
    { time: '07:30', hour: 7, minute: 30, category: 'Productivity', topic: 'morning routines and focus habits for Nigerian students and young professionals preparing for a busy day' },
    { time: '09:30', hour: 9, minute: 30, category: 'Tech & Careers', topic: 'breaking into tech, design, or product roles from Lagos, Abuja, Nairobi, or Accra with practical portfolio steps' },
    { time: '11:30', hour: 11, minute: 30, category: 'Education', topic: 'smart study strategies, exam prep, and surviving university life across African campuses without burning out' },
    { time: '13:30', hour: 13, minute: 30, category: 'Finance', topic: 'practical budgeting, saving in Naira or local currency, and smart money habits for students and early-career earners' },
    { time: '15:30', hour: 15, minute: 30, category: 'Opportunities', topic: 'how African students and graduates can find and win international scholarships, fellowships, and paid internships' },
    { time: '17:30', hour: 17, minute: 30, category: 'Business', topic: 'realistic side hustles, freelancing, and small digital businesses thriving among young Nigerians and Africans' },
    { time: '19:30', hour: 19, minute: 30, category: 'Remote Work', topic: 'landing remote global jobs from Africa, acing async interviews, and managing time zones confidently' },
    { time: '21:30', hour: 21, minute: 30, category: 'Lifestyle', topic: 'balancing work, studies, mental wellness, friendships, and personal growth in fast-moving African cities' },
];

const CURATED_COVERS = {
    Productivity: '/images/post/16by9/big/01.jpg',
    'Tech & Careers': '/images/post/16by9/big/02.jpg',
    Education: '/images/post/16by9/big/03.jpg',
    Finance: '/images/post/3by2/01.jpg',
    Opportunities: '/images/post/3by2/02.jpg',
    Business: '/images/events/01.jpg',
    'Remote Work': '/images/events/02.jpg',
    Lifestyle: '/images/events/03.jpg',
};

let lastCheckAt = 0;
let inFlight = false;

function getWatNow() {
    // WAT is UTC+1 (no DST)
    const now = new Date();
    const watMs = now.getTime() + 60 * 60 * 1000;
    const wat = new Date(watMs);
    const yyyy = wat.getUTCFullYear();
    const mm = String(wat.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(wat.getUTCDate()).padStart(2, '0');
    return {
        dateKey: `${yyyy}-${mm}-${dd}`,
        hour: wat.getUTCHours(),
        minute: wat.getUTCMinutes(),
        dayOfYear: Math.floor((wat - new Date(Date.UTC(yyyy, 0, 0))) / 86400000),
    };
}

function formatBodyToHtml(text) {
    const clean = cleanAiHyphens(String(text || '').trim());
    if (!clean) return '';
    if (/<(p|h[1-4]|ul|ol|blockquote)\b/i.test(clean)) return clean;
    return clean
        .split(/\n{2,}/)
        .map((para) => para.trim())
        .filter(Boolean)
        .map((para) => {
            if (/^[-•]\s+/.test(para)) {
                const items = para.split(/\n/).map((l) => l.replace(/^[-•]\s+/, '').trim()).filter(Boolean);
                return `<ul>${items.map((it) => `<li>${it}</li>`).join('')}</ul>`;
            }
            return `<p>${para.replace(/\n/g, '<br>')}</p>`;
        })
        .join('\n');
}

function getDueSlot(publishedSlots = []) {
    const wat = getWatNow();
    const minsNow = wat.hour * 60 + wat.minute;
    const publishedSet = new Set(Array.isArray(publishedSlots) ? publishedSlots : []);
    // Find the most recent due slot today that has not been published yet
    for (let i = DAILY_SLOTS.length - 1; i >= 0; i--) {
        const slot = DAILY_SLOTS[i];
        const slotMins = slot.hour * 60 + slot.minute;
        const slotKey = `${wat.dateKey}:${slot.time}`;
        if (minsNow >= slotMins && !publishedSet.has(slotKey)) {
            return { ...slot, slotKey, dayOfYear: wat.dayOfYear };
        }
    }
    return null;
}

async function runAutoBlogSlot({ force = false } = {}) {
    if (inFlight) return { skipped: true, reason: 'in_flight' };
    inFlight = true;
    try {
        const cfg = await PlatformConfig.findOne({ key: 'global' }).lean();
        if (!cfg) return { skipped: true, reason: 'no_config' };
        const sng = cfg.sngineOptions || {};
        if (!force && sng.auto_blog_enabled === false) {
            return { skipped: true, reason: 'disabled' };
        }

        const providerId = String(sng.ai_blogs_provider || sng.ai_posts_provider || 'gemini').toLowerCase();
        const provCfg = getProviderConfig(sng, providerId);
        if (!provCfg || !provCfg.apiKey) {
            return { skipped: true, reason: 'no_api_key' };
        }

        const publishedSlots = Array.isArray(sng.auto_blog_published_slots) ? sng.auto_blog_published_slots : [];
        const wat = getWatNow();
        const slot = force
            ? { ...DAILY_SLOTS[wat.dayOfYear % DAILY_SLOTS.length], slotKey: `${wat.dateKey}:manual-${Date.now()}`, dayOfYear: wat.dayOfYear }
            : getDueSlot(publishedSlots);

        if (!slot) return { skipped: true, reason: 'no_due_slot' };

        // Atomic claim so concurrent Vercel lambdas never publish the same slot twice
        if (!force) {
            const updatedSlots = [...publishedSlots.slice(-24), slot.slotKey];
            const claimed = await PlatformConfig.findOneAndUpdate(
                { key: 'global', 'sngineOptions.auto_blog_published_slots': { $ne: slot.slotKey } },
                { $set: { 'sngineOptions.auto_blog_published_slots': updatedSlots, 'sngineOptions.auto_blog_last_run': new Date().toISOString() } },
                { new: true }
            ).lean();
            if (!claimed) return { skipped: true, reason: 'already_claimed' };
        }

        const admin = await User.findOne({ role: { $in: ['super_admin', 'admin'] }, status: 'active' })
            .sort({ isFounder: -1, createdAt: 1 })
            .lean();
        if (!admin) return { skipped: true, reason: 'no_admin' };

        const prompt = [
            `Write an engaging, practical, deeply relatable blog article for Nigerian and African students and young professionals.`,
            `Topic angle: ${slot.topic}.`,
            `Category: ${slot.category}.`,
            `Write like a real human mentor or peer who knows the realities of Lagos, Abuja, Nairobi, Accra, campus life, data costs, hustling, and big ambition.`,
            `Use natural conversational English with clear short paragraphs and 3 practical takeaways. Do not sound robotic or use clichés.`,
            `Strictly avoid unnecessary hyphens, em dashes, or en dashes. Use natural commas and periods.`,
            `Return strict JSON with keys "title" (catchy, human, under 72 chars) and "content" (about 380 to 500 words).`,
        ].join(' ');

        const aiRes = await generateTextWithProvider({ sng, providerId, prompt, maxWords: 550, isBlog: true });
        const title = cleanAiHyphens(String(aiRes.generated_title || '').trim());
        const bodyHtml = formatBodyToHtml(aiRes.generated_text);
        if (!title || !bodyHtml) {
            return { skipped: true, reason: 'empty_ai_output' };
        }

        const slug = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'grovia-insight'}-${Date.now().toString(36)}`;
        const plainExcerpt = bodyHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);
        const wordCount = plainExcerpt ? bodyHtml.replace(/<[^>]+>/g, ' ').trim().split(/\s+/).length : 300;
        const readMinutes = Math.max(2, Math.round(wordCount / 200));
        const coverUrl = CURATED_COVERS[slot.category] || '/images/post/16by9/big/01.jpg';

        const blog = await BlogPost.create({
            authorId: admin._id,
            title,
            slug,
            category: slot.category,
            tags: [slot.category.toLowerCase(), 'grovia', 'africa', 'career'],
            coverUrl,
            excerpt: plainExcerpt,
            bodyHtml,
            readMinutes,
            isPublished: true,
            isFeaturedNews: true,
            publishedAt: new Date(),
        });

        // Keep the main Newsfeed social and user-driven: only publish auto-blogs to /blogs.
        // If Admin explicitly enables auto_blog_share_to_feed, share at most 1 morning highlight per day.
        if (sng.auto_blog_share_to_feed === true && slot.time === DAILY_SLOTS[0].time) {
            await Post.create({
                authorId: admin._id,
                type: 'article',
                content: `${blog.title}\n${blog.excerpt}`.trim(),
                geo: admin.geo || {},
                audience: 'public',
                listingRef: { kind: 'article', refId: blog._id },
            }).catch(() => {});
        }

        return { ok: true, blogId: String(blog._id), title: blog.title, slot: slot.slotKey, category: slot.category };
    } catch (err) {
        console.warn('[AutoBlog] Error:', err?.message || err);
        return { error: true, message: err?.message || 'AutoBlog failed' };
    } finally {
        inFlight = false;
    }
}

/**
 * Lightweight, non-blocking check safe for Vercel Hobby tier.
 * Throttled in memory to run at most once every 5 minutes per instance.
 */
function triggerAutoBlogIfDue() {
    const now = Date.now();
    if (inFlight || now - lastCheckAt < 5 * 60 * 1000) return;
    lastCheckAt = now;
    setImmediate(() => {
        runAutoBlogSlot({ force: false }).catch(() => {});
    });
}

module.exports = {
    DAILY_SLOTS,
    runAutoBlogSlot,
    triggerAutoBlogIfDue,
};
