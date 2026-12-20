'use strict';

const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { hasMinRole } = require('../config/permissions');
const { buildSystemObject } = require('../middleware/sngineContext');
const { getAdminViewData } = require('../services/sngineAdminService');

const router = express.Router();

function requirePanelRole(minRole) {
    return (req, res, next) => {
        if (!req.user) {
            return res.redirect(`/signin?next=${encodeURIComponent(req.originalUrl)}`);
        }
        if (!hasMinRole(req.user, minRole)) {
            return res.status(403).renderNova('404.tpl', {
                page: '404',
                page_title: 'Access Denied — Grovia',
                message: 'Administrator privileges are required to access this control panel.',
            }, 403);
        }
        return next();
    };
}

async function handlePanelRequest(req, res, next, panelUrl) {
    try {
        const view = String(req.params.view || 'dashboard').replace(/[^a-zA-Z0-9_-]/g, '') || 'dashboard';
        const subView = String(req.params.sub_view || '').replace(/[^a-zA-Z0-9_-]/g, '');
        const id = req.params.id ? String(req.params.id) : '';
        const cfg = req.platformConfig || {};
        const system = buildSystemObject(req, cfg);
        const data = await getAdminViewData(req, view, subView, id, system);

        const titleSuffix = view === 'dashboard'
            ? 'Admin Control Panel'
            : `${view.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}${subView ? ' · ' + subView.replace(/_/g, ' ') : ''}`;

        return res.renderNova('admin.tpl', {
            ...data,
            page: 'admin',
            view,
            sub_view: subView,
            id,
            control_panel: { url: panelUrl },
            page_title: `${titleSuffix} — Grovia`,
        });
    } catch (err) {
        return next(err);
    }
}

// Redirect legacy /admin straight to exact Sngine AdminCP
router.get('/admin', requireAuth, requirePanelRole('moderator'), (req, res) => {
    const dest = hasMinRole(req.user, 'admin') ? '/admincp' : '/modcp';
    return res.redirect(dest);
});

// Exact Sngine AdminCP routes (all 143+ views & subviews)
router.get('/admincp', requireAuth, requirePanelRole('admin'), (req, res, next) => handlePanelRequest(req, res, next, 'admincp'));
router.get('/admincp/:view', requireAuth, requirePanelRole('admin'), (req, res, next) => handlePanelRequest(req, res, next, 'admincp'));
router.get('/admincp/:view/:sub_view', requireAuth, requirePanelRole('admin'), (req, res, next) => handlePanelRequest(req, res, next, 'admincp'));
router.get('/admincp/:view/:sub_view/:id', requireAuth, requirePanelRole('admin'), (req, res, next) => handlePanelRequest(req, res, next, 'admincp'));

// Exact Sngine ModCP routes
router.get('/modcp', requireAuth, requirePanelRole('moderator'), (req, res, next) => handlePanelRequest(req, res, next, 'modcp'));
router.get('/modcp/:view', requireAuth, requirePanelRole('moderator'), (req, res, next) => handlePanelRequest(req, res, next, 'modcp'));
router.get('/modcp/:view/:sub_view', requireAuth, requirePanelRole('moderator'), (req, res, next) => handlePanelRequest(req, res, next, 'modcp'));
router.get('/modcp/:view/:sub_view/:id', requireAuth, requirePanelRole('moderator'), (req, res, next) => handlePanelRequest(req, res, next, 'modcp'));

module.exports = router;
