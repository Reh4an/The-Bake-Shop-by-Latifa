// Public Read-Only API: POST /api/public/track-order
// Secure lookup supporting BOTH regular orders (BSL-...) AND custom cake enquiries (ENQ-...).
// Requires BOTH Reference Number AND matching Phone Number. Rate-limited, constant-time match,
// generic 404 on mismatch, returns ONLY safe non-sensitive customer fields.

import crypto from 'node:crypto';
import { getAdminDb } from '../_lib/firebase-admin.js';
import {
    applyCors,
    handlePreflight,
    enforceMethod,
    parseJsonBody,
    cleanString,
    normalizeIndianPhone,
    sendSuccess,
    sendError
} from '../_lib/validation.js';
import { checkRateLimit } from '../_lib/rate-limit.js';
import { serializeOrder } from '../_lib/order-constants.js';
import { serializeEnquiry } from '../admin/list-enquiries.js';

function safeEqualHash(a, b) {
    const ha = crypto.createHash('sha256').update(String(a || '')).digest();
    const hb = crypto.createHash('sha256').update(String(b || '')).digest();
    return crypto.timingSafeEqual(ha, hb);
}

const NOT_FOUND_MSG = 'No order or custom cake enquiry found matching that Reference Number and Phone Number.';

export default async function handler(req, res) {
    applyCors(req, res);
    if (handlePreflight(req, res)) return;
    if (!enforceMethod(req, res, ['POST'])) return;

    const rl = await checkRateLimit(req, 'track_order', 20);
    if (!rl.allowed) {
        return sendError(
            res,
            429,
            'RATE_LIMITED',
            `Too many lookup attempts. Please wait ${rl.retryAfterSec} seconds and try again.`
        );
    }

    const { data, error: bodyError, statusCode: bodyStatus } = parseJsonBody(req);
    if (bodyError) {
        return sendError(res, bodyStatus || 400, 'INVALID_BODY', bodyError);
    }

    const refNumber = cleanString(data.orderNumber || '', 40).toUpperCase().replace(/\s+/g, '');
    const phoneResult = normalizeIndianPhone(data.phone || '');

    if (!refNumber || !/^[A-Z0-9_-]{4,40}$/.test(refNumber)) {
        return sendError(res, 400, 'INVALID_ORDER_NUMBER', 'Please enter a valid reference number (e.g., BSL-20261228-ABCD or ENQ-20261228-ABCD).');
    }
    if (!phoneResult.valid) {
        return sendError(res, 400, 'INVALID_PHONE', 'Please enter the 10-digit phone number used when placing the order.');
    }

    try {
        const db = await getAdminDb();

        // 1. Custom Cake Enquiry lookup (ENQ-...)
        if (refNumber.startsWith('ENQ-')) {
            const enqSnap = await db.collection('customCakeEnquiries')
                .where('enquiryNumber', '==', refNumber)
                .limit(1)
                .get();

            if (enqSnap.empty) {
                return sendError(res, 404, 'ORDER_NOT_FOUND', NOT_FOUND_MSG);
            }

            const enq = serializeEnquiry(enqSnap.docs[0]);
            const storedPhone = normalizeIndianPhone(enq.phone || '');
            if (!storedPhone.valid || !safeEqualHash(storedPhone.key, phoneResult.key)) {
                return sendError(res, 404, 'ORDER_NOT_FOUND', NOT_FOUND_MSG);
            }

            // If this enquiry was already converted to a real order, return the live order tracking view!
            if (enq.convertedOrderId) {
                const ordSnap = await db.collection('orders').doc(enq.convertedOrderId).get();
                if (ordSnap.exists) {
                    const ord = serializeOrder(ordSnap);
                    const ordHistory = (ord.statusHistory || []).map(h => ({
                        status: h.status || '',
                        changedAt: h.changedAt || null
                    })).filter(h => h.status);
                    return sendSuccess(res, 200, {
                        recordType: 'order',
                        order: {
                            orderNumber: ord.orderNumber,
                            enquiryNumber: enq.enquiryNumber,
                            recordType: 'order',
                            customerFirstName: String(ord.customerName || 'Customer').trim().split(/\s+/)[0] || 'Customer',
                            status: ord.status,
                            statusHistory: ordHistory,
                            cancellationReason: ord.status === 'Cancelled' ? (ord.cancellationReason || '') : '',
                            fulfillmentMethod: ord.fulfillmentMethod,
                            requestedDate: ord.requestedDate,
                            requestedTime: ord.requestedTime,
                            items: (ord.items || []).map(it => ({
                                name: it.name || 'Custom Cake',
                                optionLabel: it.optionLabel || '',
                                qty: Number(it.qty) || 1,
                                unitPrice: Number(it.unitPrice ?? it.price) || 0,
                                lineTotal: Number(it.lineTotal ?? 0) || 0
                            })),
                            subtotal: ord.subtotal,
                            discount: ord.discount,
                            total: ord.total,
                            paymentStatus: ord.paymentStatus,
                            amountPaid: ord.amountPaid,
                            balanceDue: ord.balanceDue,
                            createdAt: ord.createdAt,
                            updatedAt: ord.updatedAt
                        }
                    });
                }
            }

            const safeHistory = (enq.statusHistory || []).map(h => ({
                status: h.status || '',
                changedAt: h.changedAt || null
            })).filter(h => h.status);
            if (safeHistory.length === 0 && enq.createdAt) {
                safeHistory.push({ status: enq.status || 'New', changedAt: enq.createdAt });
            }

            const detailParts = [];
            if (enq.occasion) detailParts.push(`Occasion: ${enq.occasion}`);
            if (enq.size) detailParts.push(`Size: ${enq.size}`);
            if (enq.flavors.length) detailParts.push(`Flavors: ${enq.flavors.join(', ')}`);
            if (enq.frosting.length) detailParts.push(`Frosting: ${enq.frosting.join(', ')}`);
            if (enq.theme.length) detailParts.push(`Theme: ${enq.theme.join(', ')}`);
            if (enq.colors.length) detailParts.push(`Colors: ${enq.colors.join(', ')}`);
            if (enq.cakeMessage) detailParts.push(`Message: "${enq.cakeMessage}"`);

            return sendSuccess(res, 200, {
                recordType: 'enquiry',
                order: {
                    orderNumber: enq.enquiryNumber,
                    recordType: 'enquiry',
                    customerFirstName: String(enq.customerName || 'Customer').trim().split(/\s+/)[0] || 'Customer',
                    status: enq.status,
                    statusHistory: safeHistory,
                    fulfillmentMethod: enq.fulfillmentMethod,
                    requestedDate: enq.requestedDate,
                    requestedTime: enq.requestedTime,
                    items: [{
                        name: `Custom Cake${enq.type.length ? ` (${enq.type.join(', ')})` : ''}`,
                        optionLabel: detailParts.join(' • '),
                        qty: 1,
                        unitPrice: enq.quotedPrice !== null ? enq.quotedPrice : (enq.budget || 0),
                        lineTotal: enq.quotedPrice !== null ? enq.quotedPrice : (enq.budget || 0)
                    }],
                    quotedPrice: enq.quotedPrice,
                    budget: enq.budget,
                    subtotal: enq.quotedPrice !== null ? enq.quotedPrice : (enq.budget || 0),
                    discount: 0,
                    total: enq.quotedPrice !== null ? enq.quotedPrice : (enq.budget || 0),
                    paymentStatus: enq.quotedPrice !== null ? 'Quoted' : 'Enquiry Received',
                    amountPaid: 0,
                    balanceDue: enq.quotedPrice !== null ? enq.quotedPrice : 0,
                    createdAt: enq.createdAt,
                    updatedAt: enq.updatedAt
                }
            });
        }

        // 2. Standard Order lookup (BSL-...)
        const snap = await db.collection('orders')
            .where('orderNumber', '==', refNumber)
            .limit(1)
            .get();

        if (snap.empty) {
            return sendError(res, 404, 'ORDER_NOT_FOUND', NOT_FOUND_MSG);
        }

        const doc = snap.docs[0];
        const order = serializeOrder(doc);
        const storedPhone = normalizeIndianPhone(order.phone || '');

        if (!storedPhone.valid || !safeEqualHash(storedPhone.key, phoneResult.key)) {
            return sendError(res, 404, 'ORDER_NOT_FOUND', NOT_FOUND_MSG);
        }

        const safeItems = (order.items || []).map(it => ({
            name: it.name || 'Bakery Item',
            optionLabel: it.optionLabel || it.weight || '',
            qty: Number(it.qty) || 1,
            unitPrice: Number(it.unitPrice ?? it.price) || 0,
            lineTotal: Number(it.lineTotal ?? ((Number(it.unitPrice ?? it.price) || 0) * (Number(it.qty) || 1))) || 0,
            image: typeof it.image === 'string' && !/\.\.(\/|$)/.test(it.image) ? it.image : ''
        }));

        const safeHistory = (order.statusHistory || []).map(h => ({
            status: h.status || '',
            changedAt: h.changedAt || null
        })).filter(h => h.status);

        if (safeHistory.length === 0 && order.createdAt) {
            safeHistory.push({ status: order.status || 'Awaiting Confirmation', changedAt: order.createdAt });
        }

        return sendSuccess(res, 200, {
            recordType: 'order',
            order: {
                orderNumber: order.orderNumber,
                recordType: 'order',
                customerFirstName: String(order.customerName || 'Customer').trim().split(/\s+/)[0] || 'Customer',
                status: order.status,
                statusHistory: safeHistory,
                cancellationReason: order.status === 'Cancelled' ? (order.cancellationReason || '') : '',
                fulfillmentMethod: order.fulfillmentMethod,
                requestedDate: order.requestedDate,
                requestedTime: order.requestedTime,
                items: safeItems,
                subtotal: order.subtotal,
                discount: order.discount,
                total: order.total,
                paymentStatus: order.paymentStatus,
                amountPaid: order.amountPaid,
                balanceDue: order.balanceDue,
                createdAt: order.createdAt,
                updatedAt: order.updatedAt
            }
        });
    } catch (err) {
        console.error('[public/track-order] Error:', err?.code || err?.message);
        return sendError(res, 500, 'TRACK_FAILED', 'Unable to look up your order right now. Please try again.');
    }
}
