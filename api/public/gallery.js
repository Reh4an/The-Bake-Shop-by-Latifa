// Public Read-Only API: GET /api/public/gallery
// Returns ONLY published, non-archived media items. Supports optional ?placement=homepage|gallery|about.
// Never exposes drafts, archived records, or admin emails/UIDs.

import { getAdminDb } from '../_lib/firebase-admin.js';
import { applyCors, handlePreflight, enforceMethod, cleanString, sendSuccess, sendError } from '../_lib/validation.js';
import { serializeMediaAdmin, serializeMediaPublic, ALLOWED_MEDIA_PLACEMENTS } from '../_lib/phase7-utils.js';

export default async function handler(req, res) {
    applyCors(req, res);
    if (handlePreflight(req, res)) return;
    if (!enforceMethod(req, res, ['GET'])) return;

    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');

    try {
        const url = new URL(req.url || '/', 'http://localhost');
        const placement = cleanString(url.searchParams.get('placement') || '', 30);

        const db = await getAdminDb();
        const snap = await db.collection('gallery')
            .where('isPublished', '==', true)
            .get();

        const media = snap.docs
            .map(serializeMediaAdmin)
            .filter(m => m.isPublished === true && m.archived !== true)
            .filter(m => !placement || !ALLOWED_MEDIA_PLACEMENTS.includes(placement) || m.placements.includes(placement))
            .sort((a, b) => a.sortOrder - b.sortOrder || new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))
            .map(serializeMediaPublic);

        return sendSuccess(res, 200, { media });
    } catch (err) {
        console.error('[public/gallery] Error:', err?.code || err?.message);
        return sendError(res, 500, 'GALLERY_LOAD_FAILED', 'Unable to load gallery.');
    }
}
