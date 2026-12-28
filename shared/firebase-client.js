// Shared Firebase Web SDK initialization (ES Modules, Spark-plan compatible).
// Uses official Firebase CDN modular SDK v11.0.2 — no bundler required.

import { initializeApp, getApps, getApp } from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js';
import {
    getAuth,
    browserLocalPersistence,
    setPersistence
} from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js';
import { getFirestore } from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js';
import { firebaseConfig, FIREBASE_CONFIG_IS_PLACEHOLDER } from '/firebase/firebase-config.js';

let app = null;
let auth = null;
let db = null;
let initError = null;

export function isFirebaseConfigured() {
    return !FIREBASE_CONFIG_IS_PLACEHOLDER;
}

export function getFirebaseInitError() {
    return initError;
}

export function ensureFirebase() {
    if (FIREBASE_CONFIG_IS_PLACEHOLDER) {
        initError = new Error(
            'Firebase is not configured yet. Please replace placeholder values in firebase/firebase-config.js with your project config.'
        );
        return { app: null, auth: null, db: null, error: initError };
    }

    if (!app) {
        try {
            app = getApps().length ? getApp() : initializeApp(firebaseConfig);
            auth = getAuth(app);
            db = getFirestore(app);
            setPersistence(auth, browserLocalPersistence).catch(() => {
                // Non-fatal in private browsing modes that restrict local persistence
            });
            initError = null;
        } catch (err) {
            initError = err;
        }
    }

    return { app, auth, db, error: initError };
}
