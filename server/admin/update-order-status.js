// Protected Admin API: POST /api/admin/update-order-status
// Enforces strict state-machine transitions, updates statusHistory, atomically increments
// customer completedOrders/totalCompletedSpend when reaching Completed, and logs to auditLogs.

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
import {
    ORDER_STATUSES,
    ALLOWED_STATUS_TRANSITIONS,
    isValidStatusTransition,
    serializeOrder,
    writeServerAuditLog
} from '../_lib/order-constants.js';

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
    const nextStatus = cleanString(data.status || '', 60);
    const cancellationReason = cleanString(data.cancellationReason || '', 500);
    const note = cleanString(data.note || '', 500);

    if (!orderId || !/^[a-zA-Z0-9_-]{3,128}$/.test(orderId)) {
        return sendError(res, 400, 'INVALID_ORDER_ID', 'A valid order ID is required.');
    }
    if (!ORDER_STATUSES.includes(nextStatus)) {
        return sendError(res, 400, 'INVALID_STATUS', 'Selected order status is not valid.');
    }
    if (nextStatus === 'Cancelled' && cancellationReason.length < 3) {
        return sendError(res, 400, 'REASON_REQUIRED', 'Please provide a brief cancellation reason (at least 3 characters).');
    }

    try {
        const [db, FieldValue] = await Promise.all([getAdminDb(), getFieldValue()]);
        const orderRef = db.collection('orders').doc(orderId);
        const nowIso = new Date().toISOString();

        let previousStatus = null;
        let orderNumber = null;
        let customerId = null;

        const txResult = await db.runTransaction(async (tx) => {
            const orderSnap = await tx.get(orderRef);
            if (!orderSnap.exists) {
                return { error: { status: 404, code: 'ORDER_NOT_FOUND', message: 'Order was not found.' } };
            }

            const orderData = orderSnap.data() || {};
            previousStatus = orderData.status || 'Awaiting Confirmation';
            orderNumber = orderData.orderNumber || orderId;
            customerId = orderData.customerId || null;

            if (!isValidStatusTransition(previousStatus, nextStatus)) {
                const allowed = ALLOWED_STATUS_TRANSITIONS[previousStatus] || [];
                return {
                    error: {
                        status: 400,
                        code: 'INVALID_TRANSITION',
                        message: allowed.length === 0
                            ? `Order is already "${previousStatus}" and cannot be changed.`
                            : `Cannot move order from "${previousStatus}" to "${nextStatus}". Allowed: ${allowed.join(', ')}.`
                    }
                };
            }

            // Read customer doc & promo redemption BEFORE any writes
            let custRef = null;
            let custSnap = null;
            if (nextStatus === 'Completed' && customerId) {
                custRef = db.collection('customers').doc(customerId);
                custSnap = await tx.get(custRef);
            }

            let promoRef = null;
            let promoSnap = null;
            let redemptionRef = null;
            let redemptionSnap = null;
            const appliedPromo = orderData.appliedPromotion || null;
            if (nextStatus === 'Cancelled' && appliedPromo?.id) {
                promoRef = db.collection('promotions').doc(appliedPromo.id);
                promoSnap = await tx.get(promoRef);
                const phoneDigits = String(orderData.phone || '').replace(/\D/g, '');
                if (phoneDigits) {
                    redemptionRef = db.collection('promoRedemptions').doc(`${appliedPromo.id}__${phoneDigits}`);
                    redemptionSnap = await tx.get(redemptionRef);
                }
            }

            const history = Array.isArray(orderData.statusHistory) ? [...orderData.statusHistory] : [];
            history.push({
                previousStatus,
                status: nextStatus,
                note: nextStatus === 'Cancelled' ? cancellationReason : note,
                changedAt: nowIso,
                changedBy: actor.email || actor.uid,
                changedByUid: actor.uid,
                changedByRole: actor.role
            });

            const updatePayload = {
                status: nextStatus,
                statusHistory: history,
                updatedAt: FieldValue.serverTimestamp(),
                updatedBy: actor.uid
            };
            if (nextStatus === 'Cancelled') {
                updatePayload.cancellationReason = cancellationReason;
            }
            tx.update(orderRef, updatePayload);

            // Release promo redemption & decrement usageCount on Cancel (if policy allows)
            if (nextStatus === 'Cancelled' && appliedPromo?.id && promoRef && promoSnap?.exists) {
                const pData = promoSnap.data() || {};
                const shouldRelease = appliedPromo.releaseOnCancel !== false && pData.releaseOnCancel !== false;
                if (shouldRelease) {
                    const nextUsage = Math.max(0, Number(pData.usageCount ?? 0) - 1);
                    tx.update(promoRef, { usageCount: nextUsage, updatedAt: FieldValue.serverTimestamp() });
                    if (redemptionRef && redemptionSnap?.exists) {
                        const rData = redemptionSnap.data() || {};
                        const prevIds = Array.isArray(rData.orderIds) ? rData.orderIds : [];
                        const nextIds = prevIds.filter(id => id !== orderId);
                        const curCount = Number.isFinite(Number(rData.count)) ? Number(rData.count) : 1;
                        const nextCount = Math.max(0, curCount - 1);
                        tx.update(redemptionRef, {
                            count: nextCount,
                            orderIds: nextIds,
                            status: nextCount === 0 ? 'released' : 'reserved',
                            releasedAt: FieldValue.serverTimestamp(),
                            updatedAt: FieldValue.serverTimestamp()
                        });
                    }
                }
            }

            // Only Completed orders count toward completed revenue / completedOrders
            if (nextStatus === 'Completed' && custRef && custSnap && custSnap.exists) {
                const orderTotal = Math.max(0, Number(orderData.total ?? orderData.subtotal ?? 0));
                tx.update(custRef, {
                    completedOrders: FieldValue.increment(1),
                    totalCompletedSpend: FieldValue.increment(orderTotal),
                    totalSpent: FieldValue.increment(orderTotal),
                    updatedAt: FieldValue.serverTimestamp()
                });
            }

            return { ok: true };
        });

        if (txResult.error) {
            return sendError(res, txResult.error.status, txResult.error.code, txResult.error.message);
        }

        const updatedSnap = await orderRef.get();

        await writeServerAuditLog(db, FieldValue, {
            actor,
            action: 'order.status_update',
            entityType: 'order',
            entityId: orderId,
            summary: `Order ${orderNumber}: ${previousStatus} → ${nextStatus}`,
            details: {
                orderNumber,
                previousStatus,
                newStatus: nextStatus,
                ...(nextStatus === 'Cancelled' ? { cancellationReason } : {}),
                ...(note ? { note } : {})
            }
        });

        return sendSuccess(res, 200, {
            order: serializeOrder(updatedSnap),
            allowedNextStatuses: ALLOWED_STATUS_TRANSITIONS[nextStatus] || []
        });
    } catch (err) {
        console.error('[admin/update-order-status] Error:', err?.code || err?.message);
        return sendError(res, 500, 'STATUS_UPDATE_FAILED', 'Unable to update order status right now.');
    }
}
