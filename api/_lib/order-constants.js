// Shared server-side constants & transition rules for Phase 5 Orders & Customers Management.

export const ORDER_STATUSES = Object.freeze([
    'Awaiting Confirmation',
    'Confirmed',
    'Preparing',
    'Ready for Pickup',
    'Out for Delivery',
    'Completed',
    'Cancelled'
]);

export const PAYMENT_STATUSES = Object.freeze([
    'Pending',
    'Partially Paid',
    'Paid',
    'Refunded'
]);

export const PAYMENT_METHODS = Object.freeze([
    'Cash',
    'UPI',
    'Bank Transfer',
    'Card',
    'Other'
]);

// Strict state machine — prevents invalid regressions or marking Cancelled as Completed.
export const ALLOWED_STATUS_TRANSITIONS = Object.freeze({
    'Awaiting Confirmation': ['Confirmed', 'Cancelled'],
    'Confirmed': ['Preparing', 'Ready for Pickup', 'Out for Delivery', 'Cancelled'],
    'Preparing': ['Ready for Pickup', 'Out for Delivery', 'Completed', 'Cancelled'],
    'Ready for Pickup': ['Completed', 'Cancelled'],
    'Out for Delivery': ['Completed', 'Cancelled'],
    'Completed': [],
    'Cancelled': []
});

export function isValidStatusTransition(currentStatus, nextStatus) {
    if (!ORDER_STATUSES.includes(nextStatus)) return false;
    if (currentStatus === nextStatus) return false;
    const allowed = ALLOWED_STATUS_TRANSITIONS[currentStatus] || [];
    return allowed.includes(nextStatus);
}

export function serializeTimestamp(val) {
    if (!val) return null;
    if (typeof val.toDate === 'function') return val.toDate().toISOString();
    if (val instanceof Date) return val.toISOString();
    if (typeof val === 'string') return val;
    return null;
}

export function computePaymentSummary(orderData) {
    const total = Math.max(0, Number(orderData.total ?? orderData.subtotal ?? 0));
    const history = Array.isArray(orderData.paymentHistory) ? orderData.paymentHistory : [];

    // Prefer stored authoritative amountPaid if present, otherwise derive from history
    let amountPaid = Number.isFinite(Number(orderData.amountPaid))
        ? Math.max(0, Number(orderData.amountPaid))
        : 0;

    if (!Number.isFinite(Number(orderData.amountPaid)) && history.length > 0) {
        amountPaid = history.reduce((sum, entry) => {
            const amt = Number(entry.amount) || 0;
            return entry.type === 'refund' ? sum - amt : sum + amt;
        }, 0);
        amountPaid = Math.max(0, amountPaid);
    }

    const balanceDue = Math.max(0, total - amountPaid);
    const paymentStatus = orderData.paymentStatus || (
        amountPaid <= 0 ? 'Pending' : (balanceDue <= 0 ? 'Paid' : 'Partially Paid')
    );

    return { total, amountPaid, balanceDue, paymentStatus, paymentHistory: history };
}

export function serializeOrder(docSnap) {
    const d = docSnap.data() || {};
    const payment = computePaymentSummary(d);
    const items = Array.isArray(d.items) ? d.items : [];
    const statusHistory = Array.isArray(d.statusHistory) ? d.statusHistory : [];

    return {
        id: docSnap.id,
        orderNumber: d.orderNumber || docSnap.id,
        customerId: d.customerId || null,
        customerName: d.customerName || '',
        phone: d.phone || '',
        email: d.email || null,
        items,
        itemCount: items.reduce((s, i) => s + (Number(i.qty) || 0), 0),
        subtotal: Number(d.subtotal ?? payment.total),
        discount: Number(d.discount ?? 0),
        total: payment.total,
        fulfillmentMethod: d.fulfillmentMethod || 'pickup',
        deliveryAddress: d.deliveryAddress || '',
        requestedDate: d.requestedDate || null,
        requestedTime: d.requestedTime || null,
        customerInstructions: d.customerInstructions || '',
        internalNotes: d.internalNotes || '',
        cancellationReason: d.cancellationReason || '',
        status: d.status || 'Awaiting Confirmation',
        statusHistory,
        paymentStatus: payment.paymentStatus,
        amountPaid: payment.amountPaid,
        balanceDue: payment.balanceDue,
        paymentHistory: payment.paymentHistory,
        source: d.source || 'website_whatsapp',
        createdAt: serializeTimestamp(d.createdAt),
        updatedAt: serializeTimestamp(d.updatedAt),
        updatedBy: d.updatedBy || null
    };
}

export function serializeCustomer(docSnap) {
    const d = docSnap.data() || {};
    return {
        id: docSnap.id,
        name: d.name || '',
        phone: d.phone || '',
        email: d.email || null,
        address: d.address || '',
        notes: d.notes || '',
        totalOrders: Number(d.totalOrders ?? 0),
        completedOrders: Number(d.completedOrders ?? 0),
        totalSpent: Number(d.totalSpent ?? 0),
        totalCompletedSpend: Number(d.totalCompletedSpend ?? 0),
        firstOrderAt: serializeTimestamp(d.firstOrderAt),
        lastOrderAt: serializeTimestamp(d.lastOrderAt),
        createdAt: serializeTimestamp(d.createdAt),
        updatedAt: serializeTimestamp(d.updatedAt)
    };
}

export async function writeServerAuditLog(db, FieldValue, {
    actor,
    action,
    entityType,
    entityId,
    summary,
    details = {}
}) {
    try {
        await db.collection('auditLogs').add({
            actorUid: actor.uid,
            actorEmail: actor.email || '',
            actorRole: actor.role,
            action: String(action || '').slice(0, 100),
            entityType: String(entityType || '').slice(0, 60),
            entityId: String(entityId || '').slice(0, 128),
            summary: String(summary || '').slice(0, 500),
            details: details && typeof details === 'object' ? details : {},
            timestamp: FieldValue.serverTimestamp()
        });
    } catch (err) {
        console.warn('[audit-server] Failed to record audit log:', err?.code || err?.message);
    }
}
