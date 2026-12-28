// Authenticated API helper for /api/admin/* endpoints.
// Attaches the signed-in Firebase Auth user's ID token as a Bearer header.
// Server independently verifies the token & /admins/{uid} role on every call.

import { ensureFirebase } from '/shared/firebase-client.js';

export async function adminFetch(path, { method = 'GET', body = undefined } = {}) {
    const { auth } = ensureFirebase();
    const user = auth?.currentUser;
    if (!user) {
        const err = new Error('Your session has expired. Please sign in again.');
        err.code = 'AUTH_REQUIRED';
        err.status = 401;
        throw err;
    }

    const idToken = await user.getIdToken();
    const headers = {
        Authorization: `Bearer ${idToken}`
    };
    const init = { method, headers };

    if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(body);
    }

    const res = await fetch(path, init);
    let data = null;
    try {
        data = await res.json();
    } catch {
        data = null;
    }

    if (!res.ok || !data || data.ok !== true) {
        const err = new Error(data?.error?.message || `Request failed (${res.status})`);
        err.code = data?.error?.code || 'API_ERROR';
        err.status = res.status;
        throw err;
    }

    return data;
}
