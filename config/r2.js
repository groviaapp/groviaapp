const fs = require('fs');
const path = require('path');
const {
    S3Client,
    PutObjectCommand,
    GetObjectCommand,
    HeadObjectCommand,
    DeleteObjectCommand,
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const os = require('os');
const env = require('./env');

const localUploadRoot = process.env.VERCEL
    ? path.join(os.tmpdir(), 'babagang-uploads')
    : path.join(__dirname, '..', 'public', 'uploads');

let s3Client = null;
if (env.flags.hasR2) {
    s3Client = new S3Client({
        region: 'auto',
        endpoint: env.r2.endpoint,
        credentials: {
            accessKeyId: env.r2.accessKeyId,
            secretAccessKey: env.r2.secretAccessKey,
        },
        forcePathStyle: true,
    });
}

function resolvePublicUrl(r2Key) {
    if (!r2Key) return '';
    if (!env.flags.hasR2) {
        return `/uploads/${r2Key.replace(/^\/+/, '')}`;
    }
    if (env.r2.publicUrl) {
        return `${env.r2.publicUrl}/${r2Key.replace(/^\/+/, '')}`;
    }
    return `/media/${encodeURIComponent(r2Key)}`;
}

async function createPresignedPutUrl(r2Key, mimeType, expiresIn = 600) {
    if (!s3Client) return null;
    const command = new PutObjectCommand({
        Bucket: env.r2.bucket,
        Key: r2Key,
        ContentType: mimeType,
        CacheControl: 'public, max-age=31536000, immutable',
    });
    return getSignedUrl(s3Client, command, { expiresIn });
}

async function createPresignedGetUrl(r2Key, expiresIn = 3600) {
    if (!s3Client) return resolvePublicUrl(r2Key);
    const command = new GetObjectCommand({
        Bucket: env.r2.bucket,
        Key: r2Key,
    });
    return getSignedUrl(s3Client, command, { expiresIn });
}

async function uploadBufferToR2(r2Key, buffer, mimeType) {
    if (!s3Client) {
        const dest = path.join(localUploadRoot, r2Key);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, buffer);
        return { key: r2Key, url: resolvePublicUrl(r2Key), storage: 'local-fallback' };
    }

    await s3Client.send(new PutObjectCommand({
        Bucket: env.r2.bucket,
        Key: r2Key,
        Body: buffer,
        ContentType: mimeType,
        CacheControl: 'public, max-age=31536000, immutable',
    }));
    return { key: r2Key, url: resolvePublicUrl(r2Key), storage: 'r2' };
}

async function headR2Object(r2Key) {
    if (!s3Client) {
        const dest = path.join(localUploadRoot, r2Key);
        if (!fs.existsSync(dest)) return null;
        const stat = fs.statSync(dest);
        return { contentLength: stat.size, exists: true };
    }
    try {
        const res = await s3Client.send(new HeadObjectCommand({
            Bucket: env.r2.bucket,
            Key: r2Key,
        }));
        return {
            exists: true,
            contentLength: res.ContentLength || 0,
            contentType: res.ContentType || '',
        };
    } catch {
        return null;
    }
}

async function getR2ObjectStream(r2Key, rangeHeader = null) {
    if (!s3Client) {
        const dest = path.join(localUploadRoot, r2Key);
        if (!fs.existsSync(dest)) return null;
        const stat = fs.statSync(dest);
        if (rangeHeader) {
            const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
            if (match) {
                const start = match[1] ? parseInt(match[1], 10) : 0;
                const end = match[2] ? Math.min(parseInt(match[2], 10), stat.size - 1) : stat.size - 1;
                return {
                    stream: fs.createReadStream(dest, { start, end }),
                    totalSize: stat.size,
                    start,
                    end,
                    isPartial: true,
                };
            }
        }
        return {
            stream: fs.createReadStream(dest),
            totalSize: stat.size,
            isPartial: false,
        };
    }

    const params = { Bucket: env.r2.bucket, Key: r2Key };
    if (rangeHeader) params.Range = rangeHeader;
    const res = await s3Client.send(new GetObjectCommand(params));
    return {
        stream: res.Body,
        contentType: res.ContentType,
        contentLength: res.ContentLength,
        contentRange: res.ContentRange,
        isPartial: Boolean(res.ContentRange),
    };
}

async function deleteR2Object(r2Key) {
    if (!r2Key) return;
    if (!s3Client) {
        const dest = path.join(localUploadRoot, r2Key);
        if (fs.existsSync(dest)) fs.unlinkSync(dest);
        return;
    }
    await s3Client.send(new DeleteObjectCommand({
        Bucket: env.r2.bucket,
        Key: r2Key,
    }));
}

module.exports = {
    s3Client,
    localUploadRoot,
    resolvePublicUrl,
    createPresignedPutUrl,
    createPresignedGetUrl,
    uploadBufferToR2,
    headR2Object,
    getR2ObjectStream,
    deleteR2Object,
};
