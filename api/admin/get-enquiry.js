// Protected Admin API: GET /api/admin/get-enquiry?id=<enquiryId>

import { getAdminDb } from '../_lib/firebase-admin.js';
import { applyCors, handlePreflight, enforceMethod, cleanString, sendSuccess, sendError } from '../_lib/validation.js';
import { requireAdminApiAuth } from '../_lib/auth-middleware.js';
import { serializeEnquiry, ENQUIRY_STATUSES } from './list-enquiries.js';

export default async function handler(req, res) {
    applyCors(req, res);
    if (handlePreflight(req, res)) return;
    if (!enforceMethod(req, res, ['GET'])) return;

    const actor = await requireAdminApiAuth(req, res);
    if (!actor) return;

    try {
        const url = new URL(req.url || '/', 'http://localhost');
        const enquiryId = cleanString(url.searchParams.get('id') || '', 128);
        if (!enquiryId || !/^[a-zA-Z0-9_-]{3,128}$/.test(enquiryId)) {
            return sendError(res, 400, 'INVALID_ENQUIRY_ID', 'A valid enquiry ID is required.');
        }

        const db = await getAdminDb();
        const snap = await db.collection('customCakeEnquiries').doc(enquiryId).get();
        if (!snap.exists) {
            return sendError(res, 404, 'ENQUIRY_NOT_FOUND', 'Enquiry was not found.');
        }

        return sendSuccess(res, 200, {
            enquiry: serializeEnquiry(snap),
            allowedStatuses: ENQUIRY_STATUSES
        });
    } catch (err) {
        console.error('[admin/get-enquiry] Error:', err?.code || err?.message);
        return sendError(res, 500, 'ENQUIRY_LOAD_FAILED', 'Unable to load enquiry details.');
    }
}
