// Protected Admin API: GET /api/admin/list-promotions
// Returns real lifecycle-computed summary counts, filtered/paginated promotions,
// and lightweight product/category lists for restriction pickers.

import { getAdminDb } from '../_lib/firebase-admin.js';
import { applyCors, handlePreflight, enforceMethod, sendSuccess, sendError } from '../_lib/validation.js';
import { requireAdminApiAuth } from '../_lib/auth-middleware.js';
import { serializePromotionAdmin } from '../_lib/content-promo-utils.js';

const ALLOWED_PAGE_SIZES = [10, 20, 50];

export default async function handler(req, res) {
    applyCors(req, res);
    if (handlePreflight(req, res)) return;
    if (!enforceMethod(req, res, ['GET'])) return;

    const actor = await requireAdminApiAuth(req, res);
    if (!actor) return;

    try {
        const url = new URL(req.url || '/', 'http://localhost');
        const search = (url.searchParams.get('search') || '').trim().toLowerCase();
        const statusFilter = (url.searchParams.get('status') || 'all').trim();
        const typeFilter = (url.searchParams.get('promoType') || 'all').trim();
        const sort = (url.searchParams.get('sort') || 'updated_desc').trim();
        const includeMeta = url.searchParams.get('includeMeta') === '1';
        const requestedPage = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
        const requestedSize = parseInt(url.searchParams.get('pageSize') || '20', 10) || 20;
        const pageSize = ALLOWED_PAGE_SIZES.includes(requestedSize) ? requestedSize : 20;

        const db = await getAdminDb();
        const promoSnap = await db.collection('promotions').get();
        const allPromos = promoSnap.docs.map(serializePromotionAdmin);

        const summary = {
            total: allPromos.filter(p => p.lifecycleStatus !== 'Archived').length,
            active: allPromos.filter(p => p.lifecycleStatus === 'Active').length,
            scheduled: allPromos.filter(p => p.lifecycleStatus === 'Scheduled').length,
            expired: allPromos.filter(p => p.lifecycleStatus === 'Expired').length,
            draft: allPromos.filter(p => p.lifecycleStatus === 'Draft').length,
            inactive: allPromos.filter(p => p.lifecycleStatus === 'Inactive').length,
            archived: allPromos.filter(p => p.lifecycleStatus === 'Archived').length
        };

        let filtered = allPromos.filter(p => {
            if (statusFilter === 'all') {
                if (p.lifecycleStatus === 'Archived') return false;
            } else if (p.lifecycleStatus !== statusFilter) {
                return false;
            }
            if (typeFilter !== 'all' && p.promoType !== typeFilter) return false;
            if (search) {
                const hay = `${p.name} ${p.publicHeading} ${p.code}`.toLowerCase();
                if (!hay.includes(search)) return false;
            }
            return true;
        });

        filtered.sort((a, b) => {
            if (sort === 'start_asc') return new Date(a.startAt || 0) - new Date(b.startAt || 0);
            if (sort === 'start_desc') return new Date(b.startAt || 0) - new Date(a.startAt || 0);
            if (sort === 'end_asc') return new Date(a.endAt || 0) - new Date(b.endAt || 0);
            return new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0);
        });

        const totalFiltered = filtered.length;
        const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
        const page = Math.min(requestedPage, totalPages);
        const start = (page - 1) * pageSize;

        const payload = {
            promotions: filtered.slice(start, start + pageSize),
            summary,
            pagination: {
                page,
                pageSize,
                totalItems: totalFiltered,
                totalPages
            }
        };

        if (includeMeta) {
            const [catSnap, prodSnap] = await Promise.all([
                db.collection('categories').get(),
                db.collection('products').get()
            ]);
            payload.categories = catSnap.docs
                .map(d => ({ id: d.id, name: d.data().name || d.id }))
                .sort((a, b) => a.name.localeCompare(b.name));
            payload.products = prodSnap.docs
                .map(d => ({ id: d.id, name: d.data().name || d.id, categoryName: d.data().categoryName || '' }))
                .sort((a, b) => a.name.localeCompare(b.name));
        }

        return sendSuccess(res, 200, payload);
    } catch (err) {
        console.error('[admin/list-promotions] Error:', err?.code || err?.message);
        return sendError(res, 500, 'PROMOTIONS_LOAD_FAILED', 'Unable to load promotions right now.');
    }
}
