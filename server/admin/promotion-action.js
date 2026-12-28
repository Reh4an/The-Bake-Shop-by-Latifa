// Protected Admin API: POST /api/admin/promotion-action
// Handles activate, deactivate, archive, restore, and save_draft lifecycle actions with audit logging.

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
import { serializePromotionAdmin } from '../_lib/content-promo-utils.js';
import { writeServerAuditLog } from '../_lib/order-constants.js';

const ACTIONS = ['activate', 'deactivate', 'archive', 'restore'];

export default async function handler(req, res) {
    applyCors(req, res);
    if (handlePreflight(req, res)) return;
    if (!enforceMethod(req, res, ['POST'])) return;

    const actor = await requireAdminApiAuth(req, res);
    if (!actor) return;

    const { data, error: bodyError, statusCode: bodyStatus } = parseJsonBody(req);
    if (bodyError) {
        return sendError(res, bodyStatus || 400, 'INVALID_BODY', bodyError);
    }

    const promoId = cleanString(data.id || '', 128);
    const action = cleanString(data.action || '', 40);
    if (!promoId || !/^[a-zA-Z0-9_-]{3,128}$/.test(promoId)) {
        return sendError(res, 400, 'INVALID_ID', 'A valid promotion ID is required.');
    }
    if (!ACTIONS.includes(action)) {
        return sendError(res, 400, 'INVALID_ACTION', 'Unsupported promotion action.');
    }

    try {
        const [db, FieldValue] = await Promise.all([getAdminDb(), getFieldValue()]);
        const ref = db.collection('promotions').doc(promoId);
        const snap = await ref.get();
        if (!snap.exists) {
            return sendError(res, 404, 'PROMO_NOT_FOUND', 'Promotion was not found.');
        }

        const promoName = snap.data().name || promoId;
        const ts = FieldValue.serverTimestamp();
        let update = {};
        let auditAction = 'promotion.update';
        let summary = '';

        if (action === 'activate') {
            update = { isActive: true, isDraft: false, archived: false, updatedAt: ts, updatedBy: actor.uid, updatedByEmail: actor.email };
            auditAction = 'promotion.activate';
            summary = `Activated promotion "${promoName}"`;
        } else if (action === 'deactivate') {
            update = { isActive: false, isDraft: false, updatedAt: ts, updatedBy: actor.uid, updatedByEmail: actor.email };
            auditAction = 'promotion.deactivate';
            summary = `Deactivated promotion "${promoName}"`;
        } else if (action === 'archive') {
            update = { isActive: false, archived: true, updatedAt: ts, updatedBy: actor.uid, updatedByEmail: actor.email };
            auditAction = 'promotion.archive';
            summary = `Archived promotion "${promoName}"`;
        } else if (action === 'restore') {
            update = { isActive: false, isDraft: true, archived: false, updatedAt: ts, updatedBy: actor.uid, updatedByEmail: actor.email };
            auditAction = 'promotion.update';
            summary = `Restored archived promotion "${promoName}" as Draft`;
        }

        await ref.update(update);
        const fresh = await ref.get();

        await writeServerAuditLog(db, FieldValue, {
            actor,
            action: auditAction,
            entityType: 'promotion',
            entityId: promoId,
            summary,
            details: { action, lifecycleStatus: serializePromotionAdmin(fresh).lifecycleStatus }
        });

        return sendSuccess(res, 200, { promotion: serializePromotionAdmin(fresh) });
    } catch (err) {
        console.error('[admin/promotion-action] Error:', err?.code || err?.message);
        return sendError(res, 500, 'ACTION_FAILED', 'Unable to update promotion right now.');
    }
}
