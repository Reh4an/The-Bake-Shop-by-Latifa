// Authentication & role verification module for the private owner dashboard.
// SECURITY: Never trusts a role stored in localStorage. Always verifies the signed-in
// user's `/admins/{uid}` document in Cloud Firestore against Firebase Auth `uid`.

import {
    signInWithEmailAndPassword,
    signOut,
    sendPasswordResetEmail,
    onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js';
import {
    doc,
    getDoc,
    updateDoc,
    serverTimestamp
} from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js';
import { ensureFirebase, isFirebaseConfigured } from '/shared/firebase-client.js';
import { isActiveAdmin, hasPermission } from '/shared/permissions.js';
import { getOwnerPageUrl } from '/shared/utilities.js';

export async function fetchVerifiedAdminProfile(uid) {
    const { db, error } = ensureFirebase();
    if (error || !db) {
        throw error || new Error('Firestore is not initialized.');
    }

    const snap = await getDoc(doc(db, 'admins', uid));
    if (!snap.exists()) {
        return { profile: null, reason: 'not_authorized' };
    }

    const data = snap.data();
    if (data.isActive !== true) {
        return { profile: data, reason: 'disabled' };
    }

    if (!isActiveAdmin(data)) {
        return { profile: data, reason: 'not_authorized' };
    }

    return {
        profile: {
            uid: snap.id,
            email: data.email || '',
            role: data.role,
            displayName: data.displayName || data.email || 'Admin',
            isActive: true,
            lastLoginAt: data.lastLoginAt || null
        },
        reason: null
    };
}

export async function recordAdminLogin(uid) {
    const { db } = ensureFirebase();
    if (!db || !uid) return;
    try {
        await updateDoc(doc(db, 'admins', uid), {
            lastLoginAt: serverTimestamp(),
            updatedAt: serverTimestamp()
        });
    } catch (err) {
        // Non-fatal metadata update
        console.warn('[auth] Could not update lastLoginAt:', err?.code || err?.message);
    }
}

export async function loginAdmin(email, password) {
    if (!isFirebaseConfigured()) {
        const err = new Error('Firebase is not configured yet. Update firebase/firebase-config.js first.');
        err.code = 'app/not-configured';
        throw err;
    }

    const { auth, error } = ensureFirebase();
    if (error || !auth) throw error || new Error('Firebase Auth unavailable.');

    const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
    const { profile, reason } = await fetchVerifiedAdminProfile(credential.user.uid);

    if (reason === 'disabled') {
        await signOut(auth);
        const err = new Error('Your account has been disabled. Please contact the bakery owner.');
        err.code = 'auth/user-disabled';
        throw err;
    }

    if (!profile) {
        await signOut(auth);
        const err = new Error('This account is not authorized to access the owner dashboard.');
        err.code = 'app/not-authorized';
        throw err;
    }

    await recordAdminLogin(credential.user.uid);
    return { user: credential.user, profile };
}

export async function logoutAdmin() {
    const { auth } = ensureFirebase();
    if (auth) {
        await signOut(auth);
    }
    window.location.replace(getOwnerPageUrl('login.html'));
}

export async function requestPasswordReset(email) {
    if (!isFirebaseConfigured()) {
        throw new Error('Firebase is not configured yet. Update firebase/firebase-config.js first.');
    }
    const { auth, error } = ensureFirebase();
    if (error || !auth) throw error || new Error('Firebase Auth unavailable.');
    await sendPasswordResetEmail(auth, email.trim());
}

/**
 * Protects every dashboard page.
 * Redirects unauthenticated or unauthorized users to login.html.
 * Optionally checks a required permission from shared/permissions.js.
 */
export function requireAdminAuth({ requiredPermission = null, onAuthenticated, onUnconfigured } = {}) {
    if (!isFirebaseConfigured()) {
        if (typeof onUnconfigured === 'function') {
            onUnconfigured();
        } else {
            window.location.replace(getOwnerPageUrl('login.html'));
        }
        return;
    }

    const { auth, error } = ensureFirebase();
    if (error || !auth) {
        if (typeof onUnconfigured === 'function') onUnconfigured(error);
        return;
    }

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
        if (!user) {
            window.location.replace(getOwnerPageUrl('login.html'));
            return;
        }

        try {
            const { profile, reason } = await fetchVerifiedAdminProfile(user.uid);
            if (!profile) {
                await signOut(auth);
                const msg = reason === 'disabled' ? 'disabled' : 'unauthorized';
                window.location.replace(`${getOwnerPageUrl('login.html')}?reason=${msg}`);
                return;
            }

            if (requiredPermission && !hasPermission(profile, requiredPermission)) {
                window.location.replace(`${getOwnerPageUrl('dashboard.html')}?access=denied`);
                return;
            }

            if (typeof onAuthenticated === 'function') {
                onAuthenticated({ user, profile });
            }
        } catch (err) {
            console.error('[auth] Failed to verify admin session:', err?.code || 'unknown', err?.message || err);
            await signOut(auth);
            window.location.replace(`${getOwnerPageUrl('login.html')}?reason=error`);
        }
    });

    return unsubscribe;
}

/**
 * Used on login.html to skip straight to dashboard.html if already signed in
 * as an active authorized admin.
 */
export function redirectIfAuthenticated(shouldSkip = null) {
    if (!isFirebaseConfigured()) return null;
    const { auth, error } = ensureFirebase();
    if (error || !auth) return null;

    return onAuthStateChanged(auth, async (user) => {
        if (!user) return;
        if (typeof shouldSkip === 'function' && shouldSkip()) return;
        try {
            const { profile } = await fetchVerifiedAdminProfile(user.uid);
            if (typeof shouldSkip === 'function' && shouldSkip()) return;
            if (profile) {
                window.location.replace(getOwnerPageUrl('dashboard.html'));
            }
        } catch (err) {
            console.warn('[auth] Auto-redirect check failed:', err?.code || err?.message);
        }
    });
}
