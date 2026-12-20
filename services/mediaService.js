const path = require('path');
const { randomUUID } = require('crypto');
const { MediaAsset } = require('../models');
const {
    resolvePublicUrl,
    createPresignedPutUrl,
    uploadBufferToR2,
    headR2Object,
    deleteR2Object,
} = require('../config/r2');
const { sha256Hex } = require('../utils/crypto');
const env = require('../config/env');

const CHAT_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const CHAT_EXTENDED_MIMES = [
    ...CHAT_IMAGE_MIMES,
    'video/mp4',
    'video/webm',
    'audio/mpeg',
    'audio/mp4',
    'audio/ogg',
    'application/pdf',
    'text/plain',
    'application/zip',
];

const ALLOWED_MIMES = {
    avatar: ['image/jpeg', 'image/png', 'image/webp'],
    cover: ['image/jpeg', 'image/png', 'image/webp'],
    post: ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/webm', 'video/quicktime'],
    story: ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm'],
    album: ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm'],
    video: ['video/mp4', 'video/webm', 'video/quicktime'],
    event: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
    group: ['image/jpeg', 'image/png', 'image/webp'],
    page: ['image/jpeg', 'image/png', 'image/webp'],
    chat: CHAT_EXTENDED_MIMES,
    blog: ['image/jpeg', 'image/png', 'image/webp'],
};

const PURPOSE_DIRS = {
    avatar: 'avatars',
    cover: 'covers',
    post: 'posts',
    story: 'stories',
    album: 'albums',
    video: 'videos',
    event: 'events',
    group: 'communities',
    page: 'communities',
    chat: 'chat',
    blog: 'blog',
};

