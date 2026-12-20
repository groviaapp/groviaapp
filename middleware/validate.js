function validateBody(schema) {
    return (req, res, next) => {
        const result = schema.safeParse(req.body);
        if (!result.success) {
            const firstMsg = result.error.issues[0]?.message || 'Invalid input';
            if (req.originalUrl.startsWith('/api/') || req.xhr || (req.headers.accept && req.headers.accept.includes('application/json') && !req.headers.accept.includes('text/html'))) {
                return res.status(400).json({ ok: false, error: firstMsg, issues: result.error.issues });
            }
            return res.status(400).send(firstMsg);
        }
        req.validated = result.data;
        return next();
    };
}

module.exports = { validateBody };
