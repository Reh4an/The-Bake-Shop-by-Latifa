// Protected Admin API: POST /api/admin/delete-order
// OWNER-ONLY permanent deletion of an order (e.g., testing orders).
// Removes the order document along with its embedded statusHistory & paymentHistory,
// updates linked customer counters (and removes an orphan customer profile when requested),
// and records an audit entry in auditLogs.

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
        return sendError(res, 403, 'OWNER_ONLY', 'Only the Owner account can permanently delete orders.');
    }

    const { data, error: bodyError, statusCode: bodyStatus } = parseJsonBody(req);
    if (bodyError) {
        return sendError(res, bodyStatus || 400, 'INVALID_BODY', bodyError);
    }

    const orderId = cleanString(data.orderId || '', 128);
    const confirmOrderNumber = cleanString(data.confirmOrderNumber || '', 60).toUpperCase();
    const deleteOrphanCustomer = data.deleteOrphanCustomer !== false;

    if (!orderId || !/^[a-zA-Z0-9_-]{3,128}$/.test(orderId)) {
        return sendError(res, 400, 'INVALID_ORDER_ID', 'A valid order ID is required.');
    }

    try {
        const [db, FieldValue] = await Promise.all([getAdminDb(), getFieldValue()]);
        const orderRef = db.collection('orders').doc(orderId);
        const orderSnap = await orderRef.get();

        if (!orderSnap.exists) {
            return sendError(res, 404, 'ORDER_NOT_FOUND', 'Order was not found.');
        }

        const orderData = orderSnap.data() || {};
        const orderNumber = String(orderData.orderNumber || orderId).toUpperCase();

        if (!confirmOrderNumber || confirmOrderNumber !== orderNumber) {
            return sendError(
                res,
                400,
                'CONFIRMATION_MISMATCH',
                `Order number confirmation does not match "${orderNumber}".`
            );
        }

        const customerId = orderData.customerId || null;
        let customerDeleted = false;

        // Check how many orders belong to this customer BEFORE deleting
        let otherOrdersCount = 0;
        if (customerId) {
            const linkedSnap = await db.collection('orders')
                .where('customerId', '==', customerId)
                .limit(5)
                .get();
            otherOrdersCount = linkedSnap.docs.filter(d => d.id !== orderId).length;
        }

        const batch = db.batch();
        batch.delete(orderRef);

        // Release promo redemption & decrement usageCount if deleted order consumed a promo
        const appliedPromo = orderData.appliedPromotion || null;
        if (appliedPromo?.id && orderData.status !== 'Cancelled') {
            const promoRef = db.collection('promotions').doc(appliedPromo.id);
            const promoSnap = await promoRef.get();
            if (promoSnap.exists) {
                const nextUsage = Math.max(0, Number(promoSnap.data()?.usageCount ?? 0) - 1);
                batch.update(promoRef, { usageCount: nextUsage, updatedAt: FieldValue.serverTimestamp() });
            }
            const phoneDigits = String(orderData.phone || '').replace(/\D/g, '');
            if (phoneDigits) {
                const rRef = db.collection('promoRedemptions').doc(`${appliedPromo.id}__${phoneDigits}`);
                const rSnap = await rRef.get();
                if (rSnap.exists) {
                    const rData = rSnap.data() || {};
                    const nextIds = (Array.isArray(rData.orderIds) ? rData.orderIds : []).filter(id => id !== orderId);
                    const nextCount = Math.max(0, (Number.isFinite(Number(rData.count)) ? Number(rData.count) : 1) - 1);
                    if (nextCount === 0) batch.delete(rRef);
                    else batch.update(rRef, { count: nextCount, orderIds: nextIds, updatedAt: FieldValue.serverTimestamp() });
                }
            }
        }

        if (customerId) {
            const custRef = db.collection('customers').doc(customerId);
            const custSnap = await custRef.get();
            if (custSnap.exists) {
                if (deleteOrphanCustomer && otherOrdersCount === 0) {
                    batch.delete(custRef);
                    customerDeleted = true;
                } else {
                    const cData = custSnap.data() || {};
                    const nextTotalOrders = Math.max(0, (Number(cData.totalOrders) || 0) - 1);
                    const updates = {
                        totalOrders: nextTotalOrders,
                        updatedAt: FieldValue.serverTimestamp()
                    };
                    if (orderData.status === 'Completed') {
                        const orderTotal = Math.max(0, Number(orderData.total ?? orderData.subtotal ?? 0));
                        updates.completedOrders = Math.max(0, (Number(cData.completedOrders) || 0) - 1);
                        updates.totalCompletedSpend = Math.max(0, Math.round(((Number(cData.totalCompletedSpend) || 0) - orderTotal) * 100) / 100);
                    }
                    batch.update(custRef, updates);
                }
            }
        }

        await batch.commit();

        await writeServerAuditLog(db, FieldValue, {
            actor,
            action: 'order.delete_permanent',
            entityType: 'order',
            entityId: orderId,
            summary: `Permanently deleted order ${orderNumber}${customerDeleted ? ' (and orphan customer profile)' : ''}`,
            details: {
                orderNumber,
                previousStatus: orderData.status || '',
                total: Number(orderData.total ?? 0),
                amountPaid: Number(orderData.amountPaid ?? 0),
                customerDeleted
            }
        });

        return sendSuccess(res, 200, {
            deletedOrderId: orderId,
            deletedOrderNumber: orderNumber,
            customerDeleted
        });
    } catch (err) {
        console.error('[admin/delete-order] Error:', err?.code || err?.message);
        return sendError(res, 500, 'DELETE_ORDER_FAILED', 'Unable to delete order right now.');
    }
}
