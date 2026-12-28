// Protected Admin API: POST /api/admin/delete-enquiry
// OWNER-ONLY permanent deletion of a custom cake enquiry (e.g., testing enquiries).
// Removes the document along with its embedded statusHistory & internalNotesHistory,
// and records a compact audit entry in auditLogs.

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

export default async function handler(req, res) {
    applyCors(req, res);
    if (handlePreflight(req, res)) return;
    if (!enforceMethod(req, res, ['POST'])) return;

    const actor = await requireAdminApiAuth(req, res);
    if (!actor) return;

    if (actor.role !== 'owner') {
        return sendError(res, 403, 'OWNER_ONLY', 'Only the Owner account can permanently delete custom cake enquiries.');
    }

    const { data, error: bodyError, statusCode: bodyStatus } = parseJsonBody(req);
    if (bodyError) {
        return sendError(res, bodyStatus || 400, 'INVALID_BODY', bodyError);
    }

    const enquiryId = cleanString(data.enquiryId || '', 128);
    const confirmEnquiryNumber = cleanString(data.confirmEnquiryNumber || '', 60).toUpperCase();

    if (!enquiryId || !/^[a-zA-Z0-9_-]{3,128}$/.test(enquiryId)) {
        return sendError(res, 400, 'INVALID_ENQUIRY_ID', 'A valid enquiry ID is required.');
    }

    try {
        const [db, FieldValue] = await Promise.all([getAdminDb(), getFieldValue()]);
        const ref = db.collection('customCakeEnquiries').doc(enquiryId);
        const snap = await ref.get();

        if (!snap.exists) {
            return sendError(res, 404, 'ENQUIRY_NOT_FOUND', 'Enquiry was not found.');
        }

        const cur = snap.data() || {};
        const enquiryNumber = String(cur.enquiryNumber || enquiryId).toUpperCase();

        if (!confirmEnquiryNumber || confirmEnquiryNumber !== enquiryNumber) {
            return sendError(
                res,
                400,
                'CONFIRMATION_MISMATCH',
                `Enquiry reference confirmation does not match "${enquiryNumber}".`
            );
        }

        await ref.delete();

        await writeServerAuditLog(db, FieldValue, {
            actor,
            action: 'enquiry.delete_permanent',
            entityType: 'customCakeEnquiry',
            entityId: enquiryId,
            summary: `Permanently deleted custom cake enquiry ${enquiryNumber}`,
            details: {
                enquiryNumber,
                previousStatus: cur.status || ''
            }
        });

        return sendSuccess(res, 200, {
            deletedEnquiryId: enquiryId,
            deletedEnquiryNumber: enquiryNumber
        });
    } catch (err) {
        console.error('[admin/delete-enquiry] Error:', err?.code || err?.message);
        return sendError(res, 500, 'DELETE_ENQUIRY_FAILED', 'Unable to delete enquiry right now.');
    }
}
