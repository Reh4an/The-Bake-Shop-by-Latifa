// Protected Admin API: POST /api/admin/save-content
// Supports Draft vs Publish workflow: save_draft, publish, unpublish, discard_draft, restore_previous.
// Editing a draft NEVER overwrites published content visible to customers.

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
    DEFAULT_CONTENT_SECTIONS,
    sanitizePlainText,
    isSafeLinkUrl,
    isSafeAssetOrHttpUrl,
    serializeTs
} from '../_lib/content-promo-utils.js';
import { writeServerAuditLog } from '../_lib/order-constants.js';

const DEF_MAP = new Map(DEFAULT_CONTENT_SECTIONS.map(d => [d.sectionKey, d]));
const ALLOWED_ACTIONS = ['save_draft', 'publish', 'unpublish', 'discard_draft', 'restore_previous'];

function sanitizeDraftPayload(raw, fallbackOrder) {
    const heading = sanitizePlainText(raw?.heading || '', 200);
    const body = sanitizePlainText(raw?.body || '', 3000);
    const ctaLabel = sanitizePlainText(raw?.ctaLabel || '', 60);
    const ctaUrl = cleanString(raw?.ctaUrl || '', 300);
    const imageUrl = cleanString(raw?.imageUrl || '', 500);
    const displayOrderRaw = Number(raw?.displayOrder);
    const displayOrder = Number.isFinite(displayOrderRaw) && displayOrderRaw >= 0 && displayOrderRaw <= 10000
        ? Math.round(displayOrderRaw)
        : fallbackOrder;

    if (!isSafeLinkUrl(ctaUrl)) {
        return { error: 'CTA URL must be an https:// link, a local .html page, or a #section anchor.' };
    }
    if (!isSafeAssetOrHttpUrl(imageUrl)) {
        return { error: 'Image URL must be an assets/... path (no "../") or https:// URL.' };
    }

    return {
        content: { heading, body, ctaLabel, ctaUrl, imageUrl, displayOrder }
    };
}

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

    const sectionKey = cleanString(data.sectionKey || '', 80);
    const action = cleanString(data.action || 'save_draft', 40);
    const def = DEF_MAP.get(sectionKey);

    if (!def) {
        return sendError(res, 400, 'INVALID_SECTION', 'Unknown website content section.');
    }
    if (!ALLOWED_ACTIONS.includes(action)) {
        return sendError(res, 400, 'INVALID_ACTION', 'Unsupported content action.');
    }

    try {
        const [db, FieldValue] = await Promise.all([getAdminDb(), getFieldValue()]);
        const docRef = db.collection('siteContent').doc(sectionKey);
        const snap = await docRef.get();
        const existing = snap.exists ? snap.data() : null;
        const ts = FieldValue.serverTimestamp();

        let update = {};
        let auditAction = 'content.update';
        let summary = '';

        if (action === 'save_draft') {
            const parsed = sanitizeDraftPayload(data.content, def.displayOrder);
            if (parsed.error) return sendError(res, 400, 'VALIDATION_ERROR', parsed.error);

            const hasPublished = existing?.status === 'published' && existing?.published;
            const changedFromPub = hasPublished
                ? JSON.stringify(parsed.content) !== JSON.stringify(existing.published)
                : false;

            update = {
                sectionKey,
                group: def.group,
                sectionName: def.sectionName,
                internalDescription: sanitizePlainText(data.internalDescription ?? existing?.internalDescription ?? def.internalDescription, 400),
                displayOrder: parsed.content.displayOrder,
                draft: parsed.content,
                published: existing?.published || null,
                previousPublished: existing?.previousPublished || null,
                status: hasPublished ? 'published' : (existing?.status === 'unpublished' ? 'unpublished' : 'draft'),
                hasUnpublishedChanges: hasPublished ? changedFromPub : true,
                ...(snap.exists ? {} : { createdAt: ts }),
                updatedAt: ts,
                updatedBy: actor.uid,
                updatedByEmail: actor.email
            };
            auditAction = snap.exists ? 'content.update' : 'content.create';
            summary = `Saved draft for "${def.sectionName}"`;
        } else if (action === 'publish') {
            const rawDraft = data.content || existing?.draft || def.defaultContent;
            const parsed = sanitizeDraftPayload(rawDraft, def.displayOrder);
            if (parsed.error) return sendError(res, 400, 'VALIDATION_ERROR', parsed.error);

            const prevPub = existing?.published || null;
            update = {
                sectionKey,
                group: def.group,
                sectionName: def.sectionName,
                internalDescription: sanitizePlainText(data.internalDescription ?? existing?.internalDescription ?? def.internalDescription, 400),
                displayOrder: parsed.content.displayOrder,
                draft: parsed.content,
                published: parsed.content,
                previousPublished: prevPub,
                status: 'published',
                hasUnpublishedChanges: false,
                publishedAt: ts,
                ...(snap.exists ? {} : { createdAt: ts }),
                updatedAt: ts,
                updatedBy: actor.uid,
                updatedByEmail: actor.email
            };
            auditAction = 'content.publish';
            summary = `Published "${def.sectionName}"`;
        } else if (action === 'unpublish') {
            if (!snap.exists) {
                return sendError(res, 400, 'NOT_PUBLISHED', 'This section has not been saved yet.');
            }
            update = {
                status: 'unpublished',
                hasUnpublishedChanges: false,
                updatedAt: ts,
                updatedBy: actor.uid,
                updatedByEmail: actor.email
            };
            auditAction = 'content.unpublish';
            summary = `Unpublished "${def.sectionName}"`;
        } else if (action === 'discard_draft') {
            if (!snap.exists) {
                return sendError(res, 200, 'NOTHING_TO_DISCARD', 'No draft to discard.');
            }
            const revertTo = existing.published || { ...def.defaultContent, displayOrder: def.displayOrder };
            update = {
                draft: revertTo,
                hasUnpublishedChanges: false,
                updatedAt: ts,
                updatedBy: actor.uid,
                updatedByEmail: actor.email
            };
            auditAction = 'content.update';
            summary = `Discarded draft changes on "${def.sectionName}"`;
        } else if (action === 'restore_previous') {
            if (!existing?.previousPublished) {
                return sendError(res, 400, 'NO_PREVIOUS_VERSION', 'No previous published version is available to restore.');
            }
            update = {
                draft: existing.previousPublished,
                published: existing.previousPublished,
                previousPublished: existing.published || null,
                status: 'published',
                hasUnpublishedChanges: false,
                publishedAt: ts,
                updatedAt: ts,
                updatedBy: actor.uid,
                updatedByEmail: actor.email
            };
            auditAction = 'content.restore';
            summary = `Restored previous published version of "${def.sectionName}"`;
        }

        await docRef.set(update, { merge: true });
        const fresh = (await docRef.get()).data();

        await writeServerAuditLog(db, FieldValue, {
            actor,
            action: auditAction,
            entityType: 'siteContent',
            entityId: sectionKey,
            summary,
            details: { sectionKey, action, status: fresh.status }
        });

        return sendSuccess(res, 200, {
            section: {
                sectionKey,
                group: fresh.group,
                sectionName: fresh.sectionName,
                internalDescription: fresh.internalDescription || '',
                displayOrder: fresh.displayOrder,
                status: fresh.status,
                existsInDb: true,
                hasUnpublishedChanges: Boolean(fresh.hasUnpublishedChanges),
                draft: fresh.draft,
                published: fresh.published || null,
                previousPublished: fresh.previousPublished || null,
                updatedAt: serializeTs(fresh.updatedAt),
                publishedAt: serializeTs(fresh.publishedAt),
                updatedByEmail: fresh.updatedByEmail || ''
            }
        });
    } catch (err) {
        console.error('[admin/save-content] Error:', err?.code || err?.message);
        return sendError(res, 500, 'CONTENT_SAVE_FAILED', 'Unable to save website content right now.');
    }
}
