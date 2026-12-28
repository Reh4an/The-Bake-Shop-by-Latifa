// Server-side authentication, authorization, and App Check middleware
// for Vercel serverless endpoints.

import { getAdminAuth, getAdminDb, getAdminAppCheck } from './firebase-admin.js';
import { sendError } from './validation.js';

/**
 * Optional Firebase App Check verification for public submission routes.
 * Enabled strictly when ENFORCE_APP_CHECK === 'true' in server env vars.
 */
export async function verifyAppCheckIfEnforced(req, res) {
    if (process.env.ENFORCE_APP_CHECK !== 'true') {
        return true;
    }

    const token = req.headers?.['x-firebase-appcheck'];
    if (!token || typeof token !== 'string') {
        sendError(res, 401, 'APP_CHECK_MISSING', 'Missing verification token.');
        return false;
    }

    try {
        await (await getAdminAppCheck()).verifyToken(token);
        return true;
    } catch {
        sendError(res, 401, 'APP_CHECK_INVALID', 'Invalid verification token.');
        return false;
    }
}

/**
 * Verifies a Firebase Auth Bearer token AND checks `/admins/{uid}` in Firestore.
 * Use this on every private administrative API route added in later phases.
 *
 * @returns {{ uid: string, email: string, role: 'owner'|'administrator', displayName: string } | null}
 */
export async function requireAdminApiAuth(req, res, { ownerOnly = false } = {}) {
    const authHeader = req.headers?.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
        sendError(res, 401, 'AUTH_REQUIRED', 'Authentication token is required.');
        return null;
    }

    const idToken = authHeader.slice(7).trim();
    if (!idToken) {
        sendError(res, 401, 'AUTH_REQUIRED', 'Authentication token is missing.');
        return null;
    }

    try {
        const decoded = await (await getAdminAuth()).verifyIdToken(idToken, true);
        const adminSnap = await (await getAdminDb()).collection('admins').doc(decoded.uid).get();

        if (!adminSnap.exists) {
            sendError(res, 403, 'FORBIDDEN', 'Account is not authorized for dashboard access.');
            return null;
        }

        const adminData = adminSnap.data();
        if (adminData.isActive !== true || !['owner', 'administrator'].includes(adminData.role)) {
            sendError(res, 403, 'ACCOUNT_DISABLED', 'Account is inactive or lacks required permissions.');
            return null;
        }

        if (ownerOnly && adminData.role !== 'owner') {
            sendError(res, 403, 'OWNER_ONLY', 'This action requires owner privileges.');
            return null;
        }

        return {
            uid: decoded.uid,
            email: adminData.email || decoded.email || '',
            role: adminData.role,
            displayName: adminData.displayName || ''
        };
    } catch {
        sendError(res, 401, 'AUTH_INVALID', 'Invalid or expired authentication token.');
        return null;
    }
}
