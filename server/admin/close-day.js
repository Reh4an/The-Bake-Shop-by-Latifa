// Protected Admin API: POST /api/admin/close-day
// Archives the current open-day revenue shift into an immutable `dailyCloses` snapshot
// and advances `siteSettings/revenueCycle.lastDayCloseAt` so Today's Revenue resets to ₹0
// WITHOUT deleting or modifying any historical orders, payments, monthly revenue, or total revenue.

import { getAdminDb, getFieldValue } from '../_lib/firebase-admin.js';
import {
    applyCors,
    handlePreflight,
    enforceMethod,
    parseJsonBody,
    cleanString,
    sendSuccess,
    sendError
} from '../_lib/validation.js';
import { requireAdminApiAuth } from '../_lib/auth-middleware.js';
import { writeServerAuditLog } from '../_lib/order-constants.js';
import { computeRevenueCycleSnapshot } from './revenue-summary.js';

export default async function handler(req, res) {
    applyCors(req, res);
    if (handlePreflight(req, res)) return;
    if (!enforceMethod(req, res, ['POST'])) return;

    const actor = await requireAdminApiAuth(req, res);
    if (!actor) return;

    let note = '';
    if (req.body) {
        const parsed = parseJsonBody(req);
        if (!parsed.error && parsed.data?.note) {
            note = cleanString(parsed.data.note, 300);
        }
    }

    try {
        const [db, FieldValue] = await Promise.all([getAdminDb(), getFieldValue()]);
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();

        const [ordersSnap, cycleSnap] = await Promise.all([
            db.collection('orders').get(),
            db.collection('siteSettings').doc('revenueCycle').get()
        ]);

        const snapshot = computeRevenueCycleSnapshot(
            ordersSnap.docs,
            cycleSnap.exists ? cycleSnap.data() : {},
            nowMs
        );

        const closeRef = db.collection('dailyCloses').doc();
        const cycleRef = db.collection('siteSettings').doc('revenueCycle');

        const closeRecord = {
            dateKey: snapshot.todayKey,
            monthKey: snapshot.currentMonthKey,
            timezone: 'Asia/Kolkata',
            openedAt: snapshot.openedAt,
            closedAt: nowIso,
            closedByUid: actor.uid,
            closedByEmail: actor.email || '',
            ordersCount: snapshot.today.ordersCount,
            grossOrderValue: snapshot.today.grossOrderValue,
            collectedPayments: snapshot.today.collectedPayments,
            refunds: snapshot.today.refunds,
            netRevenue: snapshot.today.netRevenue,
            note,
            createdAt: FieldValue.serverTimestamp()
        };

        const batch = db.batch();
        batch.set(closeRef, closeRecord);
        batch.set(cycleRef, {
            lastDayCloseAt: nowIso,
            lastClosedDateKey: snapshot.todayKey,
            lastCloseId: closeRef.id,
            updatedAt: FieldValue.serverTimestamp(),
            updatedBy: actor.uid,
            updatedByEmail: actor.email || ''
        }, { merge: true });
        await batch.commit();

        await writeServerAuditLog(db, FieldValue, {
            actor,
            action: 'revenue.close_day',
            entityType: 'dailyClose',
            entityId: closeRef.id,
            summary: `Closed day (${snapshot.todayKey}): ₹${snapshot.today.netRevenue} net collected, ${snapshot.today.ordersCount} order(s)`,
            details: {
                dateKey: snapshot.todayKey,
                ordersCount: snapshot.today.ordersCount,
                collectedPayments: snapshot.today.collectedPayments,
                refunds: snapshot.today.refunds,
                netRevenue: snapshot.today.netRevenue
            }
        });

        return sendSuccess(res, 201, {
            closedDay: { id: closeRef.id, ...closeRecord },
            newDayOpenedAt: nowIso
        });
    } catch (err) {
        console.error('[admin/close-day] Error:', err?.code || err?.message);
        return sendError(res, 500, 'CLOSE_DAY_FAILED', 'Unable to close the day right now.');
    }
}
