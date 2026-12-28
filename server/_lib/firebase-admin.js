// Server-side Firebase Admin SDK initialization (Vercel Serverless Functions & CLI scripts ONLY).
// Uses lazy dynamic imports so malformed requests fail fast and local offline tests run cleanly.
// NEVER import this file from browser/frontend JavaScript.

let adminApp = null;
let sdkCache = null;

function stripQuotes(val) {
    let s = String(val || '').trim();
    while ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
        s = s.slice(1, -1).trim();
    }
    return s;
}

function readServerEnvConfig() {
    const projectId = stripQuotes(process.env.FIREBASE_PROJECT_ID);
    const clientEmail = stripQuotes(process.env.FIREBASE_CLIENT_EMAIL);
    const privateKeyRaw = stripQuotes(process.env.FIREBASE_PRIVATE_KEY);
    // Support single-escaped (\n), double-escaped (\\n), Windows CRLF, and trailing comma from JSON paste
    const privateKey = privateKeyRaw
        .replace(/,$/, '')
        .replace(/^"|"$/g, '')
        .replace(/\\\\n/g, '\n')
        .replace(/\\n/g, '\n')
        .replace(/\r\n/g, '\n')
        .trim();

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
    try {
        adminApp = sdk.initializeApp({
            credential: sdk.cert({
                projectId,
                clientEmail,
                privateKey
            }),
            projectId
        });
    } catch (err) {
        console.error('[firebase-admin] cert init failed (safe format check):', JSON.stringify({
            code: err?.code || 'unknown',
            hasProjectId: Boolean(projectId),
            hasClientEmail: clientEmail.includes('@'),
            hasBeginHeader: privateKey.includes('-----BEGIN PRIVATE KEY-----'),
            hasEndHeader: privateKey.includes('-----END PRIVATE KEY-----'),
            keyLength: privateKey.length,
            lineCount: privateKey.split('\n').length
        }));
        throw err;
    }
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
