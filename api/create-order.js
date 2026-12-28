// Vercel Serverless Endpoint: POST /api/create-order
// Validates cart items, variants, availability, cupcake MOQ, and computes authoritative
// prices server-side from Firestore before creating the order and customer record.

import { getAdminDb, getFieldValue, isAdminConfigured } from './_lib/firebase-admin.js';
import {
    applyCors,
    handlePreflight,
    enforceMethod,
    parseJsonBody,
    cleanString,
    normalizeIndianPhone,
    isValidEmail,
    generateReferenceNumber,
    validateCupcakeMOQServer,
    sendSuccess,
    sendError
} from './_lib/validation.js';
import { checkRateLimit } from './_lib/rate-limit.js';
import { verifyAppCheckIfEnforced } from './_lib/auth-middleware.js';
import { normalizePromoCode, evaluatePromotionForCart } from './_lib/content-promo-utils.js';
import { writeServerAuditLog } from './_lib/order-constants.js';

function resolveProductDocId(rawId) {
    if (typeof rawId === 'number' && Number.isInteger(rawId) && rawId > 0) {
        return `prod_${rawId}`;
    }
    const str = String(rawId || '').trim();
    if (/^\d+$/.test(str)) return `prod_${str}`;
    if (/^[a-zA-Z0-9_-]{3,80}$/.test(str)) return str;
    return null;
}

function buildWhatsAppOrderMessage(orderNumber, resolvedItems, subtotal, discount, total, promoCode = null) {
    let msg = `Hi Latifa! I would like to place an order:\n\n`;
    for (const item of resolvedItems) {
        msg += `- ${item.name} (x${item.qty}) = Rs. ${item.lineTotal}\n`;
    }
    if (discount > 0 && promoCode) {
        msg += `\nSubtotal: Rs. ${subtotal}\n`;
        msg += `Discount (${promoCode}): -Rs. ${discount}\n`;
        msg += `*Total: Rs. ${total}*\nOrder Ref: ${orderNumber}\n\nPlease let me know the payment details. Thank you!`;
    } else {
        msg += `\n*Total: Rs. ${total}*\nOrder Ref: ${orderNumber}\n\nPlease let me know the payment details. Thank you!`;
    }
    return msg;
}

