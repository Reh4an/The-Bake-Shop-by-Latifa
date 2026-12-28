// Vercel Serverless Endpoint: POST /api/register-class
// Atomically validates available seats inside a Firestore transaction to prevent overbooking.

import { getAdminDb, getFieldValue, isAdminConfigured } from './_lib/firebase-admin.js';
import {
    applyCors,
    handlePreflight,
    enforceMethod,
    parseJsonBody,
    cleanString,
    normalizeIndianPhone,
    isValidEmail,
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

    const classId = cleanString(data.classId, 80);
    const studentName = cleanString(data.studentName, 120);
    const phoneResult = normalizeIndianPhone(data.phone);
    const email = cleanString(data.email || '', 150);

    if (!classId || !/^[a-zA-Z0-9_-]{3,80}$/.test(classId)) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Please select a valid baking class.');
    }
    if (studentName.length < 2) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Please enter the student name.');
    }
    if (!phoneResult.valid) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Please enter a valid phone number.');
    }
    if (email && !isValidEmail(email)) {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Please enter a valid email address.');
    }

    if (!isAdminConfigured()) {
        return sendError(
            res,
            503,
            'BACKEND_NOT_CONFIGURED',
            'Class registration service is not configured yet. Please complete Firebase Admin setup.'
        );
    }

    if (!(await verifyAppCheckIfEnforced(req, res))) return;

    const maxRegs = Number(process.env.RATE_LIMIT_MAX_REGISTRATIONS_PER_10MIN || 6);
    const rateCheck = await checkRateLimit(req, 'register_class', maxRegs);
    if (!rateCheck.allowed) {
        res.setHeader('Retry-After', String(rateCheck.retryAfterSec || 60));
        return sendError(res, 429, 'RATE_LIMITED', 'Too many registration requests. Please wait a moment and try again.');
    }

    try {
        const [db, FieldValue] = await Promise.all([getAdminDb(), getFieldValue()]);
        const classRef = db.collection('bakingClasses').doc(classId);
        const regRef = db.collection('classRegistrations').doc();

        const result = await db.runTransaction(async (tx) => {
            const classSnap = await tx.get(classRef);
            if (!classSnap.exists) {
                return { error: { code: 'CLASS_NOT_FOUND', status: 404, message: 'Baking class not found.' } };
            }

            const cls = classSnap.data();
            if (cls.isActive !== true) {
                return { error: { code: 'CLASS_INACTIVE', status: 400, message: 'This baking class is not open for registration.' } };
            }

            if (cls.registrationDeadline) {
                const deadline = new Date(cls.registrationDeadline);
                if (!Number.isNaN(deadline.getTime()) && Date.now() > deadline.getTime()) {
                    return { error: { code: 'DEADLINE_PASSED', status: 400, message: 'Registration deadline has passed.' } };
                }
            }

            const availableSeats = Number(cls.availableSeats ?? 0);
            if (availableSeats < 1) {
                return { error: { code: 'CLASS_FULL', status: 409, message: 'Sorry, this class is fully booked.' } };
            }

            const timestamp = FieldValue.serverTimestamp();
            tx.update(classRef, {
                availableSeats: availableSeats - 1,
                updatedAt: timestamp
            });

            tx.set(regRef, {
                classId,
                classTitle: cls.title || '',
                studentName,
                phone: phoneResult.normalized,
                email: email || null,
                registrationStatus: Number(cls.price || 0) > 0 ? 'Pending Payment' : 'Confirmed',
                paymentStatus: Number(cls.price || 0) > 0 ? 'Pending' : 'Not Required',
                registrationDate: timestamp,
                createdAt: timestamp,
                updatedAt: timestamp
            });

            return {
                registrationId: regRef.id,
                classTitle: cls.title || '',
                remainingSeats: availableSeats - 1
            };
        });

        if (result.error) {
            return sendError(res, result.error.status, result.error.code, result.error.message);
        }

        return sendSuccess(res, 201, result);
    } catch (err) {
        console.error('[register-class] Error:', err?.code || err?.message);
        return sendError(res, 500, 'REGISTRATION_FAILED', 'Could not complete registration right now. Please try again.');
    }
}
