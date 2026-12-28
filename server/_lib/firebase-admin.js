// Server-side Firebase Admin SDK initialization (Vercel Serverless Functions & CLI scripts ONLY).
// Uses lazy dynamic imports so malformed requests fail fast and local offline tests run cleanly.
// NEVER import this file from browser/frontend JavaScript.

let adminApp = null;
let sdkCache = null;

function readServerEnvConfig() {
    const projectId = (process.env.FIREBASE_PROJECT_ID || '').trim();
    const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '').trim();
    const privateKeyRaw = process.env.FIREBASE_PRIVATE_KEY || '';
    const privateKey = privateKeyRaw.replace(/\\n/g, '\n').trim();

    if (
        !projectId ||
        projectId.startsWith('YOUR_') ||
        !clientEmail ||
        clientEmail.startsWith('YOUR_') ||
        !privateKey ||
        privateKey.includes('YOUR_PRIVATE_KEY_HERE')
    ) {
        const err = new Error('Server Firebase Admin credentials are not configured.');
        err.code = 'ADMIN_NOT_CONFIGURED';
        err.statusCode = 503;
        throw err;
    }

    return { projectId, clientEmail, privateKey };
}

async function loadAdminSdk() {
    if (sdkCache) return sdkCache;
    const [appMod, fsMod, authMod, appCheckMod] = await Promise.all([
        import('firebase-admin/app'),
        import('firebase-admin/firestore'),
        import('firebase-admin/auth'),
        import('firebase-admin/app-check')
    ]);
    sdkCache = {
        initializeApp: appMod.initializeApp,
        getApps: appMod.getApps,
        cert: appMod.cert,
        getFirestore: fsMod.getFirestore,
        FieldValue: fsMod.FieldValue,
        Timestamp: fsMod.Timestamp,
        getAuth: authMod.getAuth,
        getAppCheck: appCheckMod.getAppCheck
    };
    return sdkCache;
}

export function isAdminConfigured() {
    try {
        readServerEnvConfig();
        return true;
    } catch {
        return false;
    }
}

export async function getAdminApp() {
    if (adminApp) return adminApp;
    const sdk = await loadAdminSdk();
    const existing = sdk.getApps();
    if (existing.length > 0) {
        adminApp = existing[0];
        return adminApp;
    }

    const { projectId, clientEmail, privateKey } = readServerEnvConfig();
    adminApp = sdk.initializeApp({
        credential: sdk.cert({
            projectId,
            clientEmail,
            privateKey
        }),
        projectId
    });
    return adminApp;
}

export async function getAdminDb() {
    const [sdk, app] = await Promise.all([loadAdminSdk(), getAdminApp()]);
    return sdk.getFirestore(app);
}

export async function getAdminAuth() {
    const [sdk, app] = await Promise.all([loadAdminSdk(), getAdminApp()]);
    return sdk.getAuth(app);
}

export async function getAdminAppCheck() {
    const [sdk, app] = await Promise.all([loadAdminSdk(), getAdminApp()]);
    return sdk.getAppCheck(app);
}

export async function getFieldValue() {
    const sdk = await loadAdminSdk();
    return sdk.FieldValue;
}

export async function getTimestamp() {
    const sdk = await loadAdminSdk();
    return sdk.Timestamp;
}
