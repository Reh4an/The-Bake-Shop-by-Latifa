// Protected Admin API: GET /api/admin/get-order?id=<orderId>

import { getAdminDb } from '../_lib/firebase-admin.js';
import { applyCors, handlePreflight, enforceMethod, cleanString, sendSuccess, sendError } from '../_lib/validation.js';
import { requireAdminApiAuth } from '../_lib/auth-middleware.js';
import { serializeOrder, serializeCustomer, ALLOWED_STATUS_TRANSITIONS } from '../_lib/order-constants.js';

export default async function handler(req, res) {
    applyCors(req, res);
    if (handlePreflight(req, res)) return;
    if (!enforceMethod(req, res, ['GET'])) return;

    const actor = await requireAdminApiAuth(req, res);
    if (!actor) return;

    try {
        const url = new URL(req.url || '/', 'http://localhost');
        const orderId = cleanString(url.searchParams.get('id') || '', 128);
        if (!orderId || !/^[a-zA-Z0-9_-]{3,128}$/.test(orderId)) {
            return sendError(res, 400, 'INVALID_ORDER_ID', 'A valid order ID is required.');
        }

        const db = await getAdminDb();
        const orderSnap = await db.collection('orders').doc(orderId).get();
        if (!orderSnap.exists) {
            return sendError(res, 404, 'ORDER_NOT_FOUND', 'Order was not found.');
        }

        const order = serializeOrder(orderSnap);

        // Enrich item images from products collection (read-only; never mutates snapshot pricing/names)
        const prodIds = [...new Set(order.items.map(i => i.productId).filter(Boolean))];
        if (prodIds.length > 0) {
            const prodSnaps = await db.getAll(...prodIds.map(id => db.collection('products').doc(id)));
            const imgMap = new Map();
            for (const ps of prodSnaps) {
                if (ps.exists) {
                    const pd = ps.data() || {};
                    imgMap.set(ps.id, pd.image || pd.imageUrl || '');
                }
            }
            order.items = order.items.map(item => ({
                ...item,
                image: item.image || imgMap.get(item.productId) || ''
            }));
        }

        let customer = null;
        if (order.customerId) {
            const custSnap = await db.collection('customers').doc(order.customerId).get();
            if (custSnap.exists) {
                customer = serializeCustomer(custSnap);
            }
        }

        return sendSuccess(res, 200, {
            order,
            customer,
            allowedNextStatuses: ALLOWED_STATUS_TRANSITIONS[order.status] || []
        });
    } catch (err) {
        console.error('[admin/get-order] Error:', err?.code || err?.message);
        return sendError(res, 500, 'ORDER_LOAD_FAILED', 'Unable to load order details.');
    }
}
