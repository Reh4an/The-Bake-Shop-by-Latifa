// Abuse protection & rate limiter for public Vercel API endpoints.
// Uses a SHA-256 hash of `scope:ip` stored in Firestore `_rateLimits` collection
// (locked against all client access by firestore.rules) plus a lightweight in-memory burst guard.

import crypto from 'node:crypto';
import { getAdminDb } from './firebase-admin.js';
import { getClientIp } from './validation.js';

const WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const memoryBuckets = new Map();

function hashKey(scope, ip) {
    return crypto.createHash('sha256').update(`${scope}:${ip}`).digest('hex').slice(0, 32);
}

export async function checkRateLimit(req, scope, maxRequests = 8) {
    const ip = getClientIp(req);
    const key = hashKey(scope, ip);
    const now = Date.now();

    // 1. Fast in-memory check for warm serverless instance
    const mem = memoryBuckets.get(key);
    if (mem && now - mem.windowStart < WINDOW_MS) {
        if (mem.count >= maxRequests) {
            return { allowed: false, retryAfterSec: Math.ceil((WINDOW_MS - (now - mem.windowStart)) / 1000) };
        }
        mem.count += 1;
    } else {
        memoryBuckets.set(key, { windowStart: now, count: 1 });
    }

    // 2. Distributed Firestore check across serverless instances
    try {
        const db = await getAdminDb();
        const ref = db.collection('_rateLimits').doc(key);

        return await db.runTransaction(async (tx) => {
            const snap = await tx.get(ref);
            if (!snap.exists) {
                tx.set(ref, { scope, windowStart: now, count: 1, updatedAt: now });
                return { allowed: true };
            }

            const data = snap.data();
            const windowStart = Number(data.windowStart || 0);
            const count = Number(data.count || 0);

            if (now - windowStart >= WINDOW_MS) {
                tx.set(ref, { scope, windowStart: now, count: 1, updatedAt: now });
                return { allowed: true };
            }

            if (count >= maxRequests) {
                return {
                    allowed: false,
                    retryAfterSec: Math.max(1, Math.ceil((WINDOW_MS - (now - windowStart)) / 1000))
                };
            }

            tx.update(ref, { count: count + 1, updatedAt: now });
            return { allowed: true };
        });
    } catch {
        // If Firestore rate-limit check fails transiently, fall back to in-memory decision
        // rather than silently breaking legitimate customer checkouts.
        return { allowed: true, degraded: true };
    }
}
