#!/usr/bin/env node
'use strict';

require('dotenv').config();
const { connectDB, disconnectDB } = require('../config/db');
const { User, Story, Page } = require('../models');

async function main() {
    const ok = await connectDB();
    if (!ok) {
        console.error('[Migrate] MONGODB_URI not configured.');
        process.exit(1);
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    // 1. Update ALL current users -> emailVerified: true, email domain -> @mygrovia.com
    const users = await User.find().sort({ createdAt: 1 });
    const usedEmails = new Set();
    for (const u of users) {
        const localRaw = String(u.email || u.username || 'member').split('@')[0].toLowerCase().trim();
        let nextEmail = `${localRaw}@mygrovia.com`;
        if (usedEmails.has(nextEmail)) {
            nextEmail = `${String(u.username || localRaw).toLowerCase()}@mygrovia.com`;
        }
        usedEmails.add(nextEmail);
        u.email = nextEmail;
        u.emailVerified = true;
        u.emailVerifiedAt = u.emailVerifiedAt || now;
        if (!u.status || u.status === 'deactivated') u.status = 'active';
        await u.save();
        console.log(`[User] ${u.username} -> ${u.email} (verified=${u.emailVerified}, role=${u.role})`);
    }

    // Update seeded page emails too
    const pages = await Page.find();
    for (const p of pages) {
        if (p.email && /@babagang\.app$/i.test(p.email)) {
            p.email = p.email.replace(/@babagang\.app$/i, '@mygrovia.com');
            await p.save();
        }
    }

    // 2. Ensure EVERY user has rich, active 24h stories (2-3 items each)
    const storyTemplates = [
        [
            {
                type: 'photo',
                url: '/images/post/4by3/01.jpg',
                previewUrl: '/images/post/4by3/01.jpg',
                durationSec: 5,
                caption: 'Building Grovia for students & professionals across Africa 🚀',
                background: 'ocean',
            },
            {
                type: 'text',
                url: '',
                previewUrl: '',
                durationSec: 5,
                background: 'sunset',
                caption: 'New Grovia release is live — Games, Multi-language, Wallet & Creator Monetization!',
                layers: [{
                    type: 'text',
                    text: 'Welcome to Grovia 5.1 ✨\nFast. Pan-African. Built for Builders.',
                    x: 0.5,
                    y: 0.5,
                    scale: 1.15,
                    rotation: 0,
                    color: '#ffffff',
                    background: '',
                    font: 'modern',
                    align: 'center',
                }],
            },
        ],
        [
            {
                type: 'photo',
                url: '/images/albums/01.jpg',
                previewUrl: '/images/albums/01.jpg',
                durationSec: 5,
                caption: 'Shipping clean code from Victoria Island today 💻',
                background: 'aurora',
            },
            {
                type: 'photo',
                url: '/images/albums/02.jpg',
                previewUrl: '/images/albums/02.jpg',
                durationSec: 5,
                caption: 'Mentoring final-year CS students on full-stack architecture!',
                background: 'forest',
            },
        ],
        [
            {
                type: 'photo',
                url: '/images/albums/03.jpg',
                previewUrl: '/images/albums/03.jpg',
                durationSec: 5,
                caption: 'Abuja tech community meetup highlights ✨',
                background: 'grape',
            },
            {
                type: 'photo',
                url: '/images/albums/04.jpg',
                previewUrl: '/images/albums/04.jpg',
                durationSec: 5,
                caption: 'Drop your favorite African startup of 2026 in my DMs!',
                background: 'peach',
            },
        ],
        [
            {
                type: 'photo',
                url: '/images/albums/05.jpg',
                previewUrl: '/images/albums/05.jpg',
                durationSec: 5,
                caption: 'Behind the mic in Accra — recording tonight’s founder spotlight 🎙️',
                background: 'candy',
            },
            {
                type: 'photo',
                url: '/images/post/4by3/03.jpg',
                previewUrl: '/images/post/4by3/03.jpg',
                durationSec: 5,
                caption: 'Clean studio setup before going live on Grovia.',
                background: 'midnight',
            },
        ],
        [
            {
                type: 'photo',
                url: '/images/albums/06.jpg',
                previewUrl: '/images/albums/06.jpg',
                durationSec: 5,
                caption: 'Nairobi design sprint: new dark-mode typography & components 🎨',
                background: 'ocean',
            },
            {
                type: 'photo',
                url: '/images/post/4by3/04.jpg',
                previewUrl: '/images/post/4by3/04.jpg',
                durationSec: 5,
                caption: 'Evening coffee + pixel-perfect UI reviews.',
                background: 'aurora',
            },
        ],
    ];

    for (let idx = 0; idx < users.length; idx += 1) {
        const u = users[idx];
        const tplItems = storyTemplates[idx % storyTemplates.length];
        let story = await Story.findOne({ authorId: u._id });
        const freshCutoff = new Date(now.getTime() - 20 * 60 * 60 * 1000);
        const existingFresh = story
            ? (story.items || []).filter((it) => !it.isArchived && (!it.createdAt || new Date(it.createdAt) >= freshCutoff))
            : [];

        if (existingFresh.length < 2) {
            const newItems = tplItems.map((t, j) => ({
                ...t,
                audience: 'public',
                createdAt: new Date(now.getTime() - (tplItems.length - j) * 20 * 60 * 1000),
                expiresAt,
            }));
            if (!story) {
                story = await Story.create({ authorId: u._id, items: newItems, expiresAt });
            } else {
                // Keep fresh existing items + append new items & extend expiry
                story.items = [...existingFresh, ...newItems];
                story.expiresAt = expiresAt;
                await story.save();
            }
            console.log(`[Story] Seeded ${story.items.length} active stories for @${u.username}`);
        } else {
            story.expiresAt = expiresAt;
            for (const it of story.items) {
                if (!it.expiresAt || new Date(it.expiresAt) < now) it.expiresAt = expiresAt;
            }
            await story.save();
            console.log(`[Story] Extended ${existingFresh.length} active stories for @${u.username}`);
        }
    }

    await disconnectDB();
    console.log('[Migrate] Done!');
}

main().catch((err) => {
    console.error('[Migrate Error]', err);
    process.exit(1);
});
