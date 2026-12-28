// Protected Admin API: GET /api/admin/get-customer?id=<customerId>
// Returns customer profile + complete chronological order history + accurate derived stats.

import { getAdminDb } from '../_lib/firebase-admin.js';
import { applyCors, handlePreflight, enforceMethod, cleanString, sendSuccess, sendError } from '../_lib/validation.js';
import { requireAdminApiAuth } from '../_lib/auth-middleware.js';
import { serializeCustomer, serializeOrder } from '../_lib/order-constants.js';

export default async function handler(req, res) {
    applyCors(req, res);
    if (handlePreflight(req, res)) return;
    if (!enforceMethod(req, res, ['GET'])) return;

    const actor = await requireAdminApiAuth(req, res);
    if (!actor) return;

    try {
        const url = new URL(req.url || '/', 'http://localhost');
        const customerId = cleanString(url.searchParams.get('id') || '', 128);
        if (!customerId || !/^[a-zA-Z0-9_-]{3,128}$/.test(customerId)) {
            return sendError(res, 400, 'INVALID_CUSTOMER_ID', 'A valid customer ID is required.');
        }

        const db = await getAdminDb();
        const [custSnap, ordersSnap] = await Promise.all([
            db.collection('customers').doc(customerId).get(),
            db.collection('orders').where('customerId', '==', customerId).orderBy('createdAt', 'desc').get()
        ]);

        if (!custSnap.exists) {
            return sendError(res, 404, 'CUSTOMER_NOT_FOUND', 'Customer was not found.');
        }

        const orders = ordersSnap.docs.map(serializeOrder);
        let completedOrders = 0;
        let cancelledOrders = 0;
        let totalCompletedSpend = 0;
        let activeOrdersValue = 0;
        let firstOrderAt = null;
        let lastOrderAt = null;

        for (const o of orders) {
            if (o.status === 'Completed') {
                completedOrders++;
                totalCompletedSpend += o.total;
            } else if (o.status === 'Cancelled') {
                cancelledOrders++;
            } else {
                activeOrdersValue += o.total;
            }
            if (o.createdAt && (!firstOrderAt || o.createdAt < firstOrderAt)) firstOrderAt = o.createdAt;
            if (o.createdAt && (!lastOrderAt || o.createdAt > lastOrderAt)) lastOrderAt = o.createdAt;
        }

        const customer = {
            ...serializeCustomer(custSnap),
            totalOrders: orders.length,
            completedOrders,
            cancelledOrders,
            totalCompletedSpend: Math.round(totalCompletedSpend * 100) / 100,
            activeOrdersValue: Math.round(activeOrdersValue * 100) / 100,
            firstOrderAt: firstOrderAt || serializeCustomer(custSnap).firstOrderAt,
            lastOrderAt: lastOrderAt || serializeCustomer(custSnap).lastOrderAt
        };

        return sendSuccess(res, 200, { customer, orders });
    } catch (err) {
        console.error('[admin/get-customer] Error:', err?.code || err?.message);
        return sendError(res, 500, 'CUSTOMER_LOAD_FAILED', 'Unable to load customer details.');
    }
}
