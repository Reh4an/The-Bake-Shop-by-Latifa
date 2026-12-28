// Protected Admin API: GET /api/admin/list-reviews
// Lists customer testimonials, external reviews, and press mentions with summary counts.

import { getAdminDb } from '../_lib/firebase-admin.js';
import { applyCors, handlePreflight, enforceMethod, cleanString, sendSuccess, sendError } from '../_lib/validation.js';
import { requireAdminApiAuth } from '../_lib/auth-middleware.js';
import { serializeReviewAdmin, ALLOWED_REVIEW_ENTRY_TYPES } from '../_lib/phase7-utils.js';

export default async function handler(req, res) {
    applyCors(req, res);
    if (handlePreflight(req, res)) return;
    if (!enforceMethod(req, res, ['GET'])) return;

    const actor = await requireAdminApiAuth(req, res);
    if (!actor) return;

    try {
        const url = new URL(req.url || '/', 'http://localhost');
        const q = cleanString(url.searchParams.get('q') || '', 120).toLowerCase();
        const entryType = cleanString(url.searchParams.get('entryType') || '', 40);
        const status = cleanString(url.searchParams.get('status') || '', 40); // all | published | draft | archived | featured
        const source = cleanString(url.searchParams.get('source') || '', 80).toLowerCase();

        const db = await getAdminDb();
        const snap = await db.collection('reviews').get();
        const all = snap.docs
            .map(serializeReviewAdmin)
            .sort((a, b) => a.sortOrder - b.sortOrder || new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));

        const summary = {
            total: all.length,
            published: all.filter(r => r.isPublished && !r.archived).length,
            draft: all.filter(r => !r.isPublished && !r.archived).length,
            archived: all.filter(r => r.archived).length,
            featured: all.filter(r => r.isFeatured && !r.archived).length,
            testimonials: all.filter(r => r.entryType === 'testimonial' && !r.archived).length,
            external: all.filter(r => r.entryType !== 'testimonial' && !r.archived).length
        };

        const sources = [...new Set(all.map(r => r.source).filter(Boolean))].sort((a, b) => a.localeCompare(b));

        const filtered = all.filter(r => {
            if (entryType && ALLOWED_REVIEW_ENTRY_TYPES.includes(entryType) && r.entryType !== entryType) return false;
            if (status === 'published' && (!r.isPublished || r.archived)) return false;
            if (status === 'draft' && (r.isPublished || r.archived)) return false;
            if (status === 'archived' && !r.archived) return false;
            if (status === 'featured' && (!r.isFeatured || r.archived)) return false;
            if (source && r.source.toLowerCase() !== source) return false;
            if (q) {
                const hay = `${r.customerName} ${r.title} ${r.reviewText} ${r.source}`.toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });

        return sendSuccess(res, 200, { reviews: filtered, summary, sources });
    } catch (err) {
        console.error('[admin/list-reviews] Error:', err?.code || err?.message);
        return sendError(res, 500, 'REVIEWS_LOAD_FAILED', 'Unable to load reviews right now.');
    }
}
