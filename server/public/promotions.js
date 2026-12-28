// Public Read-Only API: GET /api/public/promotions
// Returns ONLY currently Active & valid promotions (excludes Draft, Scheduled, Expired, Inactive, Archived).
// NEVER exposes internal descriptions, usage limits, usage counts, or admin UIDs.

import { getAdminDb } from '../_lib/firebase-admin.js';
import { applyCors, handlePreflight, enforceMethod, sendSuccess, sendError } from '../_lib/validation.js';
import {
    serializePromotionAdmin,
    serializePromotionPublic
} from '../_lib/content-promo-utils.js';

export default async function handler(req, res) {
    applyCors(req, res);
    if (handlePreflight(req, res)) return;
    if (!enforceMethod(req, res, ['GET'])) return;

    res.setHeader('Cache-Control', 'public, max-age=20, stale-while-revalidate=40');

    try {
        const db = await getAdminDb();
        const snap = await db.collection('promotions')
            .where('isActive', '==', true)
            .get();

        const nowMs = Date.now();
        const activePromotions = snap.docs
            .map(serializePromotionAdmin)
            .filter(p => p.lifecycleStatus === 'Active')
            .filter(p => p.usageLimit === null || p.usageCount < p.usageLimit)
            .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))
            .map(serializePromotionPublic);

        return sendSuccess(res, 200, {
            promotions: activePromotions,
            checkedAt: new Date(nowMs).toISOString()
        });
    } catch (err) {
        console.error('[public/promotions] Error:', err?.code || err?.message);
        return sendError(res, 500, 'PROMOTIONS_LOAD_FAILED', 'Unable to load promotions.');
    }
}
