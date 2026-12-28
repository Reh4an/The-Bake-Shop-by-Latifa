// Protected Admin API: GET /api/admin/export-report
// Exports authenticated CSV reports (orders|revenue|products|categories|customers) with RFC 4180 escaping
// and formula-injection protection. Logs every export to auditLogs. Excludes unnecessary PII.

import { getAdminDb, getFieldValue } from '../_lib/firebase-admin.js';
import { applyCors, handlePreflight, enforceMethod, cleanString, sendError } from '../_lib/validation.js';
import { requireAdminApiAuth } from '../_lib/auth-middleware.js';
import { resolveDateRange, computeAnalytics } from '../_lib/analytics-engine.js';
import { buildCsv } from '../_lib/phase7-utils.js';
import { writeServerAuditLog } from '../_lib/order-constants.js';

const REPORT_TYPES = ['orders', 'revenue', 'products', 'categories', 'customers'];

export default async function handler(req, res) {
    applyCors(req, res);
    if (handlePreflight(req, res)) return;
    if (!enforceMethod(req, res, ['GET'])) return;

    const actor = await requireAdminApiAuth(req, res);
    if (!actor) return;

    try {
        const url = new URL(req.url || '/', 'http://localhost');
        const type = cleanString(url.searchParams.get('type') || 'orders', 30);
        if (!REPORT_TYPES.includes(type)) {
            return sendError(res, 400, 'INVALID_REPORT_TYPE', `Report type must be one of: ${REPORT_TYPES.join(', ')}`);
        }

        const preset = cleanString(url.searchParams.get('preset') || 'last30', 30);
        const dateFrom = cleanString(url.searchParams.get('dateFrom') || '', 20);
        const dateTo = cleanString(url.searchParams.get('dateTo') || '', 20);
        const range = resolveDateRange({ preset, dateFrom, dateTo });

        const [db, FieldValue] = await Promise.all([getAdminDb(), getFieldValue()]);
        const [ordersSnap, customersSnap] = await Promise.all([
            db.collection('orders').get(),
            db.collection('customers').get()
        ]);

        const analytics = computeAnalytics({
            orderDocs: ordersSnap.docs,
            customerDocs: customersSnap.docs,
            range
        });

        let csv = '';
        let rowCount = 0;

        if (type === 'orders') {
            const headers = [
                'Order Number', 'Created At (ISO)', 'Status', 'Payment Status',
                'Fulfilment', 'Subtotal (INR)', 'Discount (INR)', 'Total (INR)',
                'Amount Paid (INR)', 'Balance Due (INR)', 'Promo Code', 'Item Count'
            ];
            const rows = analytics.rawFilteredOrders.map(o => [
                o.orderNumber, o.createdAt || '', o.status, o.paymentStatus,
                o.fulfilmentType || '', o.subtotal, o.discountAmount || 0, o.total,
                o.amountPaid, o.balanceDue, o.promoCode || '',
                Array.isArray(o.items) ? o.items.reduce((s, it) => s + (Number(it.qty) || 0), 0) : 0
            ]);
            rowCount = rows.length;
            csv = buildCsv(headers, rows);
        } else if (type === 'revenue') {
            const headers = [
                'Period (IST Date)', 'Total Orders', 'Non-Cancelled Orders',
                'Gross Order Value (INR)', 'Net Collected Revenue (INR)', 'Refunds (INR)'
            ];
            const rows = analytics.trends.daily.map(d => [
                d.period, d.orders, d.nonCancelled, d.grossValue, d.netRevenue, d.refunds
            ]);
            rowCount = rows.length;
            csv = buildCsv(headers, rows);
        } else if (type === 'products') {
            const headers = ['Product ID', 'Product Name', 'Category', 'Quantity Sold', 'Order Lines', 'Gross Sales (INR)'];
            const rows = analytics.products.map(p => [
                p.productId, p.name, p.categoryName, p.qtySold, p.orderCount, p.grossSales
            ]);
            rowCount = rows.length;
            csv = buildCsv(headers, rows);
        } else if (type === 'categories') {
            const headers = ['Category', 'Quantity Sold', 'Orders Containing Category', 'Gross Sales (INR)'];
            const rows = analytics.categories.map(c => [
                c.categoryName, c.qtySold, c.orderCount, c.grossSales
            ]);
            rowCount = rows.length;
            csv = buildCsv(headers, rows);
        } else if (type === 'customers') {
            const headers = ['Customer ID', 'Display Name', 'Orders in Range', 'Completed Orders', 'Completed Spend (INR)'];
            const rows = analytics.customers.topCustomers.map(c => [
                c.customerId, c.name, c.totalOrders, c.completedOrders, c.completedSpend
            ]);
            rowCount = rows.length;
            csv = buildCsv(headers, rows);
        }

        await writeServerAuditLog(db, FieldValue, {
            actor,
            action: 'analytics.export',
            entityType: 'report',
            entityId: `${type}_${range.fromKey}_${range.toKey}`,
            summary: `Exported ${type} CSV report (${range.fromKey} to ${range.toKey}, ${rowCount} rows)`,
            details: { type, preset: range.preset, fromDate: range.fromKey, toDate: range.toKey, rowCount }
        });

        const filename = `bakeshop-${type}-${range.fromKey}-to-${range.toKey}.csv`;
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'no-store');
        res.end('\uFEFF' + csv); // UTF-8 BOM for clean Excel rendering of ₹/special chars
    } catch (err) {
        console.error('[admin/export-report] Error:', err?.code || err?.message);
        return sendError(res, 500, 'EXPORT_FAILED', 'Unable to generate CSV export right now.');
    }
}
