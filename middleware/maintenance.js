const { hasMinRole } = require('../config/permissions');

const BYPASS_PREFIXES = ['/offline', '/auth', '/admin', '/css', '/js', '/images', '/vendor', '/uploads', '/favicon.ico'];

function maintenanceGuard(req, res, next) {
    const cfg = req.platformConfig;
    if (!cfg || !cfg.maintenanceMode) {
        return next();
    }
    if (BYPASS_PREFIXES.some((prefix) => req.path === prefix || req.path.startsWith(`${prefix}/`))) {
        return next();
    }
    if (req.user && hasMinRole(req.user, 'admin')) {
        return next();
    }
    if (req.originalUrl.startsWith('/api/')) {
        return res.status(503).json({ ok: false, error: cfg.maintenanceMessage || 'Under maintenance.' });
    }
    return res.status(503).render('offline', {
        isMaintenance: true,
        maintenanceMessage: cfg.maintenanceMessage || 'Hang on! We are under maintenance!',
    });
}

module.exports = { maintenanceGuard };
