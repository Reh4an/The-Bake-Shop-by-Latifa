// Protected Admin API: GET /api/admin/list-customers
// Returns deduplicated customers with real Firestore overview metrics derived from actual orders.

import { getAdminDb } from '../_lib/firebase-admin.js';
import { applyCors, handlePreflight, enforceMethod, sendSuccess, sendError } from '../_lib/validation.js';
import { requireAdminApiAuth } from '../_lib/auth-middleware.js';
import { serializeCustomer, serializeOrder } from '../_lib/order-constants.js';

const MAX_CUSTOMERS = 500;
const MAX_ORDERS = 500;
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
        const segment = (url.searchParams.get('segment') || 'all').trim().toLowerCase();
        const sort = (url.searchParams.get('sort') || 'recent').trim().toLowerCase();
        const requestedPage = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
        const requestedSize = parseInt(url.searchParams.get('pageSize') || '20', 10) || 20;
        const pageSize = ALLOWED_PAGE_SIZES.includes(requestedSize) ? requestedSize : 20;

        const db = await getAdminDb();
        const [custSnap, ordersSnap] = await Promise.all([
            db.collection('customers').orderBy('lastOrderAt', 'desc').limit(MAX_CUSTOMERS).get(),
            db.collection('orders').orderBy('createdAt', 'desc').limit(MAX_ORDERS).get()
        ]);

        // Compute authoritative live stats from real order docs so historical or cancelled orders stay accurate
        const orderStatsMap = new Map();
        for (const docSnap of ordersSnap.docs) {
            const o = serializeOrder(docSnap);
            if (!o.customerId) continue;
            if (!orderStatsMap.has(o.customerId)) {
                orderStatsMap.set(o.customerId, {
                    totalOrders: 0,
                    completedOrders: 0,
                    cancelledOrders: 0,
                    totalCompletedSpend: 0,
                    firstOrderAt: o.createdAt,
                    lastOrderAt: o.createdAt
                });
            }
            const st = orderStatsMap.get(o.customerId);
            st.totalOrders += 1;
            if (o.status === 'Completed') {
                st.completedOrders += 1;
                st.totalCompletedSpend += o.total;
            } else if (o.status === 'Cancelled') {
                st.cancelledOrders += 1;
            }
            if (o.createdAt && (!st.firstOrderAt || o.createdAt < st.firstOrderAt)) {
                st.firstOrderAt = o.createdAt;
            }
            if (o.createdAt && (!st.lastOrderAt || o.createdAt > st.lastOrderAt)) {
                st.lastOrderAt = o.createdAt;
            }
        }

        const allCustomers = custSnap.docs.map(docSnap => {
            const base = serializeCustomer(docSnap);
            const live = orderStatsMap.get(base.id);
            if (live) {
                return {
                    ...base,
                    totalOrders: live.totalOrders,
                    completedOrders: live.completedOrders,
                    cancelledOrders: live.cancelledOrders,
                    totalCompletedSpend: Math.round(live.totalCompletedSpend * 100) / 100,
                    firstOrderAt: live.firstOrderAt || base.firstOrderAt,
                    lastOrderAt: live.lastOrderAt || base.lastOrderAt
                };
            }
            return { ...base, cancelledOrders: 0 };
        });

        // Overview counts from actual records
        let newCustomers = 0;
        let returningCustomers = 0;
        let totalOrdersCount = 0;
        for (const c of allCustomers) {
            totalOrdersCount += c.totalOrders;
            if (c.totalOrders >= 2) returningCustomers++;
            else newCustomers++;
        }
        const summary = {
            totalCustomers: allCustomers.length,
            newCustomers,
            returningCustomers,
            totalOrders: totalOrdersCount
        };

        // Filter
        let filtered = allCustomers.filter(c => {
            if (segment === 'new' && c.totalOrders >= 2) return false;
            if (segment === 'returning' && c.totalOrders < 2) return false;
            if (search) {
                const phoneDigits = search.replace(/\D/g, '');
                const custPhoneDigits = String(c.phone || '').replace(/\D/g, '');
                const matches =
                    String(c.name || '').toLowerCase().includes(search) ||
                    String(c.phone || '').toLowerCase().includes(search) ||
                    String(c.email || '').toLowerCase().includes(search) ||
                    (phoneDigits.length >= 3 && custPhoneDigits.includes(phoneDigits));
                if (!matches) return false;
            }
            return true;
        });

        // Sort
        filtered.sort((a, b) => {
            if (sort === 'spending') return b.totalCompletedSpend - a.totalCompletedSpend;
            if (sort === 'orders') return b.totalOrders - a.totalOrders;
            if (sort === 'name') return a.name.localeCompare(b.name);
            const ta = a.lastOrderAt ? new Date(a.lastOrderAt).getTime() : 0;
            const tb = b.lastOrderAt ? new Date(b.lastOrderAt).getTime() : 0;
            return tb - ta;
        });

        const totalFiltered = filtered.length;
        const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
        const page = Math.min(requestedPage, totalPages);
        const start = (page - 1) * pageSize;

        return sendSuccess(res, 200, {
            customers: filtered.slice(start, start + pageSize),
            summary,
            pagination: {
                page,
                pageSize,
                totalItems: totalFiltered,
                totalPages
            }
        });
    } catch (err) {
        console.error('[admin/list-customers] Error:', err?.code || err?.message);
        return sendError(res, 500, 'CUSTOMERS_LOAD_FAILED', 'Unable to load customers right now.');
    }
}
