// Protected Admin API: GET /api/admin/list-media
// Lists managed Firestore gallery records plus the browsable repository asset manifest (Spark-safe, no uploads).

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { getAdminDb } from '../_lib/firebase-admin.js';
import { applyCors, handlePreflight, enforceMethod, cleanString, sendSuccess, sendError } from '../_lib/validation.js';
import { requireAdminApiAuth } from '../_lib/auth-middleware.js';
import { serializeMediaAdmin, ALLOWED_MEDIA_CATEGORIES, ALLOWED_MEDIA_PLACEMENTS } from '../_lib/phase7-utils.js';

const IMG_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);

function loadRepoAssets() {
    try {
        const manifestUrl = new URL('../../shared/repo-assets-manifest.json', import.meta.url);
        const parsed = JSON.parse(readFileSync(manifestUrl, 'utf8'));
        if (Array.isArray(parsed)) return parsed;
        if (Array.isArray(parsed.assets)) return parsed.assets;
    } catch {
        // Fallback to scanning repo folders directly in local/serverless runtime if present
    }

    const found = [];
    const root = process.cwd();
    for (const folder of ['assets', 'og cake pics']) {
        const dir = join(root, folder);
        if (!existsSync(dir)) continue;
        try {
            for (const name of readdirSync(dir)) {
                const ext = extname(name).toLowerCase();
                if (!IMG_EXTS.has(ext)) continue;
                found.push({
                    path: `${folder}/${name}`,
                    folder,
                    filename: name
                });
            }
        } catch {
            // Skip unreadable directory
        }
    }
    return found.sort((a, b) => a.path.localeCompare(b.path));
}

export default async function handler(req, res) {
    applyCors(req, res);
    if (handlePreflight(req, res)) return;
    if (!enforceMethod(req, res, ['GET'])) return;

    const actor = await requireAdminApiAuth(req, res);
    if (!actor) return;

    try {
        const url = new URL(req.url || '/', 'http://localhost');
        const q = cleanString(url.searchParams.get('q') || '', 120).toLowerCase();
        const category = cleanString(url.searchParams.get('category') || '', 40);
        const placement = cleanString(url.searchParams.get('placement') || '', 40);
        const status = cleanString(url.searchParams.get('status') || '', 40); // all | published | draft | archived
        const includeAssets = url.searchParams.get('includeAssets') !== 'false';

        const db = await getAdminDb();
        const snap = await db.collection('gallery').get();
        const all = snap.docs
            .map(serializeMediaAdmin)
            .sort((a, b) => a.sortOrder - b.sortOrder || new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));

        const summary = {
            total: all.length,
            published: all.filter(m => m.isPublished && !m.archived).length,
            draft: all.filter(m => !m.isPublished && !m.archived).length,
            archived: all.filter(m => m.archived).length,
            homepage: all.filter(m => m.placements.includes('homepage') && !m.archived).length,
            gallery: all.filter(m => m.placements.includes('gallery') && !m.archived).length
        };

        const filtered = all.filter(m => {
            if (category && ALLOWED_MEDIA_CATEGORIES.includes(category) && m.category !== category) return false;
            if (placement && ALLOWED_MEDIA_PLACEMENTS.includes(placement) && !m.placements.includes(placement)) return false;
            if (status === 'published' && (!m.isPublished || m.archived)) return false;
            if (status === 'draft' && (m.isPublished || m.archived)) return false;
            if (status === 'archived' && !m.archived) return false;
            if (q) {
                const hay = `${m.title} ${m.caption} ${m.altText} ${m.imageUrl} ${m.category}`.toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });

        const repoAssets = includeAssets ? loadRepoAssets() : [];

        return sendSuccess(res, 200, {
            media: filtered,
            summary,
            repoAssets,
            repoAssetCount: repoAssets.length,
            storageNotice: 'Firebase Spark Free plan: direct file uploads are disabled. Manage existing repository images (assets/ and og cake pics/) or approved https:// URLs.'
        });
    } catch (err) {
        console.error('[admin/list-media] Error:', err?.code || err?.message);
        return sendError(res, 500, 'MEDIA_LOAD_FAILED', 'Unable to load media library right now.');
    }
}
