// Protected Admin API: POST /api/admin/update-payment
// Records a verified manual payment or refund with server-side balance & status calculation.
// No payment gateway is assumed; never marks orders paid automatically.

import crypto from 'node:crypto';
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
    PAYMENT_METHODS,
    computePaymentSummary,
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
    const type = data.type === 'refund' ? 'refund' : 'payment';
    const amount = Number(data.amount);
    const method = cleanString(data.method || '', 40);
    const note = cleanString(data.note || '', 300);
    const paymentDateRaw = cleanString(data.paymentDate || '', 40);

    if (!orderId || !/^[a-zA-Z0-9_-]{3,128}$/.test(orderId)) {
        return sendError(res, 400, 'INVALID_ORDER_ID', 'A valid order ID is required.');
    }
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) {
        return sendError(res, 400, 'INVALID_AMOUNT', 'Amount must be a positive number.');
    }
    if (!PAYMENT_METHODS.includes(method)) {
        return sendError(res, 400, 'INVALID_METHOD', `Payment method must be one of: ${PAYMENT_METHODS.join(', ')}.`);
    }

    const roundedAmount = Math.round(amount * 100) / 100;
    const paymentDate = paymentDateRaw && !Number.isNaN(new Date(paymentDateRaw).getTime())
        ? new Date(paymentDateRaw).toISOString()
        : new Date().toISOString();

    try {
        const [db, FieldValue] = await Promise.all([getAdminDb(), getFieldValue()]);
        const orderRef = db.collection('orders').doc(orderId);

        let auditMeta = null;

        const txResult = await db.runTransaction(async (tx) => {
            const orderSnap = await tx.get(orderRef);
            if (!orderSnap.exists) {
                return { error: { status: 404, code: 'ORDER_NOT_FOUND', message: 'Order was not found.' } };
            }

            const orderData = orderSnap.data() || {};
            const summary = computePaymentSummary(orderData);
            const prevStatus = summary.paymentStatus;
            const prevPaid = summary.amountPaid;

            let newPaid = prevPaid;
            let newStatus = prevStatus;

            if (type === 'payment') {
                if (orderData.status === 'Cancelled') {
                    return { error: { status: 400, code: 'ORDER_CANCELLED', message: 'Cannot record a payment on a cancelled order.' } };
                }
                if (summary.balanceDue <= 0) {
                    return { error: { status: 400, code: 'ALREADY_PAID', message: 'This order is already fully paid.' } };
                }
                if (roundedAmount > summary.balanceDue + 0.001) {
                    return { error: { status: 400, code: 'OVERPAYMENT', message: `Payment exceeds remaining balance of Rs. ${summary.balanceDue}.` } };
                }
                newPaid = Math.round((prevPaid + roundedAmount) * 100) / 100;
                const newBal = Math.max(0, Math.round((summary.total - newPaid) * 100) / 100);
                newStatus = newBal <= 0 ? 'Paid' : 'Partially Paid';
            } else {
                if (prevPaid <= 0) {
                    return { error: { status: 400, code: 'NOTHING_TO_REFUND', message: 'No recorded payment is available to refund.' } };
                }
                if (roundedAmount > prevPaid + 0.001) {
                    return { error: { status: 400, code: 'REFUND_EXCEEDS_PAID', message: `Refund cannot exceed recorded paid amount of Rs. ${prevPaid}.` } };
                }
                newPaid = Math.max(0, Math.round((prevPaid - roundedAmount) * 100) / 100);
                newStatus = newPaid <= 0 ? 'Refunded' : 'Partially Paid';
            }

            const balanceDue = Math.max(0, Math.round((summary.total - newPaid) * 100) / 100);
            const history = [...summary.paymentHistory, {
                id: `pay_${crypto.randomBytes(4).toString('hex')}`,
                type,
                amount: roundedAmount,
                method,
                note,
                paymentDate,
                recordedAt: new Date().toISOString(),
                recordedByUid: actor.uid,
                recordedByEmail: actor.email || ''
            }];

            tx.update(orderRef, {
                amountPaid: newPaid,
                balanceDue,
                paymentStatus: newStatus,
                paymentMethod: method,
                paymentHistory: history,
                updatedAt: FieldValue.serverTimestamp(),
                updatedBy: actor.uid
            });

            auditMeta = {
                orderNumber: orderData.orderNumber || orderId,
                previousPaymentStatus: prevStatus,
                newPaymentStatus: newStatus,
                previousAmountPaid: prevPaid,
                newAmountPaid: newPaid,
                type,
                amount: roundedAmount,
                method
            };

            return { ok: true };
        });

        if (txResult.error) {
            return sendError(res, txResult.error.status, txResult.error.code, txResult.error.message);
        }

        const updatedSnap = await orderRef.get();

        await writeServerAuditLog(db, FieldValue, {
            actor,
            action: type === 'refund' ? 'order.payment_refund' : 'order.payment_recorded',
            entityType: 'order',
            entityId: orderId,
            summary: `${auditMeta.orderNumber}: ${type === 'refund' ? 'Refund' : 'Payment'} Rs. ${roundedAmount} (${method}) — ${auditMeta.previousPaymentStatus} → ${auditMeta.newPaymentStatus}`,
            details: auditMeta
        });

        return sendSuccess(res, 200, { order: serializeOrder(updatedSnap) });
    } catch (err) {
        console.error('[admin/update-payment] Error:', err?.code || err?.message);
        return sendError(res, 500, 'PAYMENT_UPDATE_FAILED', 'Unable to update payment record right now.');
    }
}
