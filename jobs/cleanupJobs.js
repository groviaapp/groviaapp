const { cleanupOrphanedMedia, releaseMediaAsset } = require('../services/mediaService');
const { isStoryItemActive } = require('../services/storyService');
const { Story } = require('../models');
const { isDbConnected } = require('../config/db');

let timer = null;
let bootTimer = null;

async function purgeExpiredStories() {
    const now = new Date();
    const nowMs = now.getTime();

    // 1. Delete whole stories whose document expiresAt has elapsed
    const expiredDocs = await Story.find({ expiresAt: { $lte: now } }).limit(100);
    for (const story of expiredDocs) {
        for (const item of story.items || []) {
            if (item.mediaId) await releaseMediaAsset(item.mediaId);
        }
        await Story.deleteOne({ _id: story._id });
    }

    // 2. Pull individual items older than 24h from surviving multi-item stories
    const activeDocs = await Story.find({ expiresAt: { $gt: now } }).limit(200);
    for (const story of activeDocs) {
        const items = Array.isArray(story.items) ? story.items : [];
        const keep = [];
        const removed = [];
        for (const it of items) {
            if (isStoryItemActive(it, story.updatedAt || story.createdAt, nowMs)) keep.push(it);
            else removed.push(it);
        }
        if (removed.length > 0) {
            for (const oldItem of removed) {
                if (oldItem.mediaId) await releaseMediaAsset(oldItem.mediaId);
            }
            if (keep.length === 0) {
                await Story.deleteOne({ _id: story._id });
            } else {
                const maxExp = keep.reduce((m, x) => {
                    const exp = x.expiresAt
                        ? new Date(x.expiresAt).getTime()
                        : (new Date(x.createdAt || story.updatedAt || nowMs).getTime() + 24 * 60 * 60 * 1000);
                    return exp > m ? exp : m;
                }, nowMs);
                story.items = keep;
                story.expiresAt = new Date(maxExp);
                await story.save();
            }
        } else if (items.length === 0) {
            await Story.deleteOne({ _id: story._id });
        }
    }
}

async function runMaintenanceTick() {
    if (!isDbConnected()) return;
    try {
        await cleanupOrphanedMedia();
        await purgeExpiredStories();
    } catch (err) {
        console.warn('[CleanupJob] Error during maintenance tick:', err.message);
    }
}

function startCleanupJobs() {
    if (timer) return;
    bootTimer = setTimeout(runMaintenanceTick, 20 * 1000);
    if (bootTimer.unref) bootTimer.unref();
    timer = setInterval(runMaintenanceTick, 5 * 60 * 1000);
    if (timer.unref) timer.unref();
}

function stopCleanupJobs() {
    if (bootTimer) {
        clearTimeout(bootTimer);
        bootTimer = null;
    }
    if (timer) {
        clearInterval(timer);
        timer = null;
    }
}

module.exports = { startCleanupJobs, stopCleanupJobs, runMaintenanceTick, purgeExpiredStories };
