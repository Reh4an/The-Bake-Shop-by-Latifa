// Spark-plan compatible image adapter for Products & Categories.
// Currently supports local project paths (`assets/...`) and `https://` / `http://` URLs.
// Designed so Firebase Cloud Storage uploads can be plugged in later (only if Blaze is approved)
// without rewriting the Products or Categories management modules.

export const IMAGE_STORAGE_MODE = 'local_assets'; // Future: 'firebase_storage'

export function isValidImagePath(rawPath) {
    const value = String(rawPath || '').trim();
    if (!value) return true; // Empty/optional allowed
    if (value.length > 500) return false;
    if (/^https?:\/\//i.test(value)) return true;
    // Mirror firestore.rules: allow /assets/... and assets/..., block ../ traversal
    if (/^\/?assets\/[^\\<>"']+$/.test(value) && !value.includes('../')) {
        return true;
    }
    return false;
}

export function resolvePreviewUrl(rawPath) {
    const value = String(rawPath || '').trim();
    if (!value) return '';
    if (/^https?:\/\//i.test(value)) return value;
    // Inside /owner/*.html, root-relative /assets/... resolves on BOTH localhost & owner subdomain
    const cleaned = value.replace(/^\/+/, '');
    return `/${cleaned}`;
}

export function normalizeStoredImagePath(rawPath) {
    const value = String(rawPath || '').trim();
    if (!value) return '';
    if (/^https?:\/\//i.test(value)) return value;
    return value.replace(/^\/+/, '');
}

/**
 * Placeholder adapter for future Firebase Cloud Storage integration.
 * Intentionally does NOT fake an upload on the free Spark plan.
 */
export async function uploadProductImage(/* file, folder = 'products' */) {
    const err = new Error(
        'Direct image uploads require Firebase Cloud Storage (Blaze plan). ' +
        'For now, enter an existing assets/... path or https:// image URL.'
    );
    err.code = 'STORAGE_NOT_ENABLED';
    throw err;
}
