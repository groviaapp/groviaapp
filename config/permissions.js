const ROLE_LEVELS = Object.freeze({
    guest: 0,
    user: 10,
    editor: 20,
    moderator: 30,
    admin: 40,
    super_admin: 50,
});

const GROUP_ROLE_LEVELS = Object.freeze({
    member: 10,
    moderator: 20,
    admin: 30,
    owner: 40,
});

const PAGE_ROLE_LEVELS = Object.freeze({
    analyst: 10,
    editor: 20,
    owner: 30,
});

const PERMISSIONS = Object.freeze({
    // Content & Media
    POST_CREATE: 'post:create',
    POST_EDIT_OWN: 'post:edit:own',
    POST_DELETE_OWN: 'post:delete:own',
    POST_MODERATE_ANY: 'post:moderate:any',
    COMMENT_CREATE: 'comment:create',
    COMMENT_DELETE_OWN: 'comment:delete:own',
    COMMENT_MODERATE_ANY: 'comment:moderate:any',
    STORY_CREATE: 'story:create',
    STORY_DELETE_OWN: 'story:delete:own',
    STORY_MODERATE_ANY: 'story:moderate:any',
    MEDIA_UPLOAD: 'media:upload',
    MEDIA_DELETE_OWN: 'media:delete:own',
    MEDIA_PURGE_ANY: 'media:purge:any',
    R2_MANAGE: 'r2:manage',

    // Social & Communities
    CONNECTION_MANAGE: 'connection:manage',
    GROUP_CREATE: 'group:create',
    GROUP_MANAGE_OWN: 'group:manage:own',
    GROUP_MODERATE_ANY: 'group:moderate:any',
    GROUP_VERIFY: 'group:verify',
    PAGE_CREATE: 'page:create',
    PAGE_MANAGE_OWN: 'page:manage:own',
    PAGE_MODERATE_ANY: 'page:moderate:any',
    PAGE_VERIFY: 'page:verify',
    EVENT_CREATE: 'event:create',
    EVENT_MANAGE_OWN: 'event:manage:own',
    EVENT_MODERATE_ANY: 'event:moderate:any',

    // Users, Reports & CMS
    USER_READ_PUBLIC: 'user:read:public',
    USER_EDIT_OWN: 'user:edit:own',
    USER_VERIFY: 'user:verify',
    USER_PRO_GRANT: 'user:pro:grant',
    USER_SUSPEND: 'user:suspend',
    USER_BAN: 'user:ban',
    USER_ROLE_ASSIGN: 'user:role:assign',
    REPORT_CREATE: 'report:create',
    REPORT_READ: 'report:read',
    REPORT_RESOLVE: 'report:resolve',
    CMS_BLOG_MANAGE: 'cms:blog:manage',
    CMS_HELP_MANAGE: 'cms:help:manage',
    CMS_LEGAL_MANAGE: 'cms:legal:manage',
    CMS_SPONSORED_MANAGE: 'cms:sponsored:manage',

    // Admin Operations
    ADMIN_DASHBOARD_VIEW: 'admin:dashboard:view',
    ADMIN_AUDIT_READ: 'admin:audit:read',
    ADMIN_BROADCAST_SEND: 'admin:broadcast:send',
    ADMIN_CONFIG_EDIT: 'admin:config:edit',
    ADMIN_MAINTENANCE_TOGGLE: 'admin:maintenance:toggle',
    ADMIN_RBAC_MANAGE: 'admin:rbac:manage',
    ADMIN_SUPER_MANAGE: 'admin:super:manage',
});

const ALL_PERMISSIONS = Object.freeze(Object.values(PERMISSIONS));

const USER_BASE_PERMISSIONS = [
    PERMISSIONS.POST_CREATE,
    PERMISSIONS.POST_EDIT_OWN,
    PERMISSIONS.POST_DELETE_OWN,
    PERMISSIONS.COMMENT_CREATE,
    PERMISSIONS.COMMENT_DELETE_OWN,
    PERMISSIONS.STORY_CREATE,
    PERMISSIONS.STORY_DELETE_OWN,
    PERMISSIONS.MEDIA_UPLOAD,
    PERMISSIONS.MEDIA_DELETE_OWN,
    PERMISSIONS.CONNECTION_MANAGE,
    PERMISSIONS.GROUP_CREATE,
    PERMISSIONS.GROUP_MANAGE_OWN,
    PERMISSIONS.PAGE_CREATE,
    PERMISSIONS.PAGE_MANAGE_OWN,
    PERMISSIONS.EVENT_CREATE,
    PERMISSIONS.EVENT_MANAGE_OWN,
    PERMISSIONS.USER_READ_PUBLIC,
    PERMISSIONS.USER_EDIT_OWN,
    PERMISSIONS.REPORT_CREATE,
];

