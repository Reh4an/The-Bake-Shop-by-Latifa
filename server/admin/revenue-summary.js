// Protected Admin API: GET /api/admin/revenue-summary
// Computes open-day ("Today's Revenue" since last Close Day or 00:00 IST), automatic monthly cycle
// ("This Month's Revenue", auto-resets every 1st at 00:00 IST without paid schedulers),
// all-time revenue, daily history, closed-day snapshots, and monthly revenue history.

import { getAdminDb } from '../_lib/firebase-admin.js';
import { applyCors, handlePreflight, enforceMethod, sendSuccess, sendError } from '../_lib/validation.js';
import { requireAdminApiAuth } from '../_lib/auth-middleware.js';
import { serializeOrder, serializeTimestamp } from '../_lib/order-constants.js';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function toIstDateKey(ms) {
    const d = new Date(ms + IST_OFFSET_MS);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function toIstMonthKey(ms) {
    const d = new Date(ms + IST_OFFSET_MS);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function istStartOfDayMs(dateKey) {
    return Date.parse(`${dateKey}T00:00:00+05:30`);
}

export function istStartOfMonthMs(monthKey) {
    return Date.parse(`${monthKey}-01T00:00:00+05:30`);
}

function getNextMonthResetInfo(monthKey) {
    const [yStr, mStr] = monthKey.split('-');
    let y = Number(yStr);
    let m = Number(mStr); // 1..12
    if (m === 12) { y += 1; m = 1; } else { m += 1; }
    return {
        nextMonthKey: `${y}-${String(m).padStart(2, '0')}`,
        label: `1 ${MONTH_NAMES[m - 1]} ${y} (IST)`
    };
}

function getMonthLabel(monthKey) {
    const [yStr, mStr] = monthKey.split('-');
    const idx = Math.max(0, Math.min(11, Number(mStr) - 1));
    return `${MONTH_NAMES[idx]} ${yStr}`;
}

function parseEntryMs(raw, fallbackIso) {
    const t = raw ? Date.parse(raw) : NaN;
    if (Number.isFinite(t)) return t;
    const f = fallbackIso ? Date.parse(fallbackIso) : NaN;
    return Number.isFinite(f) ? f : 0;
}

export function computeRevenueCycleSnapshot(orderDocs, cycleData = {}, nowMs = Date.now()) {
    const todayKey = toIstDateKey(nowMs);
    const currentMonthKey = toIstMonthKey(nowMs);
    const todayStartMs = istStartOfDayMs(todayKey);
    const monthStartMs = istStartOfMonthMs(currentMonthKey);
    const nextReset = getNextMonthResetInfo(currentMonthKey);

    const lastCloseIso = serializeTimestamp(cycleData?.lastDayCloseAt);
    const lastCloseMs = lastCloseIso ? Date.parse(lastCloseIso) : 0;
    const isAfterManualClose = Number.isFinite(lastCloseMs) && lastCloseMs > todayStartMs;
    const activeDayStartMs = isAfterManualClose ? lastCloseMs : todayStartMs;

    const round2 = (n) => Math.round(n * 100) / 100;

    const today = { collectedPayments: 0, refunds: 0, netRevenue: 0, ordersCount: 0, grossOrderValue: 0 };
    const thisMonth = { collectedPayments: 0, refunds: 0, netRevenue: 0, ordersCount: 0, grossOrderValue: 0 };
    const total = { collectedPayments: 0, refunds: 0, netRevenue: 0, ordersCount: 0, grossOrderValue: 0 };

    const dailyMap = new Map();
    const monthlyMap = new Map();

    // Always seed current month so Monthly History clearly shows active month even at ₹0
    monthlyMap.set(currentMonthKey, {
        monthKey: currentMonthKey,
        label: getMonthLabel(currentMonthKey),
        isCurrentMonth: true,
        ordersCount: 0,
        collectedPayments: 0,
        refunds: 0,
        netRevenue: 0
    });

    const getDaily = (key) => {
        if (!dailyMap.has(key)) {
            dailyMap.set(key, {
                dateKey: key,
                ordersCount: 0,
                collectedPayments: 0,
                refunds: 0,
                netRevenue: 0
            });
        }
        return dailyMap.get(key);
    };

    const getMonthly = (key) => {
        if (!monthlyMap.has(key)) {
            monthlyMap.set(key, {
                monthKey: key,
                label: getMonthLabel(key),
                isCurrentMonth: key === currentMonthKey,
                ordersCount: 0,
                collectedPayments: 0,
                refunds: 0,
                netRevenue: 0
            });
        }
        return monthlyMap.get(key);
    };

    for (const doc of orderDocs) {
        const o = serializeOrder(doc);
        const orderMs = o.createdAt ? Date.parse(o.createdAt) : 0;
        const orderIsValid = Number.isFinite(orderMs) && orderMs > 0;

        total.ordersCount += 1;
        if (o.status !== 'Cancelled') total.grossOrderValue += o.total;

        if (orderIsValid) {
            const dKey = toIstDateKey(orderMs);
            const mKey = toIstMonthKey(orderMs);
            getDaily(dKey).ordersCount += 1;
            getMonthly(mKey).ordersCount += 1;

            if (orderMs >= activeDayStartMs) {
                today.ordersCount += 1;
                if (o.status !== 'Cancelled') today.grossOrderValue += o.total;
            }
            if (orderMs >= monthStartMs) {
                thisMonth.ordersCount += 1;
                if (o.status !== 'Cancelled') thisMonth.grossOrderValue += o.total;
            }
        }

        const history = Array.isArray(o.paymentHistory) ? o.paymentHistory : [];
        if (history.length > 0) {
            for (const h of history) {
                const amt = Number(h.amount) || 0;
                if (amt <= 0) continue;
                const isRefund = h.type === 'refund';
                // Use recordedAt so "Close Day" accurately splits payments entered before vs after Close Day
                const pMs = parseEntryMs(h.recordedAt || h.paymentDate, o.updatedAt || o.createdAt);

                if (isRefund) total.refunds += amt;
                else total.collectedPayments += amt;

                if (pMs > 0) {
                    const dBucket = getDaily(toIstDateKey(pMs));
                    const mBucket = getMonthly(toIstMonthKey(pMs));
                    if (isRefund) {
                        dBucket.refunds += amt;
                        mBucket.refunds += amt;
                    } else {
                        dBucket.collectedPayments += amt;
                        mBucket.collectedPayments += amt;
                    }

                    if (pMs >= activeDayStartMs) {
                        if (isRefund) today.refunds += amt;
                        else today.collectedPayments += amt;
                    }
                    if (pMs >= monthStartMs) {
                        if (isRefund) thisMonth.refunds += amt;
                        else thisMonth.collectedPayments += amt;
                    }
                }
            }
        } else if (Number(o.amountPaid) > 0) {
            const amt = Number(o.amountPaid);
            total.collectedPayments += amt;
            if (orderIsValid) {
                getDaily(toIstDateKey(orderMs)).collectedPayments += amt;
                getMonthly(toIstMonthKey(orderMs)).collectedPayments += amt;
                if (orderMs >= activeDayStartMs) today.collectedPayments += amt;
                if (orderMs >= monthStartMs) thisMonth.collectedPayments += amt;
            }
        }
    }

    today.collectedPayments = round2(today.collectedPayments);
    today.refunds = round2(today.refunds);
    today.netRevenue = Math.max(0, round2(today.collectedPayments - today.refunds));
    today.grossOrderValue = round2(today.grossOrderValue);

    thisMonth.collectedPayments = round2(thisMonth.collectedPayments);
    thisMonth.refunds = round2(thisMonth.refunds);
    thisMonth.netRevenue = Math.max(0, round2(thisMonth.collectedPayments - thisMonth.refunds));
    thisMonth.grossOrderValue = round2(thisMonth.grossOrderValue);

    total.collectedPayments = round2(total.collectedPayments);
    total.refunds = round2(total.refunds);
    total.netRevenue = Math.max(0, round2(total.collectedPayments - total.refunds));
    total.grossOrderValue = round2(total.grossOrderValue);

    const dailyHistory = [...dailyMap.values()]
        .map(d => ({
            ...d,
            collectedPayments: round2(d.collectedPayments),
            refunds: round2(d.refunds),
            netRevenue: Math.max(0, round2(d.collectedPayments - d.refunds))
        }))
        .sort((a, b) => b.dateKey.localeCompare(a.dateKey));

    const monthlyHistory = [...monthlyMap.values()]
        .map(m => ({
            ...m,
            collectedPayments: round2(m.collectedPayments),
            refunds: round2(m.refunds),
            netRevenue: Math.max(0, round2(m.collectedPayments - m.refunds))
        }))
        .sort((a, b) => b.monthKey.localeCompare(a.monthKey));

    return {
        timezone: 'Asia/Kolkata',
        todayKey,
        currentMonthKey,
        currentMonthLabel: getMonthLabel(currentMonthKey),
        nextMonthResetLabel: nextReset.label,
        openedAt: new Date(activeDayStartMs).toISOString(),
        isAfterManualClose,
        lastDayCloseAt: lastCloseIso || null,
        today,
        thisMonth,
        total,
        dailyHistory,
        monthlyHistory
    };
}

export default async function handler(req, res) {
    applyCors(req, res);
    if (handlePreflight(req, res)) return;
    if (!enforceMethod(req, res, ['GET'])) return;

    const actor = await requireAdminApiAuth(req, res);
    if (!actor) return;

    try {
        const db = await getAdminDb();
        const [ordersSnap, cycleSnap, closesSnap] = await Promise.all([
            db.collection('orders').get(),
            db.collection('siteSettings').doc('revenueCycle').get(),
            db.collection('dailyCloses').get()
        ]);

        const snapshot = computeRevenueCycleSnapshot(
            ordersSnap.docs,
            cycleSnap.exists ? cycleSnap.data() : {}
        );

        const closedDays = closesSnap.docs
            .map(d => {
                const c = d.data() || {};
                return {
                    id: d.id,
                    dateKey: c.dateKey || '',
                    openedAt: serializeTimestamp(c.openedAt),
                    closedAt: serializeTimestamp(c.closedAt),
                    closedByEmail: c.closedByEmail || '',
                    ordersCount: Number(c.ordersCount) || 0,
                    collectedPayments: Number(c.collectedPayments) || 0,
                    refunds: Number(c.refunds) || 0,
                    netRevenue: Number(c.netRevenue) || 0,
                    note: c.note || ''
                };
            })
            .sort((a, b) => String(b.closedAt || '').localeCompare(String(a.closedAt || '')))
            .slice(0, 60);

        return sendSuccess(res, 200, {
            ...snapshot,
            closedDays
        });
    } catch (err) {
        console.error('[admin/revenue-summary] Error:', err?.code || err?.message);
        return sendError(res, 500, 'REVENUE_SUMMARY_FAILED', 'Unable to load revenue summary right now.');
    }
}
