// Public Read-Only API: GET /api/public/reviews
// Returns ONLY published, non-archived testimonials, external reviews & press mentions.
// Never exposes drafts, archived records, or admin emails/UIDs.

import { getAdminDb } from '../_lib/firebase-admin.js';
import { applyCors, handlePreflight, enforceMethod, cleanString, sendSuccess, sendError } from '../_lib/validation.js';
import { serializeReviewAdmin, serializeReviewPublic, ALLOWED_REVIEW_ENTRY_TYPES } from '../_lib/phase7-utils.js';

export default async function handler(req, res) {
    applyCors(req, res);
    if (handlePreflight(req, res)) return;
    if (!enforceMethod(req, res, ['GET'])) return;

    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');

    try {
        const url = new URL(req.url || '/', 'http://localhost');
        const entryType = cleanString(url.searchParams.get('entryType') || '', 40);
        const featuredOnly = url.searchParams.get('featured') === 'true';

        const db = await getAdminDb();
        const snap = await db.collection('reviews')
            .where('isPublished', '==', true)
            .get();

        const reviews = snap.docs
            .map(serializeReviewAdmin)
            .filter(r => r.isPublished === true && r.archived !== true)
            .filter(r => !entryType || !ALLOWED_REVIEW_ENTRY_TYPES.includes(entryType) || r.entryType === entryType)
            .filter(r => !featuredOnly || r.isFeatured === true)
            .sort((a, b) => a.sortOrder - b.sortOrder || new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))
            .map(serializeReviewPublic);

        return sendSuccess(res, 200, { reviews });
    } catch (err) {
        console.error('[public/reviews] Error:', err?.code || err?.message);
        return sendError(res, 500, 'REVIEWS_LOAD_FAILED', 'Unable to load reviews.');
    }
}
