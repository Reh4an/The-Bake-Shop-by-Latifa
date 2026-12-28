// Shared browser-safe utilities for The Bake Shop by Latifa dashboard and client modules.

export function escapeHTML(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function formatINR(amount) {
    const num = Number(amount);
    if (!Number.isFinite(num)) return '₹0';
    return `₹${num.toLocaleString('en-IN')}`;
}

export function formatDateTime(value) {
    if (!value) return '—';
    const date = typeof value.toDate === 'function' ? value.toDate() : new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
    });
}

export function normalizePhone(rawPhone) {
    const digits = String(rawPhone || '').replace(/\D/g, '');
    if (digits.length === 10) return `+91${digits}`;
    if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
    return digits ? `+${digits}` : '';
}

export function isOwnerSubdomain() {
    return window.location.hostname === 'owner.thebakeshopgoa.in';
}

export function getOwnerPageUrl(pageFile) {
    const clean = String(pageFile || 'dashboard.html').replace(/^\/+/, '');
    if (isOwnerSubdomain()) {
        return `/${clean}`;
    }
    return `/owner/${clean}`;
}

export function mapAuthErrorMessage(err) {
    const code = err?.code || '';
    switch (code) {
        case 'auth/invalid-email':
            return 'Please enter a valid email address.';
        case 'auth/user-disabled':
            return 'This account has been disabled. Please contact the bakery owner.';
        case 'auth/invalid-credential':
        case 'auth/wrong-password':
        case 'auth/user-not-found':
            return 'Invalid email or password. Please check your credentials and try again.';
        case 'auth/too-many-requests':
            return 'Too many failed attempts. Please wait a few minutes before trying again.';
        case 'auth/network-request-failed':
            return 'Network error. Please check your internet connection and retry.';
        case 'auth/unauthorized-domain':
            return 'This domain is not authorized in Firebase Authentication. Add it under Authentication → Settings → Authorized domains.';
        case 'auth/operation-not-allowed':
            return 'Email/Password sign-in is disabled in Firebase Authentication.';
        case 'permission-denied':
            return 'Permission denied while verifying your staff profile in Firestore. Please contact the bakery owner.';
        case 'unavailable':
            return 'Unable to reach Firebase right now. Please check your internet connection and retry.';
        default:
            return code
                ? `${err?.message || 'Unable to sign in right now.'} (${code})`
                : (err?.message || 'Unable to sign in right now. Please try again.');
    }
}