function sanitizeExt(filename, mimeType) {
    const ext = path.extname(filename || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
    if (ext && ext.length <= 8) return ext;
    const map = {
        'image/jpeg': '.jpg',
        'image/png': '.png',
        'image/webp': '.webp',
        'image/gif': '.gif',
        'video/mp4': '.mp4',
        'video/webm': '.webm',
        'video/quicktime': '.mov',
        'application/pdf': '.pdf',
    };
    return map[mimeType] || '.bin';
}

function validateMediaRule(purpose, mimeType, sizeBytes, platformConfig) {
    if (purpose === 'chat') {
        const allowOthers = Boolean(platformConfig?.chatSettings?.allowOtherFileTypes);
        const allowedChat = allowOthers ? CHAT_EXTENDED_MIMES : CHAT_IMAGE_MIMES;
        if (!allowedChat.includes(mimeType)) {
            throw new Error(allowOthers
                ? `Unsupported chat file type (${mimeType}).`
                : 'Only image attachments are currently enabled in chat.');
        }
        const maxChatMb = Math.max(1, Math.min(50, Number(platformConfig?.chatSettings?.maxChatFileMb) || 5));
        if (sizeBytes > maxChatMb * 1024 * 1024) {
            throw new Error(`Chat attachment exceeds the ${maxChatMb} MB limit.`);
        }
        return;
    }

    const allowed = ALLOWED_MIMES[purpose] || ALLOWED_MIMES.post;
    if (!allowed.includes(mimeType)) {
        throw new Error(`Unsupported file type (${mimeType}) for ${purpose}.`);
    }
    const isVideo = mimeType.startsWith('video/');
    const maxMb = isVideo
        ? (platformConfig?.maxVideoUploadMb || 200)
        : (platformConfig?.maxUploadMb || 25);

    if (sizeBytes > maxMb * 1024 * 1024) {
        throw new Error(`File exceeds maximum allowed size of ${maxMb} MB.`);
    }
}

async function createPresignedUploadIntent({ userId, filename, mimeType, sizeBytes, sha256, purpose = 'post', platformConfig }) {
    validateMediaRule(purpose, mimeType, sizeBytes, platformConfig);

    // Intelligent SHA-256 deduplication
    if (sha256) {
        const existing = await MediaAsset.findOne({ sha256, status: 'attached', mimeType }).lean();
        if (existing) {
            await MediaAsset.updateOne({ _id: existing._id }, { $inc: { refCount: 1 } });
            return {
                deduplicated: true,
                assetId: String(existing._id),
                r2Key: existing.r2Key,
                publicUrl: existing.publicUrl,
                thumbUrl: existing.variants?.thumbUrl || existing.publicUrl,
                uploadUrl: null,
            };
        }
    }

    const dir = PURPOSE_DIRS[purpose] || 'posts';
    const ext = sanitizeExt(filename, mimeType);
    const r2Key = `${dir}/${userId}/${randomUUID()}${ext}`;
    const publicUrl = resolvePublicUrl(r2Key);

    const asset = await MediaAsset.create({
        uploaderId: userId,
        r2Key,
        publicUrl,
        sha256: sha256 || '',
        mimeType,
        sizeBytes,
        purpose,
        status: 'pending',
        refCount: 1,
    });

    const uploadUrl = env.flags.hasR2
        ? await createPresignedPutUrl(r2Key, mimeType, 600)
        : null;

    return {
        deduplicated: false,
        assetId: String(asset._id),
        r2Key,
        publicUrl,
        thumbUrl: publicUrl,
        uploadUrl,
        fallbackEndpoint: '/upload',
    };
}

async function confirmPresignedUpload({ userId, assetId }) {
    const asset = await MediaAsset.findOne({ _id: assetId, uploaderId: userId });
    if (!asset) throw new Error('Media asset not found.');
    if (asset.status === 'attached') return asset.toObject();

    const head = await headR2Object(asset.r2Key);
    if (!head || !head.exists) {
        throw new Error('Uploaded object not found in storage.');
    }

    asset.status = 'attached';
    if (head.contentLength) asset.sizeBytes = head.contentLength;
    await asset.save();
    return asset.toObject();
}

async function handleDirectBufferUpload({ userId, buffer, originalName, declaredMime, purpose = 'post', platformConfig }) {
    const { fileTypeFromBuffer } = await import('file-type');
    const detected = await fileTypeFromBuffer(buffer);
    const mimeType = detected?.mime || declaredMime || 'application/octet-stream';

    validateMediaRule(purpose, mimeType, buffer.length, platformConfig);

    const sha256 = sha256Hex(buffer);
    const existing = await MediaAsset.findOne({ sha256, status: 'attached', mimeType }).lean();
    if (existing) {
        await MediaAsset.updateOne({ _id: existing._id }, { $inc: { refCount: 1 } });
        return {
            assetId: String(existing._id),
            r2Key: existing.r2Key,
            url: existing.publicUrl,
            thumbUrl: existing.variants?.thumbUrl || existing.publicUrl,
            mimeType: existing.mimeType,
            deduplicated: true,
        };
    }

    const dir = PURPOSE_DIRS[purpose] || 'posts';
    const ext = sanitizeExt(originalName, mimeType);
    const baseKey = `${dir}/${userId}/${randomUUID()}`;
    const r2Key = `${baseKey}${ext}`;

    let thumbUrl = '';
    let thumbKey = '';

    // Generate optimized WebP thumbnail for non-GIF images
    if (mimeType.startsWith('image/') && mimeType !== 'image/gif') {
        try {
            const sharp = require('sharp');
            const thumbBuf = await sharp(buffer)
                .rotate()
                .resize(640, 640, { fit: 'inside', withoutEnlargement: true })
                .webp({ quality: 80 })
                .toBuffer();
            thumbKey = `${baseKey}-thumb.webp`;
            const thumbRes = await uploadBufferToR2(thumbKey, thumbBuf, 'image/webp');
            thumbUrl = thumbRes.url;
        } catch (err) {
            console.warn('[Media] Thumbnail generation skipped:', err.message);
        }
    }

    const uploaded = await uploadBufferToR2(r2Key, buffer, mimeType);

    const asset = await MediaAsset.create({
        uploaderId: userId,
        r2Key,
        publicUrl: uploaded.url,
        sha256,
        mimeType,
        sizeBytes: buffer.length,
        purpose,
        status: 'attached',
        refCount: 1,
        variants: {
            thumbKey,
            thumbUrl: thumbUrl || uploaded.url,
            optimizedUrl: uploaded.url,
        },
    });

    return {
        assetId: String(asset._id),
        r2Key,
        url: asset.publicUrl,
        thumbUrl: asset.variants.thumbUrl,
        mimeType: asset.mimeType,
        deduplicated: false,
    };
}

async function releaseMediaAsset(assetId) {
    if (!assetId) return;
    const asset = await MediaAsset.findById(assetId);
    if (!asset || asset.status === 'deleted') return;

    asset.refCount = Math.max(0, (asset.refCount || 1) - 1);
    if (asset.refCount === 0) {
        await deleteR2Object(asset.r2Key).catch((e) => console.warn('[Media] R2 delete error:', e.message));
        if (asset.variants?.thumbKey) {
            await deleteR2Object(asset.variants.thumbKey).catch(() => {});
        }
        asset.status = 'deleted';
    }
    await asset.save();
}

async function cleanupOrphanedMedia() {
    const cutoff = new Date(Date.now() - 60 * 60 * 1000);
    const stalePending = await MediaAsset.find({
        status: 'pending',
        createdAt: { $lt: cutoff },
    }).limit(100);

    let cleaned = 0;
    for (const asset of stalePending) {
        await deleteR2Object(asset.r2Key).catch(() => {});
        asset.status = 'deleted';
        asset.refCount = 0;
        await asset.save();
        cleaned += 1;
    }
    return { cleaned };
}

module.exports = {
    createPresignedUploadIntent,
    confirmPresignedUpload,
    handleDirectBufferUpload,
    releaseMediaAsset,
    cleanupOrphanedMedia,
};
