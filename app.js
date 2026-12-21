const path = require('path');
const zlib = require('zlib');
const express = require('express');
const helmet = require('helmet');
const session = require('express-session');
const { MongoStore } = require('connect-mongo');
const cookieParser = require('cookie-parser');
const upload = require('express-fileupload');

const env = require('./config/env');
const { connectDB, isDbConnected, mongoose } = require('./config/db');
const { getR2ObjectStream } = require('./config/r2');
const { PERMISSIONS } = require('./config/permissions');
const { attachUser, requireAuth } = require('./middleware/auth');
const { verifyCsrf } = require('./middleware/csrf');
const { maintenanceGuard } = require('./middleware/maintenance');
const { readOnlyGuard, requirePermission } = require('./middleware/rbac');
const { uploadLimiter } = require('./middleware/rateLimit');
const { handleDirectBufferUpload } = require('./services/mediaService');
const { getUnreadSummary } = require('./services/notificationService');
const { ensureRoleDefinitionsSeeded } = require('./services/adminService');
const { startCleanupJobs } = require('./jobs/cleanupJobs');

const indexRoutes = require('./routes/index');
const authRoutes = require('./routes/auth');
const apiRoutes = require('./routes/api');
const adminRoutes = require('./routes/admin');
const pusherRoutes = require('./routes/pusher');
const { sngineContextMiddleware } = require('./middleware/sngineContext');
const sngineAdminRoutes = require('./routes/sngineAdmin');
const sngineAjaxRoutes = require('./routes/sngineAjax');
const sngineMobileApiRoutes = require('./routes/sngineMobileApi');
const snginePagesRoutes = require('./routes/snginePages');
const { seedSngineDefaults } = require('./services/sngineSeedDefaults');

const app = express();

app.set('trust proxy', 1);
app.set('views', path.join(__dirname, 'views'));
app.set('view engine', 'ejs');

app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: [
                "'self'",
                "'unsafe-inline'",
                "'unsafe-eval'",
                'https://js.pusher.com',
                'https://js.paystack.co',
                'https://cdnjs.cloudflare.com',
                'https://cdn.jsdelivr.net',
                'https://maps.googleapis.com',
            ],
            scriptSrcAttr: ["'unsafe-inline'"],
            styleSrc: [
                "'self'",
                "'unsafe-inline'",
                'https://fonts.googleapis.com',
                'https://cdnjs.cloudflare.com',
                'https://cdn.jsdelivr.net',
            ],
            fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com', 'https://cdnjs.cloudflare.com'],
            imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
            mediaSrc: ["'self'", 'blob:', 'https:'],
            workerSrc: ["'self'", 'blob:'],
            connectSrc: ["'self'", 'https:', 'wss:'],
            frameSrc: [
                "'self'",
                'https:',
            ],
        },
    },
    crossOriginEmbedderPolicy: false,
}));

// Fast zero-dependency gzip compression for HTML/JSON/CSS/JS/SVG responses
app.use((req, res, next) => {
    const ae = String(req.headers['accept-encoding'] || '');
    if (!ae.includes('gzip') || req.method === 'HEAD') return next();
    const origSend = res.send.bind(res);
    res.send = (body) => {
        if (res.headersSent || res.getHeader('Content-Encoding')) return origSend(body);
        const ct = String(res.getHeader('Content-Type') || '');
        const isCompressible = /text\/|application\/(json|javascript|xml)|image\/svg\+xml/i.test(ct)
            || (typeof body === 'string' && (!ct || ct.startsWith('text/')));
        if (!isCompressible) return origSend(body);
        const buf = Buffer.isBuffer(body)
            ? body
            : (typeof body === 'string' ? Buffer.from(body, 'utf8') : null);
        if (!buf || buf.length < 1024) return origSend(body);
        zlib.gzip(buf, { level: 6 }, (err, compressed) => {
            if (err || compressed.length >= buf.length) return origSend(body);
            res.setHeader('Content-Encoding', 'gzip');
            res.setHeader('Vary', 'Accept-Encoding');
            res.setHeader('Content-Length', String(compressed.length));
            return origSend(compressed);
        });
        return res;
    };
    return next();
});

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(cookieParser());
const fileUploadMiddleware = upload({
    limits: { fileSize: 200 * 1024 * 1024 },
    abortOnLimit: true,
});
app.use((req, res, next) => {
    const ct = String(req.headers['content-type'] || '');
    if (ct.includes('multipart/form-data')) return fileUploadMiddleware(req, res, next);
    return next();
});

const staticRoot = path.join(__dirname, String.fromCharCode(112, 117, 98, 108, 105, 99));

