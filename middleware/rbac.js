const {
    ROLE_LEVELS,
    GROUP_ROLE_LEVELS,
    PAGE_ROLE_LEVELS,
    can,
    hasMinRole,
} = require('../config/permissions');
const { GroupMember, Page } = require('../models');
const { isJsonRequest } = require('./auth');

function denyAccess(req, res, message = 'Insufficient permissions.') {
    if (isJsonRequest(req)) {
        return res.status(403).json({ ok: false, error: message });
    }
    return res.status(403).render('error-404', {
        statusCode: 403,
        errorTitle: 'Access Denied',
        errorMessage: message,
    });
}

function requirePermission(...permissions) {
    return (req, res, next) => {
        if (!req.user) {
            return isJsonRequest(req)
                ? res.status(401).json({ ok: false, error: 'Authentication required.' })
                : res.redirect('/sign-in');
        }
        const ok = permissions.every((perm) => can(req.user, perm, req.roleDefinitionsMap));
        if (!ok) {
            return denyAccess(req, res, `Missing required permission: ${permissions.join(', ')}`);
        }
        return next();
    };
}

function requireAnyPermission(...permissions) {
    return (req, res, next) => {
        if (!req.user) {
            return isJsonRequest(req)
                ? res.status(401).json({ ok: false, error: 'Authentication required.' })
                : res.redirect('/sign-in');
        }
        const ok = permissions.some((perm) => can(req.user, perm, req.roleDefinitionsMap));
        if (!ok) {
            return denyAccess(req, res, 'You do not have permission to perform this action.');
        }
        return next();
    };
}

function requireRole(...roles) {
    return (req, res, next) => {
        if (!req.user) {
            return isJsonRequest(req)
                ? res.status(401).json({ ok: false, error: 'Authentication required.' })
                : res.redirect('/sign-in');
        }
        if (!roles.includes(req.user.role)) {
            return denyAccess(req, res, 'Role authorization failed.');
        }
        return next();
    };
}

function requireMinRole(minRole) {
    return (req, res, next) => {
        if (!req.user) {
            return isJsonRequest(req)
                ? res.status(401).json({ ok: false, error: 'Authentication required.' })
                : res.redirect('/sign-in');
        }
        if (!hasMinRole(req.user, minRole)) {
            return denyAccess(req, res, `Requires ${minRole} role or higher.`);
        }
        return next();
    };
}

function requireOwnershipOrPerm(loaderFn, fallbackPermission, ownerField = 'authorId') {
    return async (req, res, next) => {
        try {
            if (!req.user) {
                return isJsonRequest(req)
                    ? res.status(401).json({ ok: false, error: 'Authentication required.' })
                    : res.redirect('/sign-in');
            }
            const resource = await loaderFn(req);
            if (!resource) {
                return isJsonRequest(req)
                    ? res.status(404).json({ ok: false, error: 'Resource not found.' })
                    : res.status(404).render('error-404', {});
            }
            req.targetResource = resource;

            const ownerVal = resource[ownerField] || resource.ownerId || resource.creatorId || resource.userId;
            const isOwner = ownerVal && String(ownerVal) === String(req.user._id);
            const hasPerm = fallbackPermission && can(req.user, fallbackPermission, req.roleDefinitionsMap);

            if (!isOwner && !hasPerm) {
                return denyAccess(req, res, 'You do not own this resource.');
            }
            return next();
        } catch (err) {
            return next(err);
        }
    };
}

function requireGroupRole(minGroupRole = 'member') {
    return async (req, res, next) => {
        try {
            if (!req.user) {
                return res.status(401).json({ ok: false, error: 'Authentication required.' });
            }
            const groupId = req.params.groupId || req.params.id || req.body.groupId;
            if (can(req.user, 'group:moderate:any', req.roleDefinitionsMap)) {
                return next();
            }
            const membership = await GroupMember.findOne({ groupId, userId: req.user._id, status: 'active' }).lean();
            if (!membership) {
                return denyAccess(req, res, 'Active group membership required.');
            }
            const userLevel = GROUP_ROLE_LEVELS[membership.role] || 0;
            const reqLevel = GROUP_ROLE_LEVELS[minGroupRole] || 0;
            if (userLevel < reqLevel) {
                return denyAccess(req, res, `Requires group ${minGroupRole} privileges.`);
            }
            req.groupMembership = membership;
            return next();
        } catch (err) {
            return next(err);
        }
    };
}

function requirePageRole(minPageRole = 'editor') {
    return async (req, res, next) => {
        try {
            if (!req.user) {
                return res.status(401).json({ ok: false, error: 'Authentication required.' });
            }
            const pageId = req.params.pageId || req.params.id || req.body.pageId;
            if (can(req.user, 'page:moderate:any', req.roleDefinitionsMap)) {
                return next();
            }
            const page = await Page.findById(pageId).lean();
            if (!page) return res.status(404).json({ ok: false, error: 'Page not found.' });
            if (String(page.ownerId) === String(req.user._id)) return next();

            const entry = (page.roles || []).find((r) => String(r.userId) === String(req.user._id));
            const userLevel = entry ? (PAGE_ROLE_LEVELS[entry.role] || 0) : 0;
            const reqLevel = PAGE_ROLE_LEVELS[minPageRole] || 0;
            if (userLevel < reqLevel) {
                return denyAccess(req, res, `Requires page ${minPageRole} privileges.`);
            }
            req.pageDoc = page;
            return next();
        } catch (err) {
            return next(err);
        }
    };
}

function canModifyTargetRole(actor, targetUser, nextRole) {
    const actorLevel = ROLE_LEVELS[actor.role] || 0;
    const targetCurrentLevel = ROLE_LEVELS[targetUser.role] || 0;
    const nextLevel = ROLE_LEVELS[nextRole] || 0;

    if (actor.role === 'super_admin') return true;
    if (targetUser.role === 'super_admin' || nextRole === 'super_admin') return false;
    // Admins can assign up to moderator/editor, cannot demote/promote another admin unless super_admin
    if (actor.role === 'admin') {
        return targetCurrentLevel < ROLE_LEVELS.admin && nextLevel < ROLE_LEVELS.admin;
    }
    return actorLevel > targetCurrentLevel && actorLevel > nextLevel;
}

function readOnlyGuard(req, res, next) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    if (!req.platformConfig || !req.platformConfig.readOnlyMode) return next();
    if (req.user && hasMinRole(req.user, 'admin')) return next();
    if (req.originalUrl.startsWith('/auth/logout')) return next();

    if (isJsonRequest(req)) {
        return res.status(503).json({ ok: false, error: 'Platform is temporarily in read-only mode.' });
    }
    return res.status(503).render('offline', {});
}

module.exports = {
    requirePermission,
    requireAnyPermission,
    requireRole,
    requireMinRole,
    requireOwnershipOrPerm,
    requireGroupRole,
    requirePageRole,
    canModifyTargetRole,
    readOnlyGuard,
    denyAccess,
};
