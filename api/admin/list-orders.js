// Protected Admin API: GET /api/admin/list-orders
// Requires verified Firebase ID token + active /admins/{uid} profile (owner or administrator).

import { getAdminDb } from '../_lib/firebase-admin.js';
import { applyCors, handlePreflight, enforceMethod, sendSuccess, sendError } from '../_lib/validation.js';
import { requireAdminApiAuth } from '../_lib/auth-middleware.js';
import { serializeOrder } from '../_lib/order-constants.js';

const MAX_SCAN = 500;
const ALLOWED_PAGE_SIZES = [10, 20, 50];

export default async function handler(req, res) {
    applyCors(req, res);
    if (handlePreflight(req, res)) return;
    if (!enforceMethod(req, res, ['GET'])) return;

    const actor = await requireAdminApiAuth(req, res);
    if (!actor) return;

    try {
        const url = new URL(req.url || '/', 'http://localhost');
        const search = (url.searchParams.get('search') || '').trim().toLowerCase();
        const statusFilter = (url.searchParams.get('status') || '').trim();
        const paymentFilter = (url.searchParams.get('paymentStatus') || '').trim();
        const fulfillmentFilter = (url.searchParams.get('fulfillmentMethod') || '').trim().toLowerCase();
        const dateFrom = (url.searchParams.get('dateFrom') || '').trim();
        const dateTo = (url.searchParams.get('dateTo') || '').trim();
        const requestedPage = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
        const requestedSize = parseInt(url.searchParams.get('pageSize') || '20', 10) || 20;
        const pageSize = ALLOWED_PAGE_SIZES.includes(requestedSize) ? requestedSize : 20;

        const db = await getAdminDb();
        const snap = await db.collection('orders')
            .orderBy('createdAt', 'desc')
            .limit(MAX_SCAN)
            .get();

        const allOrders = snap.docs.map(serializeOrder);

        // Compute real overview counts across scanned orders (no hardcoded values)
        const summary = {
            total: allOrders.length,
            awaitingConfirmation: 0,
            confirmed: 0,
            preparing: 0,
            readyOrOut: 0,
            completed: 0,
            cancelled: 0
        };
        for (const o of allOrders) {
            if (o.status === 'Awaiting Confirmation') summary.awaitingConfirmation++;
            else if (o.status === 'Confirmed') summary.confirmed++;
            else if (o.status === 'Preparing') summary.preparing++;
            else if (o.status === 'Ready for Pickup' || o.status === 'Out for Delivery') summary.readyOrOut++;
            else if (o.status === 'Completed') summary.completed++;
            else if (o.status === 'Cancelled') summary.cancelled++;
        }

        // Apply filters
        const fromMs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
        const toMs = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;

        const filtered = allOrders.filter(o => {
            if (statusFilter && statusFilter !== 'all') {
                if (statusFilter === 'ready_or_out') {
                    if (o.status !== 'Ready for Pickup' && o.status !== 'Out for Delivery') return false;
                } else if (o.status !== statusFilter) {
                    return false;
                }
            }
            if (paymentFilter && paymentFilter !== 'all' && o.paymentStatus !== paymentFilter) {
                return false;
            }
            if (fulfillmentFilter && fulfillmentFilter !== 'all' && o.fulfillmentMethod.toLowerCase() !== fulfillmentFilter) {
                return false;
            }
            if (fromMs || toMs) {
                const createdMs = o.createdAt ? new Date(o.createdAt).getTime() : null;
                if (!createdMs) return false;
                if (fromMs && createdMs < fromMs) return false;
                if (toMs && createdMs > toMs) return false;
            }
            if (search) {
                const phoneDigits = search.replace(/\D/g, '');
                const orderPhoneDigits = String(o.phone || '').replace(/\D/g, '');
                const matches =
                    String(o.orderNumber || '').toLowerCase().includes(search) ||
                    String(o.customerName || '').toLowerCase().includes(search) ||
                    String(o.phone || '').toLowerCase().includes(search) ||
                    (phoneDigits.length >= 3 && orderPhoneDigits.includes(phoneDigits));
                if (!matches) return false;
            }
            return true;
        });

        const totalFiltered = filtered.length;
        const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
        const page = Math.min(requestedPage, totalPages);
        const start = (page - 1) * pageSize;
        const items = filtered.slice(start, start + pageSize);

        return sendSuccess(res, 200, {
            orders: items,
            summary,
            pagination: {
                page,
                pageSize,
                totalItems: totalFiltered,
                totalPages
            },
            truncated: snap.size >= MAX_SCAN
        });
    } catch (err) {
        console.error('[admin/list-orders] Error:', err?.code || err?.message);
        return sendError(res, 500, 'ORDERS_LOAD_FAILED', 'Unable to load orders right now.');
    }
}
