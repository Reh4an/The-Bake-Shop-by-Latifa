// Public Firestore Catalog Loader — The Bake Shop by Latifa (Phase 4)
// Spark-plan compatible, public read-only (uses ONLY published products & active categories).
// Zero Firebase Admin credentials. Exposes `window.BakeShopCatalog` for classic script.js.

import {
    collection,
    query,
    where,
    getDocs
} from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js';
import { ensureFirebase, isFirebaseConfigured } from '/shared/firebase-client.js';

const CACHE_KEY = 'bakeShopPublicCatalogCache_v1';
const CACHE_MAX_AGE_MS = 60 * 1000; // 1 minute lightweight cache for instant back/forward nav

function normalizeCategory(docSnap) {
    const d = docSnap.data() || {};
    return {
        id: docSnap.id,
        name: String(d.name || '').trim(),
        slug: String(d.slug || '').trim(),
        description: String(d.description || ''),
        image: String(d.image || d.imageUrl || ''),
        sortOrder: Number.isFinite(Number(d.sortOrder)) ? Number(d.sortOrder) : 9999,
        isActive: d.isActive === true,
        isFeatured: d.isFeatured === true,
        defaultMoq: Number.isInteger(d.defaultMoq) ? d.defaultMoq : null
    };
}

function normalizeProduct(docSnap, activeCategoryMap) {
    const d = docSnap.data() || {};
    const categoryObj = activeCategoryMap.get(d.categoryId) || null;
    if (!categoryObj) {
        // Skip products belonging to hidden/inactive/deleted categories
        return null;
    }

    const legacyNum = Number(d.legacyId);
    const hasLegacyId = Number.isInteger(legacyNum) && legacyNum > 0;
    const rawOptions = Array.isArray(d.options) ? d.options : [];
    const options = rawOptions
        .map((opt, idx) => {
            if (!opt || typeof opt !== 'object') return null;
            const optPrice = Number(opt.price);
            if (!Number.isFinite(optPrice) || optPrice < 0) return null;
            return {
                name: String(opt.name || '').trim(),
                price: optPrice,
                optionIndex: Number.isInteger(opt.optionIndex) ? opt.optionIndex : idx,
                sortOrder: Number.isFinite(Number(opt.sortOrder)) ? Number(opt.sortOrder) : idx
            };
        })
        .filter(Boolean)
        .sort((a, b) => a.sortOrder - b.sortOrder);

    const hasOptions = d.hasOptions === true && options.length > 0;
    const rawPrice = Number(d.price ?? d.basePrice ?? 0);
    const safePrice = Number.isFinite(rawPrice) && rawPrice >= 0
        ? rawPrice
        : (hasOptions ? options[0].price : 0);

    return {
        id: hasLegacyId ? legacyNum : docSnap.id,
        firestoreId: docSnap.id,
        legacyId: hasLegacyId ? legacyNum : null,
        slug: String(d.slug || ''),
        name: String(d.name || 'Unnamed Item').trim(),
        categoryId: String(d.categoryId || ''),
        category: categoryObj.name,
        desc: String(d.description || d.shortDescription || ''),
        weight: String(d.weight || (hasOptions ? 'Options Available' : '')),
        price: safePrice,
        image: String(d.image || d.imageUrl || ''),
        tags: Array.isArray(d.tags) ? d.tags.map(t => String(t).trim()).filter(Boolean) : [],
        hasOptions,
        options,
        customDecorNote: d.customDecorNote === true,
        isPublished: d.isPublished === true,
        isAvailable: d.isAvailable === true,
        isFeatured: d.isFeatured === true,
        minOrderQty: Number.isInteger(d.minOrderQty) ? d.minOrderQty : null,
        moqGroup: d.moqGroup ? String(d.moqGroup) : null,
        sortOrder: Number.isFinite(Number(d.sortOrder)) ? Number(d.sortOrder) : 9999
    };
}

function readCache() {
    try {
        const raw = sessionStorage.getItem(CACHE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || !Array.isArray(parsed.categories) || !Array.isArray(parsed.products)) return null;
        return parsed;
    } catch {
        return null;
    }
}

function writeCache(payload) {
    try {
        sessionStorage.setItem(CACHE_KEY, JSON.stringify({
            ...payload,
            cachedAt: Date.now()
        }));
    } catch {
        // Ignore storage quota errors
    }
}

let inFlightPromise = null;
let lastLoadedCatalog = null;

async function fetchFreshFromFirestore() {
    if (!isFirebaseConfigured()) {
        throw new Error('Firebase is not configured for the public catalog.');
    }
    const { db, error } = ensureFirebase();
    if (error || !db) {
        throw error || new Error('Could not connect to Firestore.');
    }

    // Strict public-rules-compatible queries: only active categories & published products
    const [categoriesSnap, productsSnap] = await Promise.all([
        getDocs(query(collection(db, 'categories'), where('isActive', '==', true))),
        getDocs(query(collection(db, 'products'), where('isPublished', '==', true)))
    ]);

    const categories = categoriesSnap.docs
        .map(normalizeCategory)
        .filter(c => c.name.length > 0)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

    const activeCategoryMap = new Map(categories.map(c => [c.id, c]));

    const products = productsSnap.docs
        .map(docSnap => normalizeProduct(docSnap, activeCategoryMap))
        .filter(Boolean)
        .sort((a, b) => {
            if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
            const catA = activeCategoryMap.get(a.categoryId)?.sortOrder ?? 9999;
            const catB = activeCategoryMap.get(b.categoryId)?.sortOrder ?? 9999;
            if (catA !== catB) return catA - catB;
            return a.name.localeCompare(b.name);
        });

    const result = {
        categories,
        products,
        fetchedAt: Date.now(),
        source: 'firestore'
    };
    lastLoadedCatalog = result;
    writeCache(result);
    return result;
}

export async function loadCatalog({ forceRefresh = false } = {}) {
    if (!forceRefresh && lastLoadedCatalog && (Date.now() - lastLoadedCatalog.fetchedAt) < 15000) {
        return lastLoadedCatalog;
    }

    if (!inFlightPromise) {
        inFlightPromise = fetchFreshFromFirestore().finally(() => {
            inFlightPromise = null;
        });
    }
    return inFlightPromise;
}

export function getCachedCatalog() {
    const cached = readCache();
    if (!cached) return null;
    if ((Date.now() - Number(cached.cachedAt || 0)) > CACHE_MAX_AGE_MS) {
        return null;
    }
    return cached;
}

export function clearCatalogCache() {
    lastLoadedCatalog = null;
    try {
        sessionStorage.removeItem(CACHE_KEY);
    } catch {
        // Ignore
    }
}

window.BakeShopCatalog = {
    loadCatalog,
    getCachedCatalog,
    clearCatalogCache,
    getLastCatalog: () => lastLoadedCatalog
};

window.dispatchEvent(new CustomEvent('bakeshop:catalog-module-ready'));
