// Vercel Serverless Endpoint: POST /api/create-enquiry
// Validates and records Custom Cake Designer enquiries in Firestore before WhatsApp opens.
// NOTE: Reference photos remain local browser File objects on Spark plan (no Storage yet).

import { getAdminDb, getFieldValue, isAdminConfigured } from './_lib/firebase-admin.js';
import {
    applyCors,
    handlePreflight,
    enforceMethod,
    parseJsonBody,
    cleanString,
    cleanStringArray,
    normalizeIndianPhone,
    generateReferenceNumber,
    sendSuccess,
    sendError
} from './_lib/validation.js';
import { checkRateLimit } from './_lib/rate-limit.js';
import { verifyAppCheckIfEnforced } from './_lib/auth-middleware.js';

export default async function handler(req, res) {
    applyCors(req, res);
    if (handlePreflight(req, res)) return;
    if (!enforceMethod(req, res, ['POST'])) return;

    const { data, error: bodyError, statusCode: bodyStatus } = parseJsonBody(req);
    if (bodyError) {
        return sendError(res, bodyStatus || 400, 'INVALID_BODY', bodyError);
    }

    const customerName = cleanString(data.customerName || data.name, 150);
    const phoneRaw = cleanString(data.phone || data.contact || '', 40);
    const phoneResult = normalizeIndianPhone(phoneRaw || customerName);

    if (customerName.length < 2) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Please enter your name.');
    }
    if (phoneRaw && !phoneResult.valid) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Please enter a valid 10-digit contact phone number.');
    }

    const fulfillmentMethod = String(data.fulfillmentMethod || '').toLowerCase() === 'delivery'
        ? 'Delivery'
        : 'Store Pickup';
    const deliveryAddress = cleanString(data.deliveryAddress || '', 400);
    if (fulfillmentMethod === 'Delivery' && deliveryAddress.length < 8) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Please provide a delivery address.');
    }

    const budgetNum = Number(data.budget);
    const budget = Number.isFinite(budgetNum) && budgetNum >= 0 && budgetNum <= 500000 ? budgetNum : null;

    const enquiryPayload = {
        customerName,
        phone: phoneResult.valid ? phoneResult.normalized : phoneRaw,
        occasion: cleanString(data.occasion || '', 80) || 'Not specified',
        type: cleanStringArray(data.type, 10, 50),
        theme: cleanStringArray(data.theme, 10, 50),
        colors: cleanStringArray(data.colors, 12, 50),
        flavors: cleanStringArray(data.flavors, 12, 50),
        frosting: cleanStringArray(data.frosting, 10, 50),
        size: cleanString(data.size || '', 60),
        budget,
        fulfillmentMethod,
        requestedDate: cleanString(data.fulfillDate || data.requestedDate || '', 30) || null,
        requestedTime: cleanString(data.fulfillTime || data.requestedTime || '', 40) || null,
        deliveryAddress: fulfillmentMethod === 'Delivery' ? deliveryAddress : '',
        cakeMessage: cleanString(data.message || data.cakeMessage || '', 60),
        additionalNotes: cleanString(data.notes || data.additionalNotes || '', 600),
        hasReferencePhoto: Boolean(data.hasReferencePhoto),
        referencePhotoNames: cleanStringArray(data.referencePhotoNames, 5, 120),
        referenceImageUrl: null, // Reserved for future approved image storage
        referencePhotoNote: data.hasReferencePhoto
            ? 'Customer selected a reference photo locally and will attach it in WhatsApp.'
            : ''
    };

    if (!isAdminConfigured()) {
        return sendError(
            res,
            503,
            'BACKEND_NOT_CONFIGURED',
            'Enquiry service is not configured yet. Please complete Firebase Admin setup.'
        );
    }

    if (!(await verifyAppCheckIfEnforced(req, res))) return;

    const maxEnquiries = Number(process.env.RATE_LIMIT_MAX_ENQUIRIES_PER_10MIN || 6);
    const rateCheck = await checkRateLimit(req, 'create_enquiry', maxEnquiries);
    if (!rateCheck.allowed) {
        res.setHeader('Retry-After', String(rateCheck.retryAfterSec || 60));
        return sendError(res, 429, 'RATE_LIMITED', 'Too many enquiry requests. Please wait a moment and try again.');
    }

    try {
        const [db, FieldValue] = await Promise.all([getAdminDb(), getFieldValue()]);
        const enquiryNumber = generateReferenceNumber('ENQ');
        const timestamp = FieldValue.serverTimestamp();

        const docRef = await db.collection('customCakeEnquiries').add({
            enquiryNumber,
            ...enquiryPayload,
            status: 'New',
            internalNotes: '',
            createdAt: timestamp,
            updatedAt: timestamp
        });

        return sendSuccess(res, 201, {
            enquiryId: docRef.id,
            enquiryNumber,
            status: 'New'
        });
    } catch (err) {
        console.error('[create-enquiry] Error:', err?.code || err?.message);
        return sendError(res, 500, 'ENQUIRY_SAVE_FAILED', 'We could not save your enquiry right now. Please try again.');
    }
}
