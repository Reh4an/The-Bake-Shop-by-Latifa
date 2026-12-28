// Append-only audit logger matching firebase/firestore.rules `/auditLogs/{logId}` contract.
// Only active admins can create entries; nobody can update or delete them.

import {
    collection,
    addDoc,
    serverTimestamp
} from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js';
import { ensureFirebase } from '/shared/firebase-client.js';

export async function logAuditAction({
    profile,
    action,
    entityType,
    entityId = '',
    summary = '',
    details = {}
}) {
    const { db } = ensureFirebase();
    if (!db || !profile || !profile.uid) return;

    try {
        const safeDetails = details && typeof details === 'object' ? details : {};
        await addDoc(collection(db, 'auditLogs'), {
            actorUid: profile.uid,
            actorEmail: profile.email || '',
            actorRole: profile.role,
            action: String(action || '').slice(0, 100),
            entityType: String(entityType || '').slice(0, 60),
            entityId: String(entityId || '').slice(0, 128),
            summary: String(summary || '').slice(0, 500),
            details: safeDetails,
            timestamp: serverTimestamp()
        });
    } catch (err) {
        // Non-blocking audit logging; never break completed primary write
        console.warn('[audit] Could not record audit log:', err?.code || err?.message);
    }
}
