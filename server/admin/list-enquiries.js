// Protected Admin API: GET /api/admin/list-enquiries
// Queries the ACTUAL Firestore collection `customCakeEnquiries` (written by POST /api/create-enquiry).

import { getAdminDb } from '../_lib/firebase-admin.js';
import { applyCors, handlePreflight, enforceMethod, sendSuccess, sendError } from '../_lib/validation.js';
import { requireAdminApiAuth } from '../_lib/auth-middleware.js';
import { serializeTs } from '../_lib/content-promo-utils.js';

const MAX_SCAN = 500;
const ALLOWED_PAGE_SIZES = [10, 20, 50];
export const ENQUIRY_STATUSES = Object.freeze(['New', 'Contacted', 'Quoted', 'Converted', 'Closed']);

export function serializeEnquiry(docSnap) {
    const d = docSnap.data() || {};
    return {
        id: docSnap.id,
        enquiryNumber: d.enquiryNumber || docSnap.id,
        customerName: d.customerName || '',
        phone: d.phone || '',
        email: d.email || null,
        occasion: d.occasion || '',
        type: Array.isArray(d.type) ? d.type : (d.type ? [String(d.type)] : []),
        theme: Array.isArray(d.theme) ? d.theme : (d.theme ? [String(d.theme)] : []),
        colors: Array.isArray(d.colors) ? d.colors : [],
        flavors: Array.isArray(d.flavors) ? d.flavors : [],
        frosting: Array.isArray(d.frosting) ? d.frosting : [],
        size: d.size || '',
        budget: d.budget !== null && d.budget !== undefined ? Number(d.budget) : null,
        quotedPrice: d.quotedPrice !== null && d.quotedPrice !== undefined ? Number(d.quotedPrice) : null,
        fulfillmentMethod: d.fulfillmentMethod || 'Store Pickup',
        requestedDate: d.requestedDate || null,
        requestedTime: d.requestedTime || null,
        deliveryAddress: d.deliveryAddress || '',
        cakeMessage: d.cakeMessage || '',
        additionalNotes: d.additionalNotes || '',
        hasReferencePhoto: Boolean(d.hasReferencePhoto),
        referencePhotoNames: Array.isArray(d.referencePhotoNames) ? d.referencePhotoNames : [],
        referenceImageUrl: d.referenceImageUrl || null,
        referencePhotoNote: d.referencePhotoNote || '',
        status: ENQUIRY_STATUSES.includes(d.status) ? d.status : (d.status || 'New'),
        convertedOrderId: d.convertedOrderId || null,
        convertedOrderNumber: d.convertedOrderNumber || null,
        statusHistory: Array.isArray(d.statusHistory) ? d.statusHistory : [],
        internalNotes: d.internalNotes || '',
        internalNotesHistory: Array.isArray(d.internalNotesHistory) ? d.internalNotesHistory : [],
        createdAt: serializeTs(d.createdAt),
        updatedAt: serializeTs(d.updatedAt),
        updatedBy: d.updatedBy || null
    };
}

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
        const dateFrom = (url.searchParams.get('dateFrom') || '').trim();
        const dateTo = (url.searchParams.get('dateTo') || '').trim();
        const requestedPage = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
        const requestedSize = parseInt(url.searchParams.get('pageSize') || '20', 10) || 20;
        const pageSize = ALLOWED_PAGE_SIZES.includes(requestedSize) ? requestedSize : 20;

        const db = await getAdminDb();
        const snap = await db.collection('customCakeEnquiries')
            .orderBy('createdAt', 'desc')
            .limit(MAX_SCAN)
            .get();

        const all = snap.docs.map(serializeEnquiry);

        const summary = {
            total: all.length,
            new: all.filter(e => e.status === 'New').length,
            contacted: all.filter(e => e.status === 'Contacted').length,
            quoted: all.filter(e => e.status === 'Quoted').length,
            converted: all.filter(e => e.status === 'Converted').length,
            closed: all.filter(e => e.status === 'Closed').length
        };

        const fromMs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
        const toMs = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;

        const filtered = all.filter(e => {
            if (statusFilter && statusFilter !== 'all' && e.status !== statusFilter) return false;
            if (fromMs || toMs) {
                const ms = e.createdAt ? new Date(e.createdAt).getTime() : null;
                if (!ms) return false;
                if (fromMs && ms < fromMs) return false;
                if (toMs && ms > toMs) return false;
            }
            if (search) {
                const phoneDigits = search.replace(/\D/g, '');
                const ePhoneDigits = String(e.phone || '').replace(/\D/g, '');
                const hay = `${e.enquiryNumber} ${e.customerName} ${e.phone} ${e.email || ''} ${e.occasion} ${e.type.join(' ')} ${e.theme.join(' ')}`.toLowerCase();
                if (!hay.includes(search) && !(phoneDigits.length >= 3 && ePhoneDigits.includes(phoneDigits))) {
                    return false;
                }
            }
            return true;
        });

        const totalItems = filtered.length;
        const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
        const page = Math.min(requestedPage, totalPages);
        const start = (page - 1) * pageSize;

        return sendSuccess(res, 200, {
            enquiries: filtered.slice(start, start + pageSize),
            summary,
            pagination: { page, pageSize, totalItems, totalPages }
        });
    } catch (err) {
        console.error('[admin/list-enquiries] Error:', err?.code || err?.message);
        return sendError(res, 500, 'ENQUIRIES_LOAD_FAILED', 'Unable to load enquiries right now.');
    }
}
