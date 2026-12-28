// Public Read-Only Discount Preview API: POST /api/validate-promo
// Authoritatively validates a promo code against live Firestore product prices & promo rules.
// NOTE: /api/create-order ALWAYS re-validates inside a transaction before applying any discount!

import { getAdminDb } from './_lib/firebase-admin.js';
import {
    applyCors,
    handlePreflight,
    enforceMethod,
    parseJsonBody,
    normalizeIndianPhone,
    sendSuccess,
    sendError
} from './_lib/validation.js';
import { checkRateLimit } from './_lib/rate-limit.js';
import {
    normalizePromoCode,
    evaluatePromotionForCart
} from './_lib/content-promo-utils.js';

function resolveProductDocId(rawId) {
    if (typeof rawId === 'number' && Number.isInteger(rawId) && rawId > 0) return `prod_${rawId}`;
    const str = String(rawId || '').trim();
    if (/^\d+$/.test(str)) return `prod_${str}`;
    if (/^[a-zA-Z0-9_-]{3,80}$/.test(str)) return str;
    return null;
}

export default async function handler(req, res) {
    applyCors(req, res);
    if (handlePreflight(req, res)) return;
    if (!enforceMethod(req, res, ['POST'])) return;

    const { data, error: bodyError, statusCode: bodyStatus } = parseJsonBody(req);
    if (bodyError) {
        return sendError(res, bodyStatus || 400, 'INVALID_BODY', bodyError);
    }

    const rl = await checkRateLimit(req, 'validate_promo', 30);
    if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSec || 60));
        return sendError(res, 429, 'RATE_LIMITED', 'Too many promo checks. Please wait a moment and try again.');
    }

    const code = normalizePromoCode(data.promoCode);
    const rawItems = Array.isArray(data.items) ? data.items : [];
    const phoneCheck = data.phone ? normalizeIndianPhone(data.phone) : { valid: false, key: '' };
    if (!code) {
        return sendError(res, 400, 'INVALID_CODE', 'Please enter a valid promo code.');
    }
    if (rawItems.length === 0 || rawItems.length > 50) {
        return sendError(res, 400, 'INVALID_CART', 'Your cart must contain at least 1 item.');
    }

    try {
        const db = await getAdminDb();

        // Lookup promo code server-side
        const promoSnap = await db.collection('promotions')
            .where('code', '==', code)
            .limit(1)
            .get();

        if (promoSnap.empty) {
            return sendError(res, 404, 'PROMO_NOT_FOUND', 'Promo code not found.');
        }

        const promoDoc = promoSnap.docs[0];
        const promoData = promoDoc.data() || {};

        // Compute authoritative subtotal from Firestore products (never trust browser prices!)
        const reqItems = [];
        for (const entry of rawItems) {
            const docId = resolveProductDocId(entry?.id ?? entry?.productId);
            const qty = Number(entry?.qty);
            if (!docId || !Number.isInteger(qty) || qty < 1 || qty > 500) continue;
            let optIdx = null;
            if (entry.optionIndex !== undefined && entry.optionIndex !== null) {
                optIdx = Number(entry.optionIndex);
            } else if (typeof entry.cartId === 'string' && entry.cartId.includes('_')) {
                optIdx = Number(entry.cartId.split('_').pop());
            }
            reqItems.push({ docId, optIdx, qty });
        }

        const uniqueIds = [...new Set(reqItems.map(i => i.docId))];
        const prodSnaps = uniqueIds.length > 0
            ? await db.getAll(...uniqueIds.map(id => db.collection('products').doc(id)))
            : [];
        const prodMap = new Map(prodSnaps.filter(s => s.exists).map(s => [s.id, s.data()]));

        const resolvedItems = [];
        let subtotal = 0;
        for (const ri of reqItems) {
            const p = prodMap.get(ri.docId);
            if (!p || p.isPublished !== true || p.isAvailable !== true) continue;
            let unitPrice = Number(p.basePrice ?? p.price ?? 0);
            if (p.hasOptions && Array.isArray(p.options) && ri.optIdx !== null && p.options[ri.optIdx]) {
                unitPrice = Number(p.options[ri.optIdx].price ?? unitPrice);
            }
            const lineTotal = unitPrice * ri.qty;
            subtotal += lineTotal;
            resolvedItems.push({
                productId: ri.docId,
                categoryId: p.categoryId || null,
                lineTotal
            });
        }

        const evalRes = evaluatePromotionForCart(promoData, resolvedItems, subtotal);
        if (!evalRes.valid) {
            return sendError(res, 400, evalRes.code, evalRes.message);
        }

        // Early UX feedback for first-order & per-customer limits when phone is provided
        // (authoritative enforcement STILL happens atomically inside /api/create-order!)
        if (phoneCheck.valid) {
            const customerId = `cust_${phoneCheck.key}`;
            if (promoData.firstOrderOnly === true) {
                const priorSnap = await db.collection('orders').where('customerId', '==', customerId).limit(20).get();
                if (priorSnap.docs.some(d => (d.data()?.status || '') !== 'Cancelled')) {
                    return sendError(res, 400, 'FIRST_ORDER_ONLY', `Promo code "${code}" is valid only on a customer's first eligible order.`);
                }
            }
            const perCustomerLimit = promoData.perCustomerLimit !== null && promoData.perCustomerLimit !== undefined
                ? Number(promoData.perCustomerLimit)
                : (promoData.firstOrderOnly === true ? 1 : null);
            if (perCustomerLimit !== null) {
                const rSnap = await db.collection('promoRedemptions').doc(`${promoDoc.id}__${phoneCheck.key}`).get();
                if (rSnap.exists) {
                    const rData = rSnap.data() || {};
                    const activeCount = Number.isFinite(Number(rData.count)) ? Math.max(0, Number(rData.count)) : (rData.status === 'released' ? 0 : 1);
                    if (activeCount >= perCustomerLimit) {
                        return sendError(
                            res,
                            400,
                            'PROMO_ALREADY_REDEEMED',
                            perCustomerLimit === 1
                                ? `You have already used promo code "${code}" with this phone number.`
                                : `You have reached the maximum uses (${perCustomerLimit}) for promo code "${code}".`
                        );
                    }
                }
            }
        }

        return sendSuccess(res, 200, {
            promo: {
                id: promoDoc.id,
                code,
                heading: promoData.publicHeading || promoData.name || code,
                discountType: promoData.discountType,
                discountValue: Number(promoData.discountValue || 0)
            },
            subtotal,
            discount: evalRes.discountAmount,
            total: evalRes.finalTotal
        });
    } catch (err) {
        console.error('[validate-promo] Error:', err?.code || err?.message);
        return sendError(res, 500, 'PROMO_CHECK_FAILED', 'Unable to validate promo code right now.');
    }
}
