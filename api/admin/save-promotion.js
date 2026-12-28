// Protected Admin API: POST /api/admin/save-promotion
// Creates or updates a promotion with strict server-side validation.
// Preserves usageCount on edit so admins cannot accidentally reset redemptions unless explicitly intended.

import { getAdminDb, getFieldValue, getTimestamp } from '../_lib/firebase-admin.js';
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
    ALLOWED_PROMO_TYPES,
    sanitizePlainText,
    isSafeAssetOrHttpUrl,
    normalizePromoCode,
    serializePromotionAdmin
} from '../_lib/content-promo-utils.js';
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

    const promoId = cleanString(data.id || '', 128);
    const name = sanitizePlainText(data.name || '', 120);
    const internalDescription = sanitizePlainText(data.internalDescription || '', 500);
    const publicHeading = sanitizePlainText(data.publicHeading || name, 140);
    const publicDescription = sanitizePlainText(data.publicDescription || '', 600);
    const promoType = cleanString(data.promoType || 'announcement', 40);
    const mode = data.mode === 'publish' ? 'publish' : 'draft';

    if (name.length < 2) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Promotion name must be at least 2 characters.');
    }
    if (!ALLOWED_PROMO_TYPES.includes(promoType)) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid promotion type.');
    }

    // Derive & validate discount settings
    let discountType = 'none';
    let discountValue = 0;
    let code = '';

    if (promoType !== 'announcement') {
        if (promoType === 'fixed') discountType = 'fixed';
        else if (promoType === 'percentage') discountType = 'percentage';
        else {
            discountType = data.discountType === 'fixed' ? 'fixed' : 'percentage';
        }
        discountValue = Number(data.discountValue);
        if (!Number.isFinite(discountValue) || discountValue <= 0) {
            return sendError(res, 400, 'VALIDATION_ERROR', 'Discount value must be greater than 0.');
        }
        if (discountType === 'percentage' && discountValue > 100) {
            return sendError(res, 400, 'VALIDATION_ERROR', 'Percentage discount cannot exceed 100%.');
        }
        if (discountType === 'fixed' && discountValue > 1000000) {
            return sendError(res, 400, 'VALIDATION_ERROR', 'Fixed discount is out of range.');
        }
        code = normalizePromoCode(data.code || '');
        if (code.length < 3) {
            return sendError(res, 400, 'VALIDATION_ERROR', 'Discount promotions require a promo code (3–32 alphanumeric characters).');
        }
    } else if (data.code) {
        code = normalizePromoCode(data.code);
    }

    const startDate = data.startAt ? new Date(data.startAt) : null;
    const endDate = data.endAt ? new Date(data.endAt) : null;
    if (!startDate || Number.isNaN(startDate.getTime())) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Please enter a valid start date and time.');
    }
    if (!endDate || Number.isNaN(endDate.getTime())) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Please enter a valid end date and time.');
    }
    if (endDate.getTime() <= startDate.getTime()) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'End date/time must be after start date/time.');
    }

    const minOrderAmount = data.minOrderAmount !== '' && data.minOrderAmount !== null && data.minOrderAmount !== undefined
        ? Math.max(0, Number(data.minOrderAmount) || 0)
        : 0;
    const maxDiscountRaw = data.maxDiscountAmount;
    const maxDiscountAmount = maxDiscountRaw !== '' && maxDiscountRaw !== null && maxDiscountRaw !== undefined
        ? Math.max(0, Number(maxDiscountRaw))
        : null;
    const usageLimitRaw = data.usageLimit;
    const usageLimit = usageLimitRaw !== '' && usageLimitRaw !== null && usageLimitRaw !== undefined
        ? Math.max(1, Math.floor(Number(usageLimitRaw)))
        : null;
    const firstOrderOnly = data.firstOrderOnly === true;
    const perCustomerLimitRaw = data.perCustomerLimit;
    const perCustomerLimit = perCustomerLimitRaw !== '' && perCustomerLimitRaw !== null && perCustomerLimitRaw !== undefined
        ? Math.max(1, Math.floor(Number(perCustomerLimitRaw)))
        : (firstOrderOnly ? 1 : null);
    const releaseOnCancel = data.releaseOnCancel !== false;

    if (maxDiscountAmount !== null && !Number.isFinite(maxDiscountAmount)) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid maximum discount amount.');
    }
    if (usageLimit !== null && (!Number.isInteger(usageLimit) || usageLimit < 1)) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Usage limit must be a positive whole number.');
    }
    if (perCustomerLimit !== null && (!Number.isInteger(perCustomerLimit) || perCustomerLimit < 1)) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Per-customer usage limit must be a positive whole number.');
    }

    const applicableProductIds = Array.isArray(data.applicableProductIds)
        ? [...new Set(data.applicableProductIds.map(v => cleanString(String(v), 120)).filter(Boolean))].slice(0, 50)
        : [];
    const applicableCategoryIds = Array.isArray(data.applicableCategoryIds)
        ? [...new Set(data.applicableCategoryIds.map(v => cleanString(String(v), 120)).filter(Boolean))].slice(0, 30)
        : [];

    if (promoType === 'product' && applicableProductIds.length === 0) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Select at least one applicable product for a product-specific discount.');
    }
    if (promoType === 'category' && applicableCategoryIds.length === 0) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Select at least one applicable category for a category-specific discount.');
    }

    const bannerUrl = cleanString(data.bannerUrl || '', 500);
    if (!isSafeAssetOrHttpUrl(bannerUrl)) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Banner image must be an assets/... path (no "../") or https:// URL.');
    }

    try {
        const [db, FieldValue, Timestamp] = await Promise.all([getAdminDb(), getFieldValue(), getTimestamp()]);

        // Ensure unique promo code across non-archived promotions
        if (code) {
            const dupSnap = await db.collection('promotions').where('code', '==', code).get();
            const conflict = dupSnap.docs.find(d => d.id !== promoId && d.data().archived !== true);
            if (conflict) {
                return sendError(res, 400, 'DUPLICATE_CODE', `Promo code "${code}" is already used by "${conflict.data().name}".`);
            }
        }

        const ts = FieldValue.serverTimestamp();
        const promoRef = promoId ? db.collection('promotions').doc(promoId) : db.collection('promotions').doc();
        const existingSnap = promoId ? await promoRef.get() : null;

        if (promoId && !existingSnap.exists) {
            return sendError(res, 404, 'PROMO_NOT_FOUND', 'Promotion was not found.');
        }

        const payload = {
            name,
            title: name,
            internalDescription,
            publicHeading,
            publicDescription,
            description: publicDescription,
            promoType,
            discountType,
            discountValue,
            code,
            applicableProductIds,
            applicableCategoryIds,
            minOrderAmount,
            maxDiscountAmount,
            usageLimit,
            usageCount: existingSnap?.exists ? Number(existingSnap.data().usageCount ?? 0) : 0,
            firstOrderOnly,
            perCustomerLimit,
            releaseOnCancel,
            startAt: Timestamp.fromDate(startDate),
            endAt: Timestamp.fromDate(endDate),
            startDate: startDate.toISOString(),
            endDate: endDate.toISOString(),
            isDraft: mode !== 'publish',
            isActive: mode === 'publish',
            archived: false,
            displayOnHomepage: Boolean(data.displayOnHomepage),
            displayOnMenu: Boolean(data.displayOnMenu),
            showAnnouncementBar: Boolean(data.showAnnouncementBar),
            bannerUrl,
            ...(existingSnap?.exists ? {} : { createdAt: ts }),
            updatedAt: ts,
            updatedBy: actor.uid,
            updatedByEmail: actor.email
        };

        await promoRef.set(payload, { merge: true });
        const fresh = await promoRef.get();

        await writeServerAuditLog(db, FieldValue, {
            actor,
            action: existingSnap?.exists ? 'promotion.update' : 'promotion.create',
            entityType: 'promotion',
            entityId: promoRef.id,
            summary: `${existingSnap?.exists ? 'Updated' : 'Created'} promotion "${name}" (${mode === 'publish' ? 'Active/Scheduled' : 'Draft'})`,
            details: { promoType, code: code || null, mode, discountType, discountValue }
        });

        return sendSuccess(res, existingSnap?.exists ? 200 : 201, {
            promotion: serializePromotionAdmin(fresh)
        });
    } catch (err) {
        console.error('[admin/save-promotion] Error:', err?.code || err?.message);
        return sendError(res, 500, 'PROMOTION_SAVE_FAILED', 'Unable to save promotion right now.');
    }
}
