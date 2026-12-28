// Protected Admin API: GET /api/admin/get-analytics
// Computes real-time business analytics from Firestore orders, payments, refunds & customers.
// Uses Asia/Kolkata timezone boundaries. Never returns fake/sample stats.

import { getAdminDb } from '../_lib/firebase-admin.js';
import { applyCors, handlePreflight, enforceMethod, cleanString, sendSuccess, sendError } from '../_lib/validation.js';
import { requireAdminApiAuth } from '../_lib/auth-middleware.js';
import { resolveDateRange, computeAnalytics } from '../_lib/analytics-engine.js';

export default async function handler(req, res) {
    applyCors(req, res);
    if (handlePreflight(req, res)) return;
    if (!enforceMethod(req, res, ['GET'])) return;

    const actor = await requireAdminApiAuth(req, res);
    if (!actor) return;

    try {
        const url = new URL(req.url || '/', 'http://localhost');
        const preset = cleanString(url.searchParams.get('preset') || 'last30', 30);
        const dateFrom = cleanString(url.searchParams.get('dateFrom') || '', 20);
        const dateTo = cleanString(url.searchParams.get('dateTo') || '', 20);

        const range = resolveDateRange({ preset, dateFrom, dateTo });
        const db = await getAdminDb();

        const [ordersSnap, customersSnap] = await Promise.all([
            db.collection('orders').get(),
            db.collection('customers').get()
        ]);

        const result = computeAnalytics({
            orderDocs: ordersSnap.docs,
            customerDocs: customersSnap.docs,
            range
        });

        // Strip raw orders payload before sending analytics JSON
        const { rawFilteredOrders, ...publicAnalytics } = result;
        void rawFilteredOrders;

        return sendSuccess(res, 200, publicAnalytics);
    } catch (err) {
        console.error('[admin/get-analytics] Error:', err?.code || err?.message);
        return sendError(res, 500, 'ANALYTICS_FAILED', 'Unable to calculate analytics right now.');
    }
}
