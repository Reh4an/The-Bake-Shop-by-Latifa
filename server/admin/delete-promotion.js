// Protected Admin API: POST /api/admin/delete-promotion
// OWNER-ONLY permanent deletion of an individual promotion (mode: 'single')
// or clearing ALL promotions at once (mode: 'all', requires confirmText: 'DELETE ALL PROMOTIONS').

import { getAdminDb, getFieldValue } from '../_lib/firebase-admin.js';
import {
    applyCors,
    handlePreflight,
    enforceMethod,
    parseJsonBody,
    cleanString,
    sendSuccess,
    sendError
} from '../_lib/validation.js';
import { requireAdminApiAuth } from '../_lib/auth-middleware.js';
import { writeServerAuditLog } from '../_lib/order-constants.js';

export default async function handler(req, res) {
    applyCors(req, res);
    if (handlePreflight(req, res)) return;
    if (!enforceMethod(req, res, ['POST'])) return;

    const actor = await requireAdminApiAuth(req, res);
    if (!actor) return;

    if (actor.role !== 'owner') {
        return sendError(res, 403, 'OWNER_ONLY', 'Only the Owner account can permanently delete promotions.');
    }

    const { data, error: bodyError, statusCode: bodyStatus } = parseJsonBody(req);
    if (bodyError) {
        return sendError(res, bodyStatus || 400, 'INVALID_BODY', bodyError);
    }

    const mode = data.mode === 'all' ? 'all' : 'single';

    try {
        const [db, FieldValue] = await Promise.all([getAdminDb(), getFieldValue()]);

        if (mode === 'all') {
            const confirmText = cleanString(data.confirmText || '', 60).toUpperCase();
            if (confirmText !== 'DELETE ALL PROMOTIONS') {
                return sendError(
                    res,
                    400,
                    'CONFIRMATION_REQUIRED',
                    'Please confirm by sending "DELETE ALL PROMOTIONS".'
                );
            }

            const snap = await db.collection('promotions').get();
            const total = snap.size;
            if (total === 0) {
                return sendSuccess(res, 200, { mode: 'all', deletedCount: 0 });
            }

            const docs = snap.docs;
            for (let i = 0; i < docs.length; i += 400) {
                const batch = db.batch();
                for (const d of docs.slice(i, i + 400)) {
                    batch.delete(d.ref);
                }
                await batch.commit();
            }

            await writeServerAuditLog(db, FieldValue, {
                actor,
                action: 'promotion.clear_all',
                entityType: 'promotion',
                entityId: 'all',
                summary: `Cleared all promotions permanently (${total} deleted)`,
                details: { deletedCount: total }
            });

            return sendSuccess(res, 200, { mode: 'all', deletedCount: total });
        }

        // Single delete
        const promoId = cleanString(data.id || '', 128);
        if (!promoId || !/^[a-zA-Z0-9_-]{3,128}$/.test(promoId)) {
            return sendError(res, 400, 'INVALID_ID', 'A valid promotion ID is required.');
        }

        const ref = db.collection('promotions').doc(promoId);
        const snap = await ref.get();
        if (!snap.exists) {
            return sendError(res, 404, 'PROMO_NOT_FOUND', 'Promotion was not found.');
        }

        const cur = snap.data() || {};
        const name = cur.name || cur.title || promoId;
        await ref.delete();

        await writeServerAuditLog(db, FieldValue, {
            actor,
            action: 'promotion.delete_permanent',
            entityType: 'promotion',
            entityId: promoId,
            summary: `Permanently deleted promotion "${name}"${cur.code ? ` (${cur.code})` : ''}`,
            details: { name, code: cur.code || null }
        });

        return sendSuccess(res, 200, { mode: 'single', deletedId: promoId, deletedName: name });
    } catch (err) {
        console.error('[admin/delete-promotion] Error:', err?.code || err?.message);
        return sendError(res, 500, 'DELETE_PROMOTION_FAILED', 'Unable to delete promotion(s) right now.');
    }
}
