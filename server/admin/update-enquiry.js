// Protected Admin API: POST /api/admin/update-enquiry
// Saves private internal notes (with author UID + timestamp history) and optional quoted price.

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
import { serializeEnquiry } from './list-enquiries.js';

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

    const enquiryId = cleanString(data.enquiryId || '', 128);
    const noteText = cleanString(data.note || '', 1500);
    const internalNotes = data.internalNotes !== undefined ? cleanString(data.internalNotes || '', 2000) : undefined;
    const quotedRaw = data.quotedPrice;
    const quotedPrice = quotedRaw !== '' && quotedRaw !== null && quotedRaw !== undefined
        ? Number(quotedRaw)
        : undefined;

    if (!enquiryId || !/^[a-zA-Z0-9_-]{3,128}$/.test(enquiryId)) {
        return sendError(res, 400, 'INVALID_ENQUIRY_ID', 'A valid enquiry ID is required.');
    }
    if (quotedPrice !== undefined && (!Number.isFinite(quotedPrice) || quotedPrice < 0 || quotedPrice > 1000000)) {
        return sendError(res, 400, 'INVALID_QUOTE', 'Quoted price must be a non-negative number.');
    }

    try {
        const [db, FieldValue] = await Promise.all([getAdminDb(), getFieldValue()]);
        const ref = db.collection('customCakeEnquiries').doc(enquiryId);
        const snap = await ref.get();
        if (!snap.exists) {
            return sendError(res, 404, 'ENQUIRY_NOT_FOUND', 'Enquiry was not found.');
        }

        const cur = snap.data() || {};
        const update = {
            updatedAt: FieldValue.serverTimestamp(),
            updatedBy: actor.uid
        };

        if (noteText) {
            const notesHistory = Array.isArray(cur.internalNotesHistory) ? [...cur.internalNotesHistory] : [];
            notesHistory.push({
                text: noteText,
                authorUid: actor.uid,
                authorEmail: actor.email || '',
                authorRole: actor.role,
                createdAt: new Date().toISOString()
            });
            update.internalNotesHistory = notesHistory;
            update.internalNotes = noteText;
        } else if (internalNotes !== undefined) {
            update.internalNotes = internalNotes;
        }

        if (quotedPrice !== undefined) {
            update.quotedPrice = quotedPrice;
        }

        await ref.update(update);
        const fresh = await ref.get();

        await writeServerAuditLog(db, FieldValue, {
            actor,
            action: 'enquiry.update',
            entityType: 'customCakeEnquiry',
            entityId: enquiryId,
            summary: `Updated internal notes/quote on ${cur.enquiryNumber || enquiryId}`,
            details: {
                addedNote: Boolean(noteText),
                quotedPrice: quotedPrice !== undefined ? quotedPrice : null
            }
        });

        return sendSuccess(res, 200, { enquiry: serializeEnquiry(fresh) });
    } catch (err) {
        console.error('[admin/update-enquiry] Error:', err?.code || err?.message);
        return sendError(res, 500, 'ENQUIRY_UPDATE_FAILED', 'Unable to save enquiry notes.');
    }
}