app.get('/sw.js', (req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Service-Worker-Allowed', '/');
    return res.sendFile(path.join(staticRoot, 'sw.js'));
});

app.get('/manifest.webmanifest', (req, res) => {
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.sendFile(path.join(staticRoot, 'manifest.webmanifest'));
});

app.get('/images/flags/:code.svg', (req, res) => {
    const fs = require('fs');
    const clean = String(req.params.code || 'globe').toLowerCase().replace(/[^a-z]/g, '').slice(0, 8) || 'globe';
    const file = path.join(staticRoot, 'images', 'flags', `${clean}.svg`);
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=604800');
    if (fs.existsSync(file)) return res.sendFile(file);
    if (/^[a-z]{2}$/.test(clean)) {
        const up = clean.toUpperCase();
        return res.send(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 20"><defs><linearGradient id="fg" x1="0" y1="0" x2="30" y2="20" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#0f6fec"/><stop offset="1" stop-color="#1d4ed8"/></linearGradient></defs><rect width="30" height="20" fill="url(#fg)"/><text x="15" y="13.8" text-anchor="middle" font-family="system-ui,sans-serif" font-size="10.5" font-weight="700" fill="#ffffff">${up}</text></svg>`);
    }
    return res.sendFile(path.join(staticRoot, 'images', 'flags', 'globe.svg'));
});

// Mount Nova & Sngine-compatible static asset aliases (active in both local and Vercel runtimes)
app.use('/nova/dist', express.static(path.join(staticRoot, 'nova', 'dist'), { maxAge: '365d', immutable: true }));
app.use('/nova', express.static(path.join(staticRoot, 'nova'), { maxAge: '7d' }));
app.use('/content/themes/nova', express.static(path.join(staticRoot, 'nova'), { maxAge: '7d' }));
app.use('/includes/assets', express.static(path.join(staticRoot, 'nova', 'assets'), { maxAge: '7d' }));
app.use('/node_modules', express.static(path.join(staticRoot, 'nova', 'vendor'), { maxAge: '7d' }));
app.use(express.static(staticRoot, { maxAge: '1d' }));

// Ensure DB + RBAC initialization runs before session store lookup on serverless cold starts
app.use(async (req, res, next) => {
    if (!isDbConnected() && env.flags.hasMongo) {
        try {
            await ensureReady();
        } catch (err) {
            console.warn('[App] Database cold-start warning:', err.message);
        }
    }
    return next();
});

const sessionOptions = {
    name: 'social.sid',
    secret: env.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: env.isProd,
        maxAge: 24 * 60 * 60 * 1000,
    },
};

const fallbackSessionMiddleware = session({ ...sessionOptions });
let mongoSessionMiddleware = null;

function getSessionMiddleware() {
    if (mongoSessionMiddleware) return mongoSessionMiddleware;
    if (!env.flags.hasMongo || !isDbConnected()) return fallbackSessionMiddleware;
    try {
        const client = mongoose.connection.getClient();
        const store = MongoStore.create({
            client,
            collectionName: 'sessions',
            ttl: 30 * 24 * 60 * 60,
            touchAfter: 24 * 3600,
            autoRemove: 'native',
        });
        if (store.collectionP && typeof store.collectionP.catch === 'function') {
            store.collectionP.catch((err) => {
                console.warn('[SessionStore] Non-fatal init error:', err.message);
            });
        }
        store.on('error', (err) => {
            console.warn('[SessionStore] Store error:', err.message);
        });
        const origTouch = store.touch ? store.touch.bind(store) : null;
        if (origTouch) {
            store.touch = (sid, sessionData, cb) => {
                origTouch(sid, sessionData, (err) => {
                    if (err && /unable to find the session to touch/i.test(String(err.message || ''))) {
                        return cb ? cb() : undefined;
                    }
                    return cb ? cb(err) : undefined;
                });
            };
        }
        mongoSessionMiddleware = session({
            ...sessionOptions,
            store,
        });
        return mongoSessionMiddleware;
    } catch (err) {
        console.warn('[SessionStore] Falling back to memory session store:', err.message);
        return fallbackSessionMiddleware;
    }
}

app.use((req, res, next) => getSessionMiddleware()(req, res, next));

app.use(attachUser);
app.use(maintenanceGuard);
app.use(readOnlyGuard);
app.use(verifyCsrf);
app.use(sngineContextMiddleware);

// R2 range-capable media proxy (for private buckets or when R2_PUBLIC_URL is unset)
app.get('/media/:key', async (req, res, next) => {
    try {
        const key = decodeURIComponent(req.params.key || '');
        if (!key || key.includes('..')) return res.status(400).send('Invalid media key');
        const range = req.headers.range || null;
        const obj = await getR2ObjectStream(key, range);
        if (!obj) return res.status(404).send('Media not found');

        if (obj.contentType) res.setHeader('Content-Type', obj.contentType);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');

        if (obj.isPartial) {
            res.status(206);
            if (obj.contentRange) res.setHeader('Content-Range', obj.contentRange);
            else if (obj.totalSize) res.setHeader('Content-Range', `bytes ${obj.start}-${obj.end}/${obj.totalSize}`);
            if (obj.totalSize && obj.end !== undefined) res.setHeader('Content-Length', obj.end - obj.start + 1);
            else if (obj.contentLength) res.setHeader('Content-Length', obj.contentLength);
        } else if (obj.contentLength || obj.totalSize) {
            res.setHeader('Content-Length', obj.contentLength || obj.totalSize);
        }
        return obj.stream.pipe(res);
    } catch (err) {
        return next(err);
    }
});

// Direct Dropzone /upload compatibility endpoint (from public/js/functions.js)
app.post('/upload', requireAuth, requirePermission(PERMISSIONS.MEDIA_UPLOAD), uploadLimiter, async (req, res) => {
    try {
        const file = req.files && (req.files.file || Object.values(req.files)[0]);
        if (!file) return res.status(400).json({ ok: false, error: 'No file uploaded.' });
        const purpose = req.body.purpose || req.query.purpose || 'post';
        const uploaded = await handleDirectBufferUpload({
            userId: req.user._id,
            buffer: file.data,
            originalName: file.name,
            declaredMime: file.mimetype,
            purpose,
            platformConfig: req.platformConfig,
        });
        return res.json({ ok: true, ...uploaded });
    } catch (err) {
        return res.status(400).json({ ok: false, error: err.message });
    }
});

app.use('/auth', authRoutes);
app.use('/api/v1', sngineMobileApiRoutes);
app.use('/api', apiRoutes);
app.use('/includes/ajax', sngineAjaxRoutes);
app.use('/pusher', pusherRoutes);
app.use('/', sngineAdminRoutes);
app.use('/admin', adminRoutes);
app.use('/', snginePagesRoutes);
app.use('/', indexRoutes);

async function renderError404(req, res, status = 404) {
    let navNotifications = [];
    let navUnreadCount = 0;
    if (req.user && isDbConnected()) {
        try {
            const summary = await getUnreadSummary(req.user._id, 6);
            navNotifications = summary.items || [];
            navUnreadCount = summary.unreadCount || 0;
        } catch { }
    }
    return res.status(status).render('error-404', { statusCode: String(status), navNotifications, navUnreadCount });
}

// 404 Catch-All using existing error-404.ejs
app.use((req, res) => {
    if (req.originalUrl.startsWith('/api/')) {
        return res.status(404).json({ ok: false, error: 'Endpoint not found.' });
    }
    return renderError404(req, res, 404);
});

// Central error handler
app.use((err, req, res, next) => {
    console.error('[App Error]', err);
    if (res.headersSent) {
        return next(err);
    }
    const status = err.status || 500;
    if (req.originalUrl.startsWith('/api/')) {
        return res.status(status).json({ ok: false, error: env.isProd ? 'Server error.' : err.message });
    }
    return renderError404(req, res, status);
});

let readyPromise = null;

async function ensureReady() {
    if (isDbConnected()) return true;
    if (readyPromise) return readyPromise;
    readyPromise = (async () => {
        const dbOk = await connectDB();
        if (dbOk) {
            await ensureRoleDefinitionsSeeded();
            await seedSngineDefaults().catch((err) => console.warn('[SngineSeedDefaults]', err.message));
            if (!process.env.VERCEL) {
                startCleanupJobs();
            }
        } else {
            readyPromise = null;
        }
        return dbOk;
    })().catch((err) => {
        readyPromise = null;
        throw err;
    });
    return readyPromise;
}

async function bootstrap() {
    await ensureReady();
    console.log(`[Config] MongoDB=${isDbConnected()} | R2=${env.flags.hasR2} | Pusher=${env.flags.hasPusher} | SMTP=${env.flags.hasSmtp}`);

    if (require.main === module) {
        const http = require('http').createServer(app);
        http.listen(env.port, () => {
            console.log(`Server running on port ${env.port}`);
            console.log(`http://localhost:${env.port}`);
        });
    }
}

if (!process.env.VERCEL) {
    bootstrap();
}

module.exports = app;
module.exports.ensureReady = ensureReady;
