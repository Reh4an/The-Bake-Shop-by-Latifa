// Protected Admin API: GET /api/admin/list-content
// Merges curated DEFAULT_CONTENT_SECTIONS with live Firestore `siteContent` records.

import { getAdminDb } from '../_lib/firebase-admin.js';
import { applyCors, handlePreflight, enforceMethod, sendSuccess, sendError } from '../_lib/validation.js';
import { requireAdminApiAuth } from '../_lib/auth-middleware.js';
import { DEFAULT_CONTENT_SECTIONS, serializeTs } from '../_lib/content-promo-utils.js';

export default async function handler(req, res) {
    applyCors(req, res);
    if (handlePreflight(req, res)) return;
    if (!enforceMethod(req, res, ['GET'])) return;

    const actor = await requireAdminApiAuth(req, res);
    if (!actor) return;

    try {
        const db = await getAdminDb();
        const snap = await db.collection('siteContent').get();
        const docMap = new Map(snap.docs.map(d => [d.id, d.data()]));

        const sections = DEFAULT_CONTENT_SECTIONS.map(def => {
            const live = docMap.get(def.sectionKey);
            if (!live) {
                return {
                    sectionKey: def.sectionKey,
                    group: def.group,
                    sectionName: def.sectionName,
                    internalDescription: def.internalDescription,
                    displayOrder: def.displayOrder,
                    status: 'default',
                    existsInDb: false,
                    hasUnpublishedChanges: false,
                    draft: { ...def.defaultContent, displayOrder: def.displayOrder },
                    published: null,
                    previousPublished: null,
                    updatedAt: null,
                    publishedAt: null,
                    updatedByEmail: ''
                };
            }

            return {
                sectionKey: def.sectionKey,
                group: live.group || def.group,
                sectionName: live.sectionName || def.sectionName,
                internalDescription: live.internalDescription || def.internalDescription,
                displayOrder: Number(live.displayOrder ?? def.displayOrder),
                status: live.status || 'draft',
                existsInDb: true,
                hasUnpublishedChanges: Boolean(live.hasUnpublishedChanges),
                draft: live.draft || { ...def.defaultContent, displayOrder: def.displayOrder },
                published: live.published || null,
                previousPublished: live.previousPublished || null,
                updatedAt: serializeTs(live.updatedAt),
                publishedAt: serializeTs(live.publishedAt),
                updatedByEmail: live.updatedByEmail || ''
            };
        });

        const summary = {
            total: sections.length,
            published: sections.filter(s => s.status === 'published').length,
            draft: sections.filter(s => s.status === 'draft' || s.hasUnpublishedChanges).length,
            unpublished: sections.filter(s => s.status === 'unpublished').length
        };

        const lastUpdated = sections
            .map(s => s.updatedAt)
            .filter(Boolean)
            .sort()
            .pop() || null;

        return sendSuccess(res, 200, { sections, summary, lastUpdated });
    } catch (err) {
        console.error('[admin/list-content] Error:', err?.code || err?.message);
        return sendError(res, 500, 'CONTENT_LOAD_FAILED', 'Unable to load website content sections.');
    }
}
