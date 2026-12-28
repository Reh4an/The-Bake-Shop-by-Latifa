// Shared validation, CORS, and response helpers for Vercel API endpoints.

import crypto from 'node:crypto';

const MAX_BODY_BYTES = 32 * 1024; // 32 KB

export function applyCors(req, res) {
    const allowedRaw = process.env.ALLOWED_ORIGINS ||
        'https://www.thebakeshopgoa.in,https://thebakeshopgoa.in,https://owner.thebakeshopgoa.in';
    const allowed = allowedRaw
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);

    const origin = req.headers?.origin || '';
    if (origin && (allowed.includes(origin) || origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:'))) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Firebase-AppCheck');
}

export function handlePreflight(req, res) {
    if (req.method === 'OPTIONS') {
        res.status(204).end();
        return true;
    }
    return false;
}

export function enforceMethod(req, res, allowedMethods = ['POST']) {
    if (!allowedMethods.includes(req.method)) {
        res.setHeader('Allow', allowedMethods.join(', '));
        sendError(res, 405, 'METHOD_NOT_ALLOWED', `Method ${req.method} is not allowed.`);
        return false;
    }
    return true;
}

export function sendSuccess(res, statusCode, data) {
    res.status(statusCode).json({
        ok: true,
        ...data
    });
}

export function sendError(res, statusCode, code, message, details = undefined) {
    const payload = {
        ok: false,
        error: {
            code,
            message
        }
    };
    if (details !== undefined) {
        payload.error.details = details;
    }
    res.status(statusCode).json(payload);
}

export function parseJsonBody(req) {
    const raw = req.body;
    if (raw === undefined || raw === null) {
        return { error: 'Request body is required.' };
    }
    if (typeof raw === 'string') {
        if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
            return { error: 'Request payload is too large.', statusCode: 413 };
        }
        try {
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                return { error: 'Request body must be a JSON object.' };
            }
            return { data: parsed };
        } catch {
            return { error: 'Invalid JSON request body.' };
        }
    }
    if (typeof raw === 'object' && !Array.isArray(raw)) {
        const size = Buffer.byteLength(JSON.stringify(raw), 'utf8');
        if (size > MAX_BODY_BYTES) {
            return { error: 'Request payload is too large.', statusCode: 413 };
        }
        return { data: raw };
    }
    return { error: 'Request body must be a JSON object.' };
}

export function cleanString(value, maxLen = 200) {
    if (typeof value !== 'string') return '';
    return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, maxLen);
}

export function cleanStringArray(value, maxItems = 15, maxItemLen = 60) {
    if (!Array.isArray(value)) return [];
    return value
        .map(v => cleanString(String(v ?? ''), maxItemLen))
        .filter(Boolean)
        .slice(0, maxItems);
}

export function normalizeIndianPhone(rawPhone) {
    const digits = String(rawPhone || '').replace(/\D/g, '');
    if (digits.length === 10) return { valid: true, normalized: `+91${digits}`, key: `91${digits}` };
    if (digits.length === 12 && digits.startsWith('91')) return { valid: true, normalized: `+${digits}`, key: digits };
    if (digits.length >= 10 && digits.length <= 15) return { valid: true, normalized: `+${digits}`, key: digits };
    return { valid: false, normalized: '', key: '' };
}

export function isValidEmail(email) {
    if (!email) return false;
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function generateReferenceNumber(prefix) {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
    return `${prefix}-${y}${m}${d}-${rand}`;
}

export function getClientIp(req) {
    const forwarded = req.headers?.['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.length > 0) {
        return forwarded.split(',')[0].trim();
    }
    return req.socket?.remoteAddress || 'unknown';
}

/**
 * Authoritative Cupcake MOQ validation mirroring frontend script.js EXACTLY:
 * - If any non-cupcake item is in the order -> both regular & mini allowed in any qty.
 * - Standalone orders:
 *   - Regular cupcakes (category === 'Cupcakes', legacyId !== 100): min 12 combined.
 *   - Mini Cupcakes (legacyId === 100 or moqGroup === 'mini_cupcakes'): min 25.
 *   - Tracked independently so neither minimum can bypass the other.
 */
export function validateCupcakeMOQServer(resolvedItems, { regularMin = 12, miniMin = 25 } = {}) {
    let regularQty = 0;
    let miniQty = 0;
    let hasOtherProduct = false;

    for (const item of resolvedItems) {
        const isMini = Number(item.legacyId) === 100 || item.moqGroup === 'mini_cupcakes';
        const isCupcake = item.categoryName === 'Cupcakes';
        if (isMini) {
            miniQty += item.qty;
        } else if (isCupcake) {
            regularQty += item.qty;
        } else {
            hasOtherProduct = true;
        }
    }

    if (hasOtherProduct) {
        return { valid: true, regularQty, miniQty, hasOtherProduct };
    }

    const errors = [];
    if (regularQty > 0 && regularQty < regularMin) {
        errors.push(`Standalone regular cupcake orders require at least ${regularMin} pieces combined (received ${regularQty}).`);
    }
    if (miniQty > 0 && miniQty < miniMin) {
        errors.push(`Standalone Mini Cupcake orders require at least ${miniMin} pieces (received ${miniQty}).`);
    }

    return {
        valid: errors.length === 0,
        regularQty,
        miniQty,
        hasOtherProduct,
        errors
    };
}
