// Centralized Role-Based Access Control (RBAC) definitions.
// IMPORTANT: These helpers drive UI visibility and client-side guards only.
// True security is ALWAYS enforced by firebase/firestore.rules and server-side API middleware.

export const ROLES = Object.freeze({
    OWNER: 'owner',
    ADMINISTRATOR: 'administrator'
});

export const PERMISSIONS = Object.freeze({
    VIEW_OVERVIEW: 'view_overview',
    MANAGE_ORDERS: 'manage_orders',
    MANAGE_PRODUCTS: 'manage_products',
    MANAGE_CATEGORIES: 'manage_categories',
    MANAGE_CUSTOMERS: 'manage_customers',
    MANAGE_ENQUIRIES: 'manage_enquiries',
    MANAGE_CLASSES: 'manage_classes',
    MANAGE_PROMOTIONS: 'manage_promotions',
    MANAGE_REVIEWS_GALLERY: 'manage_reviews_gallery',
    MANAGE_CONTENT: 'manage_content',
    VIEW_ANALYTICS: 'view_analytics',
    MANAGE_BASIC_SETTINGS: 'manage_basic_settings',

    // Owner-only permissions
    MANAGE_CRITICAL_SETTINGS: 'manage_critical_settings',
    MANAGE_ADMINS: 'manage_admins',
    VIEW_AUDIT_LOGS: 'view_audit_logs',
    DELETE_SENSITIVE_RECORDS: 'delete_sensitive_records'
});

const ROLE_PERMISSION_MAP = Object.freeze({
    [ROLES.OWNER]: Object.values(PERMISSIONS),
    [ROLES.ADMINISTRATOR]: [
        PERMISSIONS.VIEW_OVERVIEW,
        PERMISSIONS.MANAGE_ORDERS,
        PERMISSIONS.MANAGE_PRODUCTS,
        PERMISSIONS.MANAGE_CATEGORIES,
        PERMISSIONS.MANAGE_CUSTOMERS,
        PERMISSIONS.MANAGE_ENQUIRIES,
        PERMISSIONS.MANAGE_CLASSES,
        PERMISSIONS.MANAGE_PROMOTIONS,
        PERMISSIONS.MANAGE_REVIEWS_GALLERY,
        PERMISSIONS.MANAGE_CONTENT,
        PERMISSIONS.VIEW_ANALYTICS,
        PERMISSIONS.MANAGE_BASIC_SETTINGS
    ]
});

export function isValidRole(role) {
    return role === ROLES.OWNER || role === ROLES.ADMINISTRATOR;
}

export function hasPermission(profile, permission) {
    if (!profile || profile.isActive !== true || !isValidRole(profile.role)) {
        return false;
    }
    const allowed = ROLE_PERMISSION_MAP[profile.role] || [];
    return allowed.includes(permission);
}

export function isOwner(profile) {
    return Boolean(profile && profile.isActive === true && profile.role === ROLES.OWNER);
}

export function isActiveAdmin(profile) {
    return Boolean(profile && profile.isActive === true && isValidRole(profile.role));
}

export function formatRoleLabel(role) {
    if (role === ROLES.OWNER) return 'Owner';
    if (role === ROLES.ADMINISTRATOR) return 'Administrator';
    return 'Unauthorized';
}
