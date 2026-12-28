// Protected Admin API: POST /api/admin/update-order-notes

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
import { serializeOrder, writeServerAuditLog } from '../_lib/order-constants.js';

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

    const orderId = cleanString(data.orderId || '', 128);
    const internalNotes = cleanString(data.internalNotes || '', 2000);

    if (!orderId || !/^[a-zA-Z0-9_-]{3,128}$/.test(orderId)) {
        return sendError(res, 400, 'INVALID_ORDER_ID', 'A valid order ID is required.');
    }

    try {
        const [db, FieldValue] = await Promise.all([getAdminDb(), getFieldValue()]);
        const orderRef = db.collection('orders').doc(orderId);
        const snap = await orderRef.get();
        if (!snap.exists) {
            return sendError(res, 404, 'ORDER_NOT_FOUND', 'Order was not found.');
        }

        const prev = snap.data()?.internalNotes || '';
        await orderRef.update({
            internalNotes,
            updatedAt: FieldValue.serverTimestamp(),
            updatedBy: actor.uid
        });

        const updatedSnap = await orderRef.get();
        await writeServerAuditLog(db, FieldValue, {
            actor,
            action: 'order.notes_update',
            entityType: 'order',
            entityId: orderId,
            summary: `Updated internal notes on ${snap.data()?.orderNumber || orderId}`,
            details: { previousLength: prev.length, newLength: internalNotes.length }
        });

        return sendSuccess(res, 200, { order: serializeOrder(updatedSnap) });
    } catch (err) {
        console.error('[admin/update-order-notes] Error:', err?.code || err?.message);
        return sendError(res, 500, 'NOTES_UPDATE_FAILED', 'Unable to save internal notes.');
    }
}
