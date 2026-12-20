const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const toInt = (val, fallback) => {
    const parsed = parseInt(val, 10);
    return Number.isFinite(parsed) ? parsed : fallback;
};

const env = {
    nodeEnv: process.env.NODE_ENV || 'development',
    isProd: process.env.NODE_ENV === 'production',
    port: toInt(process.env.PORT, 3000),
    appUrl: (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, ''),
    sessionSecret: process.env.SESSION_SECRET || 'social-dev-session-secret-change-in-prod',
    twoFactorKey: process.env.TWO_FACTOR_ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',

    mongodbUri: process.env.MONGODB_URI || '',

    r2: {
        accountId: process.env.R2_ACCOUNT_ID || '',
        accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
        bucket: process.env.R2_BUCKET_NAME || 'babagang-media',
        publicUrl: (process.env.R2_PUBLIC_URL || '').replace(/\/+$/, ''),
        endpoint: process.env.R2_ENDPOINT || (process.env.R2_ACCOUNT_ID ? `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : ''),
    },

    pusher: {
        appId: process.env.PUSHER_APP_ID || '',
        key: process.env.PUSHER_KEY || '',
        secret: process.env.PUSHER_SECRET || '',
        cluster: process.env.PUSHER_CLUSTER || 'mt1',
    },

    smtp: {
        host: process.env.SMTP_HOST || '',
        port: toInt(process.env.SMTP_PORT, 587),
        user: process.env.SMTP_USER || '',
        pass: process.env.SMTP_PASS || '',
        from: process.env.SMTP_FROM || 'Grovia <no-reply@mygrovia.com>',
    },

    paystack: {
        publicKey: process.env.PAYSTACK_PUBLIC_KEY || '',
        secretKey: process.env.PAYSTACK_SECRET_KEY || '',
    },
};

env.flags = {
    hasMongo: Boolean(env.mongodbUri),
    hasR2: Boolean(env.r2.endpoint && env.r2.accessKeyId && env.r2.secretAccessKey && env.r2.bucket),
    hasPusher: Boolean(env.pusher.appId && env.pusher.key && env.pusher.secret && env.pusher.cluster),
    hasSmtp: Boolean(env.smtp.host && env.smtp.user && env.smtp.pass),
};

module.exports = env;
