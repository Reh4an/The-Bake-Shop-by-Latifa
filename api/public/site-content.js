// Public Read-Only API: GET /api/public/site-content
// Returns ONLY published website content fields. NEVER exposes drafts, internal notes, or admin UIDs.

import { getAdminDb } from '../_lib/firebase-admin.js';
import { applyCors, handlePreflight, enforceMethod, sendSuccess, sendError } from '../_lib/validation.js';

export default async function handler(req, res) {
    applyCors(req, res);
    if (handlePreflight(req, res)) return;
    if (!enforceMethod(req, res, ['GET'])) return;

    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');

    try {
        const db = await getAdminDb();
        const snap = await db.collection('siteContent').where('status', '==', 'published').get();

        const sections = {};
        for (const docSnap of snap.docs) {
            const d = docSnap.data() || {};
            const pub = d.published;
            if (!pub || typeof pub !== 'object') continue;
            sections[docSnap.id] = {
                sectionKey: docSnap.id,
                group: d.group || 'general',
                heading: String(pub.heading || ''),
                body: String(pub.body || ''),
                ctaLabel: String(pub.ctaLabel || ''),
                ctaUrl: String(pub.ctaUrl || ''),
                imageUrl: String(pub.imageUrl || ''),
                displayOrder: Number(pub.displayOrder ?? d.displayOrder ?? 100)
            };
        }

        return sendSuccess(res, 200, { sections });
    } catch (err) {
        console.error('[public/site-content] Error:', err?.code || err?.message);
        return sendError(res, 500, 'CONTENT_LOAD_FAILED', 'Unable to load website content.');
    }
}
