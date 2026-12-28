// Protected Admin API: POST /api/admin/update-customer
// Allows editing contact details & internal notes ONLY.
// Never allows deleting customers or tampering with order/spending counters.

import { getAdminDb, getFieldValue } from '../_lib/firebase-admin.js';
import {
    applyCors,
    handlePreflight,
    enforceMethod,
    parseJsonBody,
    cleanString,
    isValidEmail,
    sendSuccess,
    sendError
} from '../_lib/validation.js';
import { requireAdminApiAuth } from '../_lib/auth-middleware.js';
import { serializeCustomer, writeServerAuditLog } from '../_lib/order-constants.js';

export default async function handler(req, res) {
    applyCors(req, res);
    if (handlePreflight(req, res)) return;
    if (!enforceMethod(req, res, ['POST'])) return;

    const actor = await requireAdminApiAuth(req, res);
    if (!actor) return;

    const { data, error: bodyError, statusCode: bodyStatus } = parseJsonBody(req);
    if (bodyError) {
        return sendError(res, bodyStatus || 400, 'INVALID_BODY', bodyError);
    }

    const customerId = cleanString(data.customerId || '', 128);
    const name = cleanString(data.name || '', 120);
    const email = cleanString(data.email || '', 150);
    const address = cleanString(data.address || '', 400);
    const notes = cleanString(data.notes || '', 2000);

    if (!customerId || !/^[a-zA-Z0-9_-]{3,128}$/.test(customerId)) {
        return sendError(res, 400, 'INVALID_CUSTOMER_ID', 'A valid customer ID is required.');
    }
    if (name.length < 2) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Customer name must be at least 2 characters.');
    }
    if (email && !isValidEmail(email)) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Please enter a valid email address.');
    }

    try {
        const [db, FieldValue] = await Promise.all([getAdminDb(), getFieldValue()]);
        const custRef = db.collection('customers').doc(customerId);
        const snap = await custRef.get();
        if (!snap.exists) {
            return sendError(res, 404, 'CUSTOMER_NOT_FOUND', 'Customer was not found.');
        }

        const prev = snap.data() || {};
        await custRef.update({
            name,
            email: email || null,
            address,
            notes,
            updatedAt: FieldValue.serverTimestamp(),
            updatedBy: actor.uid
        });

        const updatedSnap = await custRef.get();

        await writeServerAuditLog(db, FieldValue, {
            actor,
            action: 'customer.update',
            entityType: 'customer',
            entityId: customerId,
            summary: `Updated customer profile: ${name}`,
            details: {
                previousName: prev.name || '',
                newName: name,
                emailChanged: (prev.email || null) !== (email || null),
                addressChanged: (prev.address || '') !== address,
                notesChanged: (prev.notes || '') !== notes
            }
        });

        return sendSuccess(res, 200, { customer: serializeCustomer(updatedSnap) });
    } catch (err) {
        console.error('[admin/update-customer] Error:', err?.code || err?.message);
        return sendError(res, 500, 'CUSTOMER_UPDATE_FAILED', 'Unable to update customer profile right now.');
    }
}