const EDITOR_PERMISSIONS = [
    ...USER_BASE_PERMISSIONS,
    PERMISSIONS.ADMIN_DASHBOARD_VIEW,
    PERMISSIONS.CMS_BLOG_MANAGE,
    PERMISSIONS.CMS_HELP_MANAGE,
    PERMISSIONS.CMS_LEGAL_MANAGE,
    PERMISSIONS.CMS_SPONSORED_MANAGE,
];

const MODERATOR_PERMISSIONS = [
    ...USER_BASE_PERMISSIONS,
    PERMISSIONS.ADMIN_DASHBOARD_VIEW,
    PERMISSIONS.REPORT_READ,
    PERMISSIONS.REPORT_RESOLVE,
    PERMISSIONS.POST_MODERATE_ANY,
    PERMISSIONS.COMMENT_MODERATE_ANY,
    PERMISSIONS.STORY_MODERATE_ANY,
    PERMISSIONS.GROUP_MODERATE_ANY,
    PERMISSIONS.PAGE_MODERATE_ANY,
    PERMISSIONS.EVENT_MODERATE_ANY,
    PERMISSIONS.MEDIA_PURGE_ANY,
    PERMISSIONS.USER_SUSPEND,
];

const ADMIN_PERMISSIONS = Array.from(new Set([
    ...MODERATOR_PERMISSIONS,
    ...EDITOR_PERMISSIONS,
    PERMISSIONS.USER_VERIFY,
    PERMISSIONS.USER_PRO_GRANT,
    PERMISSIONS.USER_BAN,
    PERMISSIONS.USER_ROLE_ASSIGN,
    PERMISSIONS.GROUP_VERIFY,
    PERMISSIONS.PAGE_VERIFY,
    PERMISSIONS.R2_MANAGE,
    PERMISSIONS.ADMIN_AUDIT_READ,
    PERMISSIONS.ADMIN_BROADCAST_SEND,
    PERMISSIONS.ADMIN_CONFIG_EDIT,
    PERMISSIONS.ADMIN_MAINTENANCE_TOGGLE,
]));

const DEFAULT_ROLE_PERMISSIONS = Object.freeze({
    guest: [PERMISSIONS.USER_READ_PUBLIC],
    user: USER_BASE_PERMISSIONS,
    editor: EDITOR_PERMISSIONS,
    moderator: MODERATOR_PERMISSIONS,
    admin: ADMIN_PERMISSIONS,
    super_admin: [...ALL_PERMISSIONS],
});

function resolveEffectivePermissions(user, roleDefinitionsMap = null) {
    if (!user) {
        return new Set(DEFAULT_ROLE_PERMISSIONS.guest);
    }
    const roleName = user.role || 'user';
    if (roleName === 'super_admin') {
        return new Set(ALL_PERMISSIONS);
    }

    const baseList = (roleDefinitionsMap && roleDefinitionsMap.get(roleName))
        || DEFAULT_ROLE_PERMISSIONS[roleName]
        || DEFAULT_ROLE_PERMISSIONS.user;

    const perms = new Set(baseList);
    if (Array.isArray(user.customPermissions)) {
        for (const p of user.customPermissions) perms.add(p);
    }
    if (Array.isArray(user.deniedPermissions)) {
        for (const p of user.deniedPermissions) perms.delete(p);
    }
    return perms;
}

function can(user, permission, roleDefinitionsMap = null) {
    const effective = resolveEffectivePermissions(user, roleDefinitionsMap);
    return effective.has(permission);
}

function hasMinRole(user, minRole) {
    const userLevel = ROLE_LEVELS[(user && user.role) || 'guest'] ?? 0;
    const targetLevel = ROLE_LEVELS[minRole] ?? 100;
    return userLevel >= targetLevel;
}

module.exports = {
    ROLE_LEVELS,
    GROUP_ROLE_LEVELS,
    PAGE_ROLE_LEVELS,
    PERMISSIONS,
    ALL_PERMISSIONS,
    DEFAULT_ROLE_PERMISSIONS,
    resolveEffectivePermissions,
    can,
    hasMinRole,
};
