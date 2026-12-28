// Protected Admin API: POST /api/admin/update-enquiry-status
// Preserves full statusHistory & auditLogs.
// When marked "Converted", atomically creates a real normal order (BSL-...) in `orders`
// using the agreed Quoted Price (preventing double conversion via convertedOrderId).

import { getAdminDb, getFieldValue } from '../_lib/firebase-admin.js';
import {
    applyCors,
    handlePreflight,
    enforceMethod,
    parseJsonBody,
    cleanString,
    normalizeIndianPhone,
    generateReferenceNumber,
    sendSuccess,
    sendError
} from '../_lib/validation.js';
import { requireAdminApiAuth } from '../_lib/auth-middleware.js';
import { writeServerAuditLog } from '../_lib/order-constants.js';
import { serializeEnquiry, ENQUIRY_STATUSES } from './list-enquiries.js';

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

    const enquiryId = cleanString(data.enquiryId || '', 128);
    const nextStatus = cleanString(data.status || '', 40);
    const note = cleanString(data.note || '', 500);
    const quotedRaw = data.quotedPrice;
    const quotedPrice = quotedRaw !== '' && quotedRaw !== null && quotedRaw !== undefined
        ? Number(quotedRaw)
        : undefined;

    if (!enquiryId || !/^[a-zA-Z0-9_-]{3,128}$/.test(enquiryId)) {
        return sendError(res, 400, 'INVALID_ENQUIRY_ID', 'A valid enquiry ID is required.');
    }
    if (!ENQUIRY_STATUSES.includes(nextStatus)) {
        return sendError(res, 400, 'INVALID_STATUS', `Status must be one of: ${ENQUIRY_STATUSES.join(', ')}.`);
    }
    if (quotedPrice !== undefined && (!Number.isFinite(quotedPrice) || quotedPrice < 0 || quotedPrice > 1000000)) {
        return sendError(res, 400, 'INVALID_QUOTE', 'Quoted price must be a non-negative number.');
    }

    try {
        const [db, FieldValue] = await Promise.all([getAdminDb(), getFieldValue()]);
        const ref = db.collection('customCakeEnquiries').doc(enquiryId);
        const nowIso = new Date().toISOString();

        let previousStatus = null;
        let enquiryNumber = null;
        let convertedOrder = null;

        const txResult = await db.runTransaction(async (tx) => {
            const snap = await tx.get(ref);
            if (!snap.exists) {
                return { error: { status: 404, code: 'ENQUIRY_NOT_FOUND', message: 'Enquiry was not found.' } };
            }
            const cur = snap.data() || {};
            previousStatus = cur.status || 'New';
            enquiryNumber = cur.enquiryNumber || enquiryId;

            const effectiveQuote = quotedPrice !== undefined
                ? quotedPrice
                : (cur.quotedPrice !== null && cur.quotedPrice !== undefined ? Number(cur.quotedPrice) : null);

            const needsConversion = nextStatus === 'Converted' && !cur.convertedOrderId;

            if (needsConversion && (!Number.isFinite(effectiveQuote) || effectiveQuote <= 0)) {
                return {
                    error: {
                        status: 400,
                        code: 'QUOTE_REQUIRED',
                        message: 'Please enter a Quoted Price (₹) greater than 0 before converting this enquiry to an order.'
                    }
                };
            }

            // Read customer doc BEFORE any writes if converting
            let custRef = null;
            let custSnap = null;
            let normalizedPhone = '';
            let customerId = null;

            if (needsConversion) {
                const phoneCheck = normalizeIndianPhone(cur.phone || '');
                if (phoneCheck.valid) {
                    normalizedPhone = phoneCheck.normalized;
                    customerId = `cust_${phoneCheck.key}`;
                } else {
                    normalizedPhone = String(cur.phone || '').trim();
                    customerId = `cust_enq_${enquiryId}`;
                }
                custRef = db.collection('customers').doc(customerId);
                custSnap = await tx.get(custRef);
            }

            if (previousStatus === nextStatus && quotedPrice === undefined && !note && !needsConversion) {
                return { ok: true, unchanged: true };
            }

            const ts = FieldValue.serverTimestamp();
            const history = Array.isArray(cur.statusHistory) ? [...cur.statusHistory] : [];

            const update = {
                status: nextStatus,
                updatedAt: ts,
                updatedBy: actor.uid
            };
            if (quotedPrice !== undefined) {
                update.quotedPrice = quotedPrice;
            }

            // Atomically create a real normal order in `orders` when converting
            if (needsConversion) {
                const orderNumber = generateReferenceNumber('BSL');
                const orderRef = db.collection('orders').doc();
                const isDelivery = String(cur.fulfillmentMethod || '').toLowerCase().includes('delivery');
                const fulfillmentMethod = isDelivery ? 'delivery' : 'pickup';

                const detailParts = [];
                if (cur.occasion) detailParts.push(`Occasion: ${cur.occasion}`);
                if (cur.size) detailParts.push(`Size: ${cur.size}`);
                if (Array.isArray(cur.flavors) && cur.flavors.length) detailParts.push(`Flavors: ${cur.flavors.join(', ')}`);
                if (Array.isArray(cur.frosting) && cur.frosting.length) detailParts.push(`Frosting: ${cur.frosting.join(', ')}`);
                if (Array.isArray(cur.theme) && cur.theme.length) detailParts.push(`Theme: ${cur.theme.join(', ')}`);
                if (Array.isArray(cur.colors) && cur.colors.length) detailParts.push(`Colors: ${cur.colors.join(', ')}`);
                if (cur.cakeMessage) detailParts.push(`Message: "${cur.cakeMessage}"`);

                const instructionsParts = [];
                if (cur.cakeMessage) instructionsParts.push(`Cake Message: ${cur.cakeMessage}`);
                if (cur.additionalNotes) instructionsParts.push(cur.additionalNotes);

                const agreedPrice = Math.round(effectiveQuote * 100) / 100;
                const orderItem = {
                    productId: 'custom_cake',
                    name: `Custom Cake${Array.isArray(cur.type) && cur.type.length ? ` (${cur.type.join(', ')})` : ''}`,
                    categoryId: 'custom_cakes',
                    categoryName: 'Custom Cakes',
                    optionLabel: detailParts.join(' • '),
                    qty: 1,
                    unitPrice: agreedPrice,
                    lineTotal: agreedPrice,
                    image: 'assets/customized cake 1.jpeg'
                };

                if (custSnap && custSnap.exists) {
                    tx.update(custRef, {
                        name: cur.customerName || custSnap.data().name || 'Customer',
                        phone: normalizedPhone || custSnap.data().phone || '',
                        ...(isDelivery && cur.deliveryAddress ? { address: cur.deliveryAddress } : {}),
                        totalOrders: FieldValue.increment(1),
                        lastOrderAt: ts,
                        updatedAt: ts
                    });
                } else if (custRef) {
                    tx.set(custRef, {
                        name: cur.customerName || 'Customer',
                        phone: normalizedPhone,
                        email: cur.email || null,
                        address: isDelivery ? (cur.deliveryAddress || '') : '',
                        totalOrders: 1,
                        completedOrders: 0,
                        totalSpent: 0,
                        totalCompletedSpend: 0,
                        notes: '',
                        firstOrderAt: ts,
                        lastOrderAt: ts,
                        createdAt: ts,
                        updatedAt: ts
                    });
                }

                tx.set(orderRef, {
                    orderNumber,
                    customerId,
                    customerName: cur.customerName || 'Customer',
                    phone: normalizedPhone,
                    email: cur.email || null,
                    items: [orderItem],
                    subtotal: agreedPrice,
                    discount: 0,
                    total: agreedPrice,
                    fulfillmentMethod,
                    deliveryAddress: isDelivery ? (cur.deliveryAddress || '') : '',
                    requestedDate: cur.requestedDate || null,
                    requestedTime: cur.requestedTime || null,
                    customerInstructions: instructionsParts.join(' | '),
                    internalNotes: `Converted from custom cake enquiry ${enquiryNumber}.`,
                    cancellationReason: '',
                    status: 'Awaiting Confirmation',
                    statusHistory: [{
                        previousStatus: null,
                        status: 'Awaiting Confirmation',
                        note: `Converted from custom cake enquiry ${enquiryNumber}`,
                        changedAt: nowIso,
                        changedBy: actor.email || actor.uid,
                        changedByUid: actor.uid,
                        changedByRole: actor.role
                    }],
                    paymentStatus: 'Pending',
                    amountPaid: 0,
                    balanceDue: agreedPrice,
                    paymentHistory: [],
                    source: 'custom_cake_enquiry',
                    enquiryId,
                    enquiryNumber,
                    createdAt: ts,
                    updatedAt: ts,
                    updatedBy: actor.uid
                });

                update.convertedOrderId = orderRef.id;
                update.convertedOrderNumber = orderNumber;
                update.quotedPrice = agreedPrice;
                convertedOrder = { id: orderRef.id, orderNumber, total: agreedPrice };
            }

            history.push({
                previousStatus,
                status: nextStatus,
                note: convertedOrder
                    ? `${note ? note + ' — ' : ''}Created order ${convertedOrder.orderNumber}`
                    : note,
                changedAt: nowIso,
                changedByUid: actor.uid,
                changedByEmail: actor.email || '',
                changedByRole: actor.role
            });
            update.statusHistory = history;

            tx.update(ref, update);
            return { ok: true };
        });

        if (txResult.error) {
            return sendError(res, txResult.error.status, txResult.error.code, txResult.error.message);
        }

        const fresh = await ref.get();

        if (!txResult.unchanged) {
            await writeServerAuditLog(db, FieldValue, {
                actor,
                action: convertedOrder ? 'enquiry.convert_to_order' : 'enquiry.status_update',
                entityType: 'customCakeEnquiry',
                entityId: enquiryId,
                summary: convertedOrder
                    ? `Converted enquiry ${enquiryNumber} → Order ${convertedOrder.orderNumber} (₹${convertedOrder.total})`
                    : `Enquiry ${enquiryNumber}: ${previousStatus} → ${nextStatus}`,
                details: {
                    enquiryNumber,
                    previousStatus,
                    newStatus: nextStatus,
                    ...(convertedOrder ? { convertedOrderId: convertedOrder.id, convertedOrderNumber: convertedOrder.orderNumber, total: convertedOrder.total } : {}),
                    ...(quotedPrice !== undefined ? { quotedPrice } : {}),
                    ...(note ? { note } : {})
                }
            });
        }

        return sendSuccess(res, 200, {
            enquiry: serializeEnquiry(fresh),
            ...(convertedOrder ? { convertedOrder } : {})
        });
    } catch (err) {
        console.error('[admin/update-enquiry-status] Error:', err?.code || err?.message);
        return sendError(res, 500, 'STATUS_UPDATE_FAILED', 'Unable to update enquiry status right now.');
    }
}
