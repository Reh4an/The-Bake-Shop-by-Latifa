// Shared Phase 7 validation & serialization helpers for Reviews & Media.

import { sanitizePlainText, isSafeLinkUrl, serializeTs } from './content-promo-utils.js';

export const ALLOWED_REVIEW_ENTRY_TYPES = Object.freeze(['testimonial', 'external_review', 'press']);
export const ALLOWED_MEDIA_CATEGORIES = Object.freeze(['cakes', 'pastries', 'cupcakes', 'cookies', 'bento', 'healthy', 'bakery', 'events', 'press', 'other']);
export const ALLOWED_MEDIA_PLACEMENTS = Object.freeze(['gallery', 'homepage', 'about']);

export function isSafeMediaPath(raw) {
    const val = String(raw || '').trim();
    if (!val) return false;
    if (val.length > 500) return false;
    if (/^https?:\/\//i.test(val)) return true;
    // Allow assets/... and "og cake pics/..." while strictly blocking ../ path traversal
    if (/^\/?(assets|og cake pics)\/[^\\<>"']+$/i.test(val) && !/\.\.(\/|$)/.test(val)) {
        return true;
    }
    return false;
}

export function normalizeMediaPath(raw) {
    const val = String(raw || '').trim();
    if (/^https?:\/\//i.test(val)) return val;
    return val.replace(/^\/+/, '');
}

export function serializeReviewAdmin(docSnap) {
    const d = docSnap.data() || {};
    return {
        id: docSnap.id,
        entryType: ALLOWED_REVIEW_ENTRY_TYPES.includes(d.entryType) ? d.entryType : 'testimonial',
        customerName: d.customerName || d.authorName || '',
        title: d.title || '',
        reviewText: d.reviewText || d.comment || d.text || '',
        rating: d.rating !== null && d.rating !== undefined ? Number(d.rating) : null,
        source: d.source || 'Manual Entry',
        isManuallyEntered: d.isManuallyEntered !== false,
        externalUrl: d.externalUrl || '',
        reviewDate: serializeTs(d.reviewDate) || (typeof d.reviewDate === 'string' ? d.reviewDate : null),
        isPublished: d.isPublished === true,
        isFeatured: d.isFeatured === true,
        archived: d.archived === true,
        sortOrder: Number.isFinite(Number(d.sortOrder)) ? Number(d.sortOrder) : 100,
        createdAt: serializeTs(d.createdAt),
        updatedAt: serializeTs(d.updatedAt),
        updatedBy: d.updatedBy || null,
        updatedByEmail: d.updatedByEmail || ''
    };
}

export function serializeReviewPublic(r) {
    return {
        id: r.id,
        entryType: r.entryType,
        customerName: r.customerName,
        title: r.title,
        reviewText: r.reviewText,
        rating: r.rating,
        source: r.source,
        isManuallyEntered: r.isManuallyEntered,
        externalUrl: r.externalUrl && isSafeLinkUrl(r.externalUrl) ? r.externalUrl : '',
        reviewDate: r.reviewDate,
        isFeatured: r.isFeatured,
        sortOrder: r.sortOrder
    };
}

export function serializeMediaAdmin(docSnap) {
    const d = docSnap.data() || {};
    return {
        id: docSnap.id,
        title: d.title || '',
        caption: d.caption || d.description || '',
        imageUrl: d.imageUrl || d.imagePath || '',
        altText: d.altText || d.title || '',
        category: d.category || 'cakes',
        placements: Array.isArray(d.placements) ? d.placements : (d.placement ? [d.placement] : ['gallery']),
        isPublished: d.isPublished === true,
        isFeatured: d.isFeatured === true,
        archived: d.archived === true,
        sortOrder: Number.isFinite(Number(d.sortOrder)) ? Number(d.sortOrder) : 100,
        createdAt: serializeTs(d.createdAt),
        updatedAt: serializeTs(d.updatedAt),
        updatedBy: d.updatedBy || null,
        updatedByEmail: d.updatedByEmail || ''
    };
}

export function serializeMediaPublic(m) {
    return {
        id: m.id,
        title: m.title,
        caption: m.caption,
        imageUrl: m.imageUrl,
        altText: m.altText || m.title,
        category: m.category,
        placements: m.placements,
        isFeatured: m.isFeatured,
        sortOrder: m.sortOrder
    };
}

export function csvEscape(val) {
    let s = String(val ?? '');
    // Prevent CSV formula injection when opened in Excel
    if (/^[=+\-@\t\r]/.test(s)) {
        s = `'${s}`;
    }
    if (/[",\n\r]/.test(s)) {
        return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
}

export function buildCsv(headers, rows) {
    const headLine = headers.map(csvEscape).join(',');
    const bodyLines = rows.map(row => row.map(csvEscape).join(','));
    return [headLine, ...bodyLines].join('\r\n');
}

export { sanitizePlainText, isSafeLinkUrl, serializeTs };
