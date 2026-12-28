// Server-Side Business Analytics Engine (Phase 7)
// Timezone: Asia/Kolkata (+05:30). Uses real Firestore orders, payments, refunds & customers ONLY.
// Revenue methodology:
//   - Cancelled orders NEVER count toward gross order value, completed value, or revenue.
//   - Unpaid orders NEVER count toward collected revenue.
//   - Collected payments & refunds derive from paymentHistory (fallback to amountPaid only if history empty).
//   - Product & category analytics derive from immutable order item snapshots.

import { serializeOrder, serializeCustomer } from './order-constants.js';

export const BUSINESS_TIMEZONE = 'Asia/Kolkata';
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function toIstDateKey(ms) {
    const shifted = new Date(ms + IST_OFFSET_MS);
    const y = shifted.getUTCFullYear();
    const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
    const d = String(shifted.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function toIstMonthKey(ms) {
    const shifted = new Date(ms + IST_OFFSET_MS);
    return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`;
}

function toIstWeekKey(ms) {
    const shifted = new Date(ms + IST_OFFSET_MS);
    // Start of week (Monday) in IST
    const day = (shifted.getUTCDay() + 6) % 7;
    const monday = new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate() - day));
    return `${monday.getUTCFullYear()}-${String(monday.getUTCMonth() + 1).padStart(2, '0')}-${String(monday.getUTCDate()).padStart(2, '0')}`;
}

function istStartOfDayMs(dateKey) {
    return Date.parse(`${dateKey}T00:00:00+05:30`);
}

function istEndOfDayMs(dateKey) {
    return Date.parse(`${dateKey}T23:59:59.999+05:30`);
}

export function resolveDateRange({ preset = 'last30', dateFrom = '', dateTo = '' } = {}, nowMs = Date.now()) {
    const todayKey = toIstDateKey(nowMs);
    const todayShifted = new Date(nowMs + IST_OFFSET_MS);

    let fromKey = todayKey;
    let toKey = todayKey;

    if (preset === 'today') {
        fromKey = todayKey;
        toKey = todayKey;
    } else if (preset === 'last7') {
        fromKey = toIstDateKey(nowMs - 6 * 86400000);
        toKey = todayKey;
    } else if (preset === 'last30') {
        fromKey = toIstDateKey(nowMs - 29 * 86400000);
        toKey = todayKey;
    } else if (preset === 'thisMonth') {
        fromKey = `${todayKey.slice(0, 7)}-01`;
        toKey = todayKey;
    } else if (preset === 'prevMonth') {
        const prev = new Date(Date.UTC(todayShifted.getUTCFullYear(), todayShifted.getUTCMonth() - 1, 1));
        const lastPrev = new Date(Date.UTC(todayShifted.getUTCFullYear(), todayShifted.getUTCMonth(), 0));
        fromKey = `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}-01`;
        toKey = `${lastPrev.getUTCFullYear()}-${String(lastPrev.getUTCMonth() + 1).padStart(2, '0')}-${String(lastPrev.getUTCDate()).padStart(2, '0')}`;
    } else if (preset === 'custom' && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom) && /^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
        fromKey = dateFrom <= dateTo ? dateFrom : dateTo;
        toKey = dateFrom <= dateTo ? dateTo : dateFrom;
    } else {
        fromKey = toIstDateKey(nowMs - 29 * 86400000);
        toKey = todayKey;
        preset = 'last30';
    }

    return {
        preset,
        fromKey,
        toKey,
        fromMs: istStartOfDayMs(fromKey),
        toMs: istEndOfDayMs(toKey),
        timezone: BUSINESS_TIMEZONE
    };
}

function getOrderPaymentBreakdown(order) {
    const history = Array.isArray(order.paymentHistory) ? order.paymentHistory : [];
    let payments = 0;
    let refunds = 0;
    let usedFallback = false;

    if (history.length > 0) {
        for (const h of history) {
            const amt = Number(h.amount) || 0;
            if (amt <= 0) continue;
            if (h.type === 'refund') refunds += amt;
            else payments += amt;
        }
    } else if (Number(order.amountPaid) > 0) {
        payments = Number(order.amountPaid);
        usedFallback = true;
    }

    return {
        payments: Math.round(payments * 100) / 100,
        refunds: Math.round(refunds * 100) / 100,
        netCollected: Math.max(0, Math.round((payments - refunds) * 100) / 100),
        usedFallback
    };
}

export function computeAnalytics({ orderDocs, customerDocs, range, nowMs = Date.now() }) {
    const allOrders = orderDocs.map(serializeOrder);
    const allCustomers = customerDocs.map(serializeCustomer);

    const todayRange = resolveDateRange({ preset: 'today' }, nowMs);
    const weekRange = resolveDateRange({ preset: 'last7' }, nowMs);
    const monthRange = resolveDateRange({ preset: 'thisMonth' }, nowMs);

    const inWindow = (iso, win) => {
        if (!iso) return false;
        const ms = new Date(iso).getTime();
        return Number.isFinite(ms) && ms >= win.fromMs && ms <= win.toMs;
    };

    const filteredOrders = allOrders.filter(o => inWindow(o.createdAt, range));

    // Overview KPIs (all-time + today / week / month snapshot)
    const calcBucket = (ordersList) => {
        let nonCancelled = 0;
        let grossValue = 0;
        let netRevenue = 0;
        let refunds = 0;
        let collected = 0;
        let outstanding = 0;
        for (const o of ordersList) {
            const pb = getOrderPaymentBreakdown(o);
            collected += pb.payments;
            refunds += pb.refunds;
            netRevenue += pb.netCollected;
            if (o.status !== 'Cancelled') {
                nonCancelled++;
                grossValue += o.total;
                outstanding += Math.max(0, o.balanceDue);
            }
        }
        return {
            orders: ordersList.length,
            nonCancelledOrders: nonCancelled,
            grossOrderValue: Math.round(grossValue * 100) / 100,
            collectedPayments: Math.round(collected * 100) / 100,
            refunds: Math.round(refunds * 100) / 100,
            netRevenue: Math.round(netRevenue * 100) / 100,
            outstandingBalance: Math.round(outstanding * 100) / 100
        };
    };

    const allTimeBucket = calcBucket(allOrders);
    const todayBucket = calcBucket(allOrders.filter(o => inWindow(o.createdAt, todayRange)));
    const weekBucket = calcBucket(allOrders.filter(o => inWindow(o.createdAt, weekRange)));
    const monthBucket = calcBucket(allOrders.filter(o => inWindow(o.createdAt, monthRange)));
    const rangeBucket = calcBucket(filteredOrders);

    // Status breakdown in selected range
    const statusBreakdown = {};
    let fallbackPaymentOrders = 0;
    let completedOrderValue = 0;
    let cancelledCount = 0;

    const dailyMap = new Map();
    const weeklyMap = new Map();
    const monthlyMap = new Map();
    const productMap = new Map();
    const categoryMap = new Map();
    const customerRangeMap = new Map();

    for (const o of filteredOrders) {
        statusBreakdown[o.status] = (statusBreakdown[o.status] || 0) + 1;
        if (o.status === 'Cancelled') cancelledCount++;
        if (o.status === 'Completed') completedOrderValue += o.total;

        const pb = getOrderPaymentBreakdown(o);
        if (pb.usedFallback) fallbackPaymentOrders++;

        if (o.createdAt) {
            const ms = new Date(o.createdAt).getTime();
            const dKey = toIstDateKey(ms);
            const wKey = toIstWeekKey(ms);
            const mKey = toIstMonthKey(ms);
            for (const [map, key] of [[dailyMap, dKey], [weeklyMap, wKey], [monthlyMap, mKey]]) {
                if (!map.has(key)) map.set(key, { period: key, orders: 0, nonCancelled: 0, grossValue: 0, netRevenue: 0, refunds: 0 });
                const b = map.get(key);
                b.orders++;
                b.netRevenue += pb.netCollected;
                b.refunds += pb.refunds;
                if (o.status !== 'Cancelled') {
                    b.nonCancelled++;
                    b.grossValue += o.total;
                }
            }
        }

        // Product & category analytics from immutable snapshots (excluding Cancelled orders)
        if (o.status !== 'Cancelled') {
            for (const item of (o.items || [])) {
                const pKey = item.productId || item.name || 'unknown';
                if (!productMap.has(pKey)) {
                    productMap.set(pKey, {
                        productId: item.productId || '',
                        name: item.name || 'Unnamed Product',
                        categoryName: item.categoryName || 'Uncategorized',
                        qtySold: 0,
                        grossSales: 0,
                        orderCount: 0
                    });
                }
                const pm = productMap.get(pKey);
                pm.qtySold += Number(item.qty) || 0;
                pm.grossSales += Number(item.lineTotal) || 0;
                pm.orderCount += 1;

                const cKey = item.categoryName || 'Uncategorized';
                if (!categoryMap.has(cKey)) {
                    categoryMap.set(cKey, { categoryName: cKey, qtySold: 0, grossSales: 0, orderIds: new Set() });
                }
                const cm = categoryMap.get(cKey);
                cm.qtySold += Number(item.qty) || 0;
                cm.grossSales += Number(item.lineTotal) || 0;
                cm.orderIds.add(o.id);
            }
        }

        // Customer analytics (minimal non-sensitive display name + metrics, no email/address)
        if (o.customerId) {
            if (!customerRangeMap.has(o.customerId)) {
                customerRangeMap.set(o.customerId, {
                    customerId: o.customerId,
                    name: o.customerName || 'Customer',
                    totalOrders: 0,
                    completedOrders: 0,
                    completedSpend: 0
                });
            }
            const cu = customerRangeMap.get(o.customerId);
            cu.totalOrders++;
            if (o.status === 'Completed') {
                cu.completedOrders++;
                cu.completedSpend += o.total;
            }
        }
    }

    // All-time customer repeat vs new calculation
    const custOrderCounts = new Map();
    for (const o of allOrders) {
        if (!o.customerId) continue;
        custOrderCounts.set(o.customerId, (custOrderCounts.get(o.customerId) || 0) + 1);
    }
    const totalCustomers = Math.max(allCustomers.length, custOrderCounts.size);
    let repeatCustomers = 0;
    for (const cnt of custOrderCounts.values()) {
        if (cnt >= 2) repeatCustomers++;
    }
    const newCustomersInRange = allCustomers.filter(c => inWindow(c.firstOrderAt || c.createdAt, range)).length;

    const roundSeries = arr => arr
        .sort((a, b) => a.period.localeCompare(b.period))
        .map(x => ({
            ...x,
            grossValue: Math.round(x.grossValue * 100) / 100,
            netRevenue: Math.round(x.netRevenue * 100) / 100,
            refunds: Math.round(x.refunds * 100) / 100
        }));

    const topProducts = [...productMap.values()]
        .map(p => ({ ...p, grossSales: Math.round(p.grossSales * 100) / 100 }))
        .sort((a, b) => b.grossSales - a.grossSales || b.qtySold - a.qtySold);

    const categoryPerformance = [...categoryMap.values()]
        .map(c => ({
            categoryName: c.categoryName,
            qtySold: c.qtySold,
            grossSales: Math.round(c.grossSales * 100) / 100,
            orderCount: c.orderIds.size
        }))
        .sort((a, b) => b.grossSales - a.grossSales);

    const topCustomers = [...customerRangeMap.values()]
        .map(c => ({ ...c, completedSpend: Math.round(c.completedSpend * 100) / 100 }))
        .sort((a, b) => b.totalOrders - a.totalOrders || b.completedSpend - a.completedSpend)
        .slice(0, 15);

    const avgOrderValue = rangeBucket.nonCancelledOrders > 0
        ? Math.round((rangeBucket.grossOrderValue / rangeBucket.nonCancelledOrders) * 100) / 100
        : 0;

    return {
        range: { preset: range.preset, fromDate: range.fromKey, toDate: range.toKey, timezone: BUSINESS_TIMEZONE },
        overview: {
            totalOrdersAllTime: allTimeBucket.orders,
            ordersToday: todayBucket.orders,
            ordersThisWeek: weekBucket.orders,
            ordersThisMonth: monthBucket.orders,
            totalRevenueAllTime: allTimeBucket.netRevenue,
            revenueToday: todayBucket.netRevenue,
            revenueThisWeek: weekBucket.netRevenue,
            revenueThisMonth: monthBucket.netRevenue,
            totalCustomers,
            repeatCustomers,
            newCustomersInRange,
            avgOrderValue
        },
        selectedRange: {
            ...rangeBucket,
            completedOrderValue: Math.round(completedOrderValue * 100) / 100,
            cancelledOrders: cancelledCount,
            avgOrderValue
        },
        statusBreakdown,
        trends: {
            daily: roundSeries([...dailyMap.values()]),
            weekly: roundSeries([...weeklyMap.values()]),
            monthly: roundSeries([...monthlyMap.values()])
        },
        products: topProducts,
        categories: categoryPerformance,
        customers: {
            total: totalCustomers,
            newInRange: newCustomersInRange,
            repeat: repeatCustomers,
            singleOrder: Math.max(0, totalCustomers - repeatCustomers),
            avgOrdersPerCustomer: totalCustomers > 0 ? Math.round((allOrders.length / totalCustomers) * 100) / 100 : 0,
            topCustomers
        },
        assumptions: {
            timezone: BUSINESS_TIMEZONE,
            excludedFromGross: 'Cancelled orders are excluded from gross order value, product sales, category sales, and customer spend.',
            revenueBasis: 'Net Collected Revenue = sum of recorded payment entries minus refund entries from paymentHistory (unpaid orders are NOT counted as revenue).',
            fallbackPaymentOrders
        },
        rawFilteredOrders: filteredOrders
    };
}
