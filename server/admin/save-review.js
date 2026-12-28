// Protected Admin API: POST /api/admin/save-review
// Creates or updates a manual testimonial, external review, or press mention.
// Validates entryType, honest source labeling, rating (1-5 optional), and safe external URL.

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
import {
    ALLOWED_REVIEW_ENTRY_TYPES,
    sanitizePlainText,
    isSafeLinkUrl,
    serializeReviewAdmin
} from '../_lib/phase7-utils.js';
import { writeServerAuditLog } from '../_lib/order-constants.js';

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

    const id = cleanString(data.id || '', 128);
    if (id && !/^[a-zA-Z0-9_-]{3,128}$/.test(id)) {
        return sendError(res, 400, 'INVALID_ID', 'Invalid review ID format.');
    }

    const entryType = cleanString(data.entryType || 'testimonial', 40);
    if (!ALLOWED_REVIEW_ENTRY_TYPES.includes(entryType)) {
        return sendError(res, 400, 'INVALID_ENTRY_TYPE', 'Entry type must be testimonial, external_review, or press.');
    }

    const customerName = sanitizePlainText(data.customerName || '', 120);
    const title = sanitizePlainText(data.title || '', 160);
    const reviewText = sanitizePlainText(data.reviewText || '', 1500);
    const source = sanitizePlainText(data.source || '', 100) || (entryType === 'testimonial' ? 'Manual Entry' : '');
    const externalUrl = cleanString(data.externalUrl || '', 500);
    const reviewDateRaw = cleanString(data.reviewDate || '', 40);

    if (entryType === 'testimonial' && !customerName) {
        return sendError(res, 400, 'NAME_REQUIRED', 'Customer name or display name is required for testimonials.');
    }
    if (!reviewText && entryType !== 'press') {
        return sendError(res, 400, 'TEXT_REQUIRED', 'Review text is required.');
    }
    if (entryType === 'press' && !title && !source) {
        return sendError(res, 400, 'TITLE_REQUIRED', 'Article title or publication source is required for press mentions.');
    }
    if (entryType !== 'testimonial' && !source) {
        return sendError(res, 400, 'SOURCE_REQUIRED', 'Source name is required for external reviews and press mentions.');
    }
    if (externalUrl && !isSafeLinkUrl(externalUrl)) {
        return sendError(res, 400, 'INVALID_URL', 'External URL must be a valid http(s) link.');
    }
    if (externalUrl && !/^https?:\/\//i.test(externalUrl)) {
        return sendError(res, 400, 'INVALID_URL', 'External review or press URL must start with https:// or http://.');
    }

    let rating = null;
    if (data.rating !== undefined && data.rating !== null && data.rating !== '') {
        const parsed = Number(data.rating);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 5) {
            return sendError(res, 400, 'INVALID_RATING', 'Rating must be a whole number between 1 and 5.');
        }
        rating = parsed;
    }

    let reviewDate = null;
    if (reviewDateRaw) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(reviewDateRaw)) {
            return sendError(res, 400, 'INVALID_DATE', 'Review date must be in YYYY-MM-DD format.');
        }
        reviewDate = reviewDateRaw;
    }

    const sortOrderRaw = data.sortOrder !== undefined && data.sortOrder !== '' ? Number(data.sortOrder) : 100;
    const sortOrder = Number.isFinite(sortOrderRaw) ? Math.max(0, Math.min(9999, Math.round(sortOrderRaw))) : 100;
    const isPublished = data.isPublished === true;
    const isFeatured = data.isFeatured === true;
    const isManuallyEntered = entryType === 'testimonial' ? true : (data.isManuallyEntered === true);

    try {
        const [db, FieldValue] = await Promise.all([getAdminDb(), getFieldValue()]);
        const ts = FieldValue.serverTimestamp();
        const col = db.collection('reviews');

        const payload = {
            entryType,
            customerName,
            title,
            reviewText,
            rating,
            source,
            isManuallyEntered,
            externalUrl,
            reviewDate,
            isPublished,
            isFeatured,
            sortOrder,
            updatedAt: ts,
            updatedBy: actor.uid,
            updatedByEmail: actor.email
        };

        let docRef;
        let isCreate = false;
        if (id) {
            docRef = col.doc(id);
            const existing = await docRef.get();
            if (!existing.exists) {
                return sendError(res, 404, 'REVIEW_NOT_FOUND', 'Review record was not found.');
            }
            await docRef.update(payload);
        } else {
            isCreate = true;
            docRef = col.doc();
            await docRef.set({
                ...payload,
                archived: false,
                createdAt: ts,
                createdBy: actor.uid,
                createdByEmail: actor.email
            });
        }

        const fresh = await docRef.get();
        await writeServerAuditLog(db, FieldValue, {
            actor,
            action: isCreate ? 'review.create' : 'review.update',
            entityType: 'review',
            entityId: docRef.id,
            summary: `${isCreate ? 'Added' : 'Updated'} ${entryType.replace('_', ' ')}: ${title || customerName || source}`,
            details: { entryType, source, isPublished, isFeatured, isManuallyEntered }
        });

        return sendSuccess(res, isCreate ? 201 : 200, { review: serializeReviewAdmin(fresh) });
    } catch (err) {
        console.error('[admin/save-review] Error:', err?.code || err?.message);
        return sendError(res, 500, 'REVIEW_SAVE_FAILED', 'Unable to save review right now.');
    }
}
