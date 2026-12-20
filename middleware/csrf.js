const crypto = require('crypto');

function ensureCsrfToken(req) {
    if (!req.session) return '';
    if (!req.session.csrfToken) {
        req.session.csrfToken = crypto.randomBytes(24).toString('hex');
    }
    return req.session.csrfToken;
}

function verifyCsrf(req, res, next) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
        return next();
    }
    if (!req.session) {
        return next();
    }
    if (req.originalUrl.startsWith('/api/v1/')) {
        return next();
    }
    const expected = ensureCsrfToken(req);
    const rawHeader = req.get('x-csrf-token') || '';
    const headerToken = rawHeader.includes(',')
        ? rawHeader.split(',').map((s) => s.trim()).find(Boolean) || ''
        : rawHeader.trim();
    const provided = headerToken
        || (req.body && (req.body._csrf || req.body.secret))
        || (req.query && (req.query._csrf || req.query.secret))
        || '';

    if (!provided || typeof provided !== 'string' || provided.length !== expected.length) {
        if (req.originalUrl.startsWith('/api/') || req.xhr || req.accepts('json') === 'json') {
            return res.status(403).json({ ok: false, error: 'Invalid or missing CSRF token.' });
        }
        return res.status(403).send('Invalid or missing CSRF token. Please refresh and try again.');
    }

    const ok = crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
    if (!ok) {
        if (req.originalUrl.startsWith('/api/') || req.xhr || req.accepts('json') === 'json') {
            return res.status(403).json({ ok: false, error: 'CSRF token mismatch.' });
        }
        return res.status(403).send('CSRF token mismatch. Please refresh and try again.');
    }

    return next();
}

module.exports = { ensureCsrfToken, verifyCsrf };
