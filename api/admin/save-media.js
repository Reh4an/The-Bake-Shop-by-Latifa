// Protected Admin API: POST /api/admin/save-media
// Creates or updates a gallery/media metadata record referencing an existing repo asset or safe https:// URL.
// Spark-safe: NO image blobs stored in Firestore, NO Firebase Storage uploads.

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
    ALLOWED_MEDIA_CATEGORIES,
    ALLOWED_MEDIA_PLACEMENTS,
    isSafeMediaPath,
    normalizeMediaPath,
    sanitizePlainText,
    serializeMediaAdmin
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
        return sendError(res, 400, 'INVALID_ID', 'Invalid media ID format.');
    }

    const rawPath = cleanString(data.imageUrl || data.imagePath || '', 500);
    if (!isSafeMediaPath(rawPath)) {
        return sendError(
            res,
            400,
            'INVALID_IMAGE_PATH',
            'Image path must reference assets/..., og cake pics/..., or a safe https:// URL (no path traversal).'
        );
    }
    const imageUrl = normalizeMediaPath(rawPath);

    const title = sanitizePlainText(data.title || '', 140);
    if (!title) {
        return sendError(res, 400, 'TITLE_REQUIRED', 'Image title is required.');
    }
    const caption = sanitizePlainText(data.caption || '', 600);
    const altText = sanitizePlainText(data.altText || '', 220) || title;

    const category = cleanString(data.category || 'cakes', 40);
    if (!ALLOWED_MEDIA_CATEGORIES.includes(category)) {
        return sendError(res, 400, 'INVALID_CATEGORY', 'Unsupported media category.');
    }

    const rawPlacements = Array.isArray(data.placements) ? data.placements : ['gallery'];
    const placements = [...new Set(rawPlacements.map(p => cleanString(String(p), 30)).filter(p => ALLOWED_MEDIA_PLACEMENTS.includes(p)))];
    if (placements.length === 0) {
        return sendError(res, 400, 'PLACEMENT_REQUIRED', 'Select at least one placement (gallery, homepage, or about).');
    }

    const sortOrderRaw = data.sortOrder !== undefined && data.sortOrder !== '' ? Number(data.sortOrder) : 100;
    const sortOrder = Number.isFinite(sortOrderRaw) ? Math.max(0, Math.min(9999, Math.round(sortOrderRaw))) : 100;
    const isPublished = data.isPublished === true;
    const isFeatured = data.isFeatured === true;

    try {
        const [db, FieldValue] = await Promise.all([getAdminDb(), getFieldValue()]);
        const ts = FieldValue.serverTimestamp();
        const col = db.collection('gallery');

        const payload = {
            title,
            caption,
            imageUrl,
            altText,
            category,
            placements,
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
                return sendError(res, 404, 'MEDIA_NOT_FOUND', 'Media record was not found.');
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
            action: isCreate ? 'media.create' : 'media.update',
            entityType: 'gallery',
            entityId: docRef.id,
            summary: `${isCreate ? 'Added' : 'Updated'} media item "${title}"`,
            details: { imageUrl, category, placements, isPublished, isFeatured }
        });

        return sendSuccess(res, isCreate ? 201 : 200, { media: serializeMediaAdmin(fresh) });
    } catch (err) {
        console.error('[admin/save-media] Error:', err?.code || err?.message);
        return sendError(res, 500, 'MEDIA_SAVE_FAILED', 'Unable to save media item right now.');
    }
}
