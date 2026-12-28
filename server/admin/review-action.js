// Protected Admin API: POST /api/admin/review-action
// Handles publish, unpublish, archive, restore, and toggle_featured with audit logging.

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
import { serializeReviewAdmin } from '../_lib/phase7-utils.js';
import { writeServerAuditLog } from '../_lib/order-constants.js';

const ACTIONS = ['publish', 'unpublish', 'archive', 'restore', 'toggle_featured'];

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

    const id = cleanString(data.id || '', 128);
    const action = cleanString(data.action || '', 40);
    if (!id || !/^[a-zA-Z0-9_-]{3,128}$/.test(id)) {
        return sendError(res, 400, 'INVALID_ID', 'A valid review ID is required.');
    }
    if (!ACTIONS.includes(action)) {
        return sendError(res, 400, 'INVALID_ACTION', 'Unsupported review action.');
    }

    try {
        const [db, FieldValue] = await Promise.all([getAdminDb(), getFieldValue()]);
        const ref = db.collection('reviews').doc(id);
        const snap = await ref.get();
        if (!snap.exists) {
            return sendError(res, 404, 'REVIEW_NOT_FOUND', 'Review record was not found.');
        }

        const cur = snap.data() || {};
        const label = cur.title || cur.customerName || cur.source || id;
        const ts = FieldValue.serverTimestamp();
        let update = {};
        let auditAction = 'review.update';
        let summary = '';

        if (action === 'publish') {
            update = { isPublished: true, archived: false, updatedAt: ts, updatedBy: actor.uid, updatedByEmail: actor.email };
            auditAction = 'review.publish';
            summary = `Published review "${label}"`;
        } else if (action === 'unpublish') {
            update = { isPublished: false, updatedAt: ts, updatedBy: actor.uid, updatedByEmail: actor.email };
            auditAction = 'review.unpublish';
            summary = `Unpublished review "${label}"`;
        } else if (action === 'archive') {
            update = { isPublished: false, archived: true, updatedAt: ts, updatedBy: actor.uid, updatedByEmail: actor.email };
            auditAction = 'review.archive';
            summary = `Archived review "${label}"`;
        } else if (action === 'restore') {
            update = { isPublished: false, archived: false, updatedAt: ts, updatedBy: actor.uid, updatedByEmail: actor.email };
            auditAction = 'review.restore';
            summary = `Restored archived review "${label}" as Draft`;
        } else if (action === 'toggle_featured') {
            const nextVal = !(cur.isFeatured === true);
            update = { isFeatured: nextVal, updatedAt: ts, updatedBy: actor.uid, updatedByEmail: actor.email };
            auditAction = 'review.update';
            summary = `${nextVal ? 'Featured' : 'Unfeatured'} review "${label}"`;
        }

        await ref.update(update);
        const fresh = await ref.get();

        await writeServerAuditLog(db, FieldValue, {
            actor,
            action: auditAction,
            entityType: 'review',
            entityId: id,
            summary,
            details: { action }
        });

        return sendSuccess(res, 200, { review: serializeReviewAdmin(fresh) });
    } catch (err) {
        console.error('[admin/review-action] Error:', err?.code || err?.message);
        return sendError(res, 500, 'ACTION_FAILED', 'Unable to update review right now.');
    }
}