export default async function handler(req, res) {
    applyCors(req, res);
    if (handlePreflight(req, res)) return;
    if (!enforceMethod(req, res, ['POST'])) return;

    const { data, error: bodyError, statusCode: bodyStatus } = parseJsonBody(req);
    if (bodyError) {
        return sendError(res, bodyStatus || 400, 'INVALID_BODY', bodyError);
    }

    // Validate customer fields BEFORE touching Firebase so malformed requests fail fast
    const customerName = cleanString(data.customerName, 120);
    const phoneResult = normalizeIndianPhone(data.phone);
    const emailRaw = cleanString(data.email || '', 150);
    const fulfillmentMethod = data.fulfillmentMethod === 'delivery' ? 'delivery' : 'pickup';
    const deliveryAddress = cleanString(data.deliveryAddress || '', 400);
    const requestedDate = cleanString(data.requestedDate || '', 30);
    const requestedTime = cleanString(data.requestedTime || '', 40);
    const instructions = cleanString(data.instructions || '', 500);
    const rawItems = data.items;

    if (customerName.length < 2) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Please enter your full name.');
    }
    if (!phoneResult.valid) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Please enter a valid phone number.');
    }
    if (emailRaw && !isValidEmail(emailRaw)) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Please enter a valid email address.');
    }
    if (fulfillmentMethod === 'delivery' && deliveryAddress.length < 8) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Please enter a complete delivery address.');
    }
    if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > 50) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Order must contain between 1 and 50 line items.');
    }

    // Reject obviously malformed item entries immediately (ignore any client-sent price/total!)
    const requestedItems = [];
    for (const entry of rawItems) {
        if (!entry || typeof entry !== 'object') {
            return sendError(res, 400, 'INVALID_ITEM', 'Each cart item must be a valid object.');
        }
        const docId = resolveProductDocId(entry.id ?? entry.productId);
        const qty = Number(entry.qty);
        if (!docId) {
            return sendError(res, 400, 'INVALID_PRODUCT_ID', 'Invalid product identifier.');
        }
        if (!Number.isInteger(qty) || qty < 1 || qty > 500) {
            return sendError(res, 400, 'INVALID_QUANTITY', 'Item quantity must be a whole number between 1 and 500.');
        }

        // Preserve option index from `optionIndex` or existing `cartId` ("{id}_{optionIndex}")
        let optionIndex = null;
        if (entry.optionIndex !== undefined && entry.optionIndex !== null) {
            optionIndex = Number(entry.optionIndex);
        } else if (typeof entry.cartId === 'string' && entry.cartId.includes('_')) {
            const parts = entry.cartId.split('_');
            optionIndex = Number(parts[1]);
        }

        if (optionIndex !== null && (!Number.isInteger(optionIndex) || optionIndex < 0)) {
            return sendError(res, 400, 'INVALID_OPTION', 'Invalid product variant selected.');
        }

        requestedItems.push({ docId, optionIndex, qty });
    }

    if (!isAdminConfigured()) {
        return sendError(
            res,
            503,
            'BACKEND_NOT_CONFIGURED',
            'Order service is not configured yet. Please complete Firebase Admin setup.'
        );
    }

    if (!(await verifyAppCheckIfEnforced(req, res))) return;

    const maxOrders = Number(process.env.RATE_LIMIT_MAX_ORDERS_PER_10MIN || 8);
    const rateCheck = await checkRateLimit(req, 'create_order', maxOrders);
    if (!rateCheck.allowed) {
        res.setHeader('Retry-After', String(rateCheck.retryAfterSec || 60));
        return sendError(res, 429, 'RATE_LIMITED', 'Too many order requests. Please wait a moment and try again.');
    }

    try {
        const [db, FieldValue] = await Promise.all([getAdminDb(), getFieldValue()]);

        // Load optional MOQ settings from siteSettings/orderingSettings (defaults: 12 / 25)
        let regularMin = 12;
        let miniMin = 25;
        const settingsSnap = await db.collection('siteSettings').doc('orderingSettings').get();
        if (settingsSnap.exists) {
            const s = settingsSnap.data();
            if (Number.isInteger(s.regularCupcakeMinQty) && s.regularCupcakeMinQty > 0) {
                regularMin = s.regularCupcakeMinQty;
            }
            if (Number.isInteger(s.miniCupcakeMinQty) && s.miniCupcakeMinQty > 0) {
                miniMin = s.miniCupcakeMinQty;
            }
        }

        // Batch-fetch authoritative product records from Firestore
        const uniqueDocIds = [...new Set(requestedItems.map(i => i.docId))];
        const productRefs = uniqueDocIds.map(id => db.collection('products').doc(id));
        const productSnaps = await db.getAll(...productRefs);
        const productsById = new Map();
        for (const snap of productSnaps) {
            if (snap.exists) {
                productsById.set(snap.id, snap.data());
            }
        }

        // Resolve authoritative prices, names, and variants (never trust browser prices!)
        const resolvedItems = [];
        let subtotal = 0;

        for (const reqItem of requestedItems) {
            const product = productsById.get(reqItem.docId);
            if (!product) {
                return sendError(res, 400, 'PRODUCT_NOT_FOUND', `Product "${reqItem.docId}" was not found.`);
            }
            if (product.isPublished !== true || product.isAvailable !== true) {
                return sendError(res, 400, 'PRODUCT_UNAVAILABLE', `"${product.name}" is currently unavailable.`);
            }

            let unitPrice = Number(product.basePrice ?? product.price);
            let snapshotName = product.name;
            let variantName = null;
            let cartId = String(product.legacyId ?? reqItem.docId);

            if (product.hasOptions === true && Array.isArray(product.options) && product.options.length > 0) {
                if (reqItem.optionIndex === null || !product.options[reqItem.optionIndex]) {
                    return sendError(res, 400, 'OPTION_REQUIRED', `Please select a valid option for "${product.name}".`);
                }
                const opt = product.options[reqItem.optionIndex];
                unitPrice = Number(opt.price);
                variantName = opt.name;
                snapshotName = `${product.name} (${opt.name})`;
                cartId = `${product.legacyId ?? reqItem.docId}_${reqItem.optionIndex}`;
            }

            if (!Number.isFinite(unitPrice) || unitPrice < 0) {
                return sendError(res, 500, 'INVALID_PRODUCT_PRICE', `Invalid catalog price for "${product.name}".`);
            }

            const lineTotal = unitPrice * reqItem.qty;
            subtotal += lineTotal;

            resolvedItems.push({
                productId: reqItem.docId,
                legacyId: product.legacyId ?? null,
                cartId,
                name: snapshotName,
                variantName,
                categoryId: product.categoryId || null,
                categoryName: product.categoryName || '',
                moqGroup: product.moqGroup || null,
                unitPrice,
                qty: reqItem.qty,
                lineTotal
            });
        }

        // Enforce server-side Cupcake MOQ (12 regular combined / 25 mini standalone)
        const moqCheck = validateCupcakeMOQServer(resolvedItems, { regularMin, miniMin });
        if (!moqCheck.valid) {
            return sendError(res, 400, 'MOQ_VIOLATION', moqCheck.errors.join(' '), {
                regularQty: moqCheck.regularQty,
                miniQty: moqCheck.miniQty,
                regularMin,
                miniMin
            });
        }

        // Optional server-validated promo code (NEVER trust client discount or final total!)
        const promoCode = normalizePromoCode(data.promoCode || '');
        let promoDocRef = null;
        if (promoCode) {
            const promoQuery = await db.collection('promotions').where('code', '==', promoCode).limit(1).get();
            if (promoQuery.empty) {
                return sendError(res, 400, 'PROMO_NOT_FOUND', `Promo code "${promoCode}" is not valid.`);
            }
            promoDocRef = promoQuery.docs[0].ref;
        }

        let discount = 0;
        let total = Math.max(0, subtotal);
        let appliedPromotion = null;

        const orderNumber = generateReferenceNumber('BSL');
        const customerId = `cust_${phoneResult.key}`;
        const orderRef = db.collection('orders').doc();
        const customerRef = db.collection('customers').doc(customerId);
        const redemptionRef = promoDocRef
            ? db.collection('promoRedemptions').doc(`${promoDocRef.id}__${phoneResult.key}`)
            : null;
        const priorOrdersQuery = promoDocRef
            ? db.collection('orders').where('customerId', '==', customerId).limit(20)
            : null;
        const timestamp = FieldValue.serverTimestamp();

        const txResult = await db.runTransaction(async (tx) => {
            const custSnap = await tx.get(customerRef);
            const promoSnap = promoDocRef ? await tx.get(promoDocRef) : null;
            const redemptionSnap = redemptionRef ? await tx.get(redemptionRef) : null;
            const priorOrdersSnap = priorOrdersQuery ? await tx.get(priorOrdersQuery) : null;

            // Atomically validate promo, first-order eligibility, per-customer limit & global limit
            if (promoDocRef) {
                if (!promoSnap || !promoSnap.exists) {
                    return { error: { status: 400, code: 'PROMO_NOT_FOUND', message: `Promo code "${promoCode}" is not valid.` } };
                }
                const promoData = promoSnap.data() || {};
                const evalRes = evaluatePromotionForCart(promoData, resolvedItems, subtotal);
                if (!evalRes.valid) {
                    return { error: { status: 400, code: evalRes.code, message: evalRes.message } };
                }

                // First-order-only check (excludes Cancelled orders; enforced per normalized phone)
                if (promoData.firstOrderOnly === true) {
                    const hasQualifyingOrder = priorOrdersSnap
                        ? priorOrdersSnap.docs.some(d => (d.data()?.status || '') !== 'Cancelled')
                        : false;
                    if (hasQualifyingOrder) {
                        return {
                            error: {
                                status: 400,
                                code: 'FIRST_ORDER_ONLY',
                                message: `Promo code "${promoCode}" is valid only on a customer's first eligible order.`
                            }
                        };
                    }
                }

                // Per-customer redemption limit check (atomic via deterministic doc ID)
                const perCustomerLimit = promoData.perCustomerLimit !== null && promoData.perCustomerLimit !== undefined
                    ? Number(promoData.perCustomerLimit)
                    : (promoData.firstOrderOnly === true ? 1 : null);
                const rData = redemptionSnap && redemptionSnap.exists ? (redemptionSnap.data() || {}) : null;
                const activeRedemptions = rData
                    ? (Number.isFinite(Number(rData.count)) ? Math.max(0, Number(rData.count)) : (rData.status === 'released' ? 0 : 1))
                    : 0;

                if (perCustomerLimit !== null && activeRedemptions >= perCustomerLimit) {
                    return {
                        error: {
                            status: 400,
                            code: 'PROMO_ALREADY_REDEEMED',
                            message: perCustomerLimit === 1
                                ? `You have already used promo code "${promoCode}" with this phone number.`
                                : `You have reached the maximum uses (${perCustomerLimit}) for promo code "${promoCode}".`
                        }
                    };
                }

                discount = evalRes.discountAmount;
                total = evalRes.finalTotal;
                appliedPromotion = {
                    id: promoSnap.id,
                    code: promoCode,
                    name: promoData.name || promoCode,
                    discountType: promoData.discountType,
                    discountValue: Number(promoData.discountValue ?? 0),
                    discountAmount: discount,
                    releaseOnCancel: promoData.releaseOnCancel !== false
                };

                tx.update(promoDocRef, {
                    usageCount: FieldValue.increment(1),
                    updatedAt: timestamp
                });

                const prevOrderIds = Array.isArray(rData?.orderIds) ? rData.orderIds.slice(-20) : [];
                tx.set(redemptionRef, {
                    promoId: promoSnap.id,
                    promoCode,
                    customerId,
                    phoneKey: phoneResult.key,
                    orderId: orderRef.id,
                    orderNumber,
                    discountAmount: discount,
                    status: 'reserved',
                    count: activeRedemptions + 1,
                    orderIds: [...prevOrderIds, orderRef.id],
                    firstRedeemedAt: rData?.firstRedeemedAt || timestamp,
                    lastRedeemedAt: timestamp,
                    updatedAt: timestamp
                });
            }

            if (custSnap.exists) {
                tx.update(customerRef, {
                    name: customerName,
                    phone: phoneResult.normalized,
                    ...(emailRaw ? { email: emailRaw } : {}),
                    ...(fulfillmentMethod === 'delivery' && deliveryAddress ? { address: deliveryAddress } : {}),
                    totalOrders: FieldValue.increment(1),
                    lastOrderAt: timestamp,
                    updatedAt: timestamp
                });
            } else {
                tx.set(customerRef, {
                    name: customerName,
                    phone: phoneResult.normalized,
                    email: emailRaw || null,
                    address: fulfillmentMethod === 'delivery' ? deliveryAddress : '',
                    totalOrders: 1,
                    completedOrders: 0,
                    totalSpent: 0,
                    totalCompletedSpend: 0,
                    notes: '',
                    firstOrderAt: timestamp,
                    lastOrderAt: timestamp,
                    createdAt: timestamp,
                    updatedAt: timestamp
                });
            }

            tx.set(orderRef, {
                orderNumber,
                customerId,
                customerName,
                phone: phoneResult.normalized,
                email: emailRaw || null,
                items: resolvedItems.map(({ moqGroup, ...snapshot }) => snapshot),
                subtotal,
                discount,
                total,
                ...(appliedPromotion ? { appliedPromotion } : {}),
                fulfillmentMethod,
                deliveryAddress: fulfillmentMethod === 'delivery' ? deliveryAddress : '',
                requestedDate: requestedDate || null,
                requestedTime: requestedTime || null,
                customerInstructions: instructions,
                internalNotes: '',
                status: 'Awaiting Confirmation',
                statusHistory: [
                    {
                        status: 'Awaiting Confirmation',
                        changedAt: new Date().toISOString(),
                        changedBy: 'customer_submission'
                    }
                ],
                paymentStatus: 'Pending',
                source: 'website_whatsapp',
                createdAt: timestamp,
                updatedAt: timestamp
            });

            return { ok: true };
        });

        if (txResult?.error) {
            return sendError(res, txResult.error.status, txResult.error.code, txResult.error.message);
        }

        if (appliedPromotion) {
            await writeServerAuditLog(db, FieldValue, {
                actor: { uid: 'customer_checkout', email: '', role: 'customer' },
                action: 'promotion.redeemed',
                entityType: 'promotion',
                entityId: appliedPromotion.id,
                summary: `Promo ${appliedPromotion.code} redeemed on order ${orderNumber} (-Rs. ${appliedPromotion.discountAmount})`,
                details: { orderNumber, code: appliedPromotion.code, discountAmount: appliedPromotion.discountAmount }
            });
        }

        return sendSuccess(res, 201, {
            orderId: orderRef.id,
            orderNumber,
            status: 'Awaiting Confirmation',
            subtotal,
            discount,
            total,
            ...(appliedPromotion ? { appliedPromotion } : {}),
            items: resolvedItems.map(i => ({ name: i.name, qty: i.qty, unitPrice: i.unitPrice, lineTotal: i.lineTotal })),
            whatsappMessage: buildWhatsAppOrderMessage(orderNumber, resolvedItems, subtotal, discount, total, appliedPromotion?.code || null)
        });
    } catch (err) {
        console.error('[create-order] Error:', err?.code || err?.message);
        return sendError(res, 500, 'ORDER_SAVE_FAILED', 'We could not save your order right now. Please try again.');
    }
}
