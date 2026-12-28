// Phase 7: Media & Gallery Management Controller
// Spark-safe: browses existing repository images (assets/ and og cake pics/) without Blaze/Storage uploads.

import { initOwnerPage, showToast, showConfirmDialog } from './shell.js';
import { adminFetch } from './admin-api.js';
import { PERMISSIONS } from '/shared/permissions.js';
import { escapeHTML } from '/shared/utilities.js';

const CATEGORIES = ['cakes', 'pastries', 'cupcakes', 'cookies', 'bento', 'healthy', 'bakery', 'events', 'press', 'other'];
const PLACEMENTS = ['gallery', 'homepage', 'about'];

const state = {
    tab: 'managed', // managed | assets
    media: [],
    repoAssets: [],
    summary: { total: 0, published: 0, draft: 0, archived: 0, homepage: 0, gallery: 0 },
    filters: { q: '', category: '', placement: '', status: '' },
    assetSearch: '',
    assetFolder: ''
};

function toBrowserSrc(path) {
    const val = String(path || '').trim();
    if (!val) return '';
    if (/^https?:\/\//i.test(val)) return val;
    return `/${val.replace(/^\/+/, '')}`;
}

function suggestTitleFromPath(filePath) {
    const name = String(filePath || '').split('/').pop() || 'Bakery Photo';
    return name
        .replace(/\.[^.]+$/, '')
        .replace(/[_-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/\b\w/g, c => c.toUpperCase())
        .slice(0, 80);
}

function getContentHTML() {
    return `
        <div class="setup-banner" style="background:var(--accent-gold-soft); border-color:rgba(198,155,43,0.35); color:#5C4308;">
            <i class="ph ph-hard-drives"></i>
            <div>
                <strong>Firebase Spark Free Plan — No Direct Uploads:</strong> Cloud Storage uploads are disabled to stay on the free Spark plan. Browse existing bakery photos from <code>assets/</code> and <code>og cake pics/</code> (or paste an approved <code>https://</code> image URL) to curate your public gallery.
            </div>
        </div>

        <section class="kpi-grid kpi-grid-orders">
            <div class="kpi-card kpi-compact"><div class="kpi-label">Managed Items</div><div class="kpi-value" id="mdTotal">—</div></div>
            <div class="kpi-card kpi-compact"><div class="kpi-label">Published</div><div class="kpi-value" id="mdPublished">—</div></div>
            <div class="kpi-card kpi-compact"><div class="kpi-label">Draft</div><div class="kpi-value" id="mdDraft">—</div></div>
            <div class="kpi-card kpi-compact"><div class="kpi-label">Homepage Placed</div><div class="kpi-value" id="mdHomepage">—</div></div>
            <div class="kpi-card kpi-compact"><div class="kpi-label">Repo Assets</div><div class="kpi-value" id="mdAssetsCount">—</div></div>
        </section>

        <section class="panel" style="margin-top:1.25rem;">
            <div class="tab-bar">
                <button type="button" class="tab-btn active" data-tab="managed"><i class="ph ph-images"></i> Managed Gallery</button>
                <button type="button" class="tab-btn" data-tab="assets"><i class="ph ph-folder-open"></i> Browse Repository Assets</button>
                <div style="margin-left:auto;">
                    <button type="button" class="btn-primary-sm" id="mdAddBtn"><i class="ph ph-plus"></i> Add Image</button>
                </div>
            </div>

            <div id="mdManagedPane">
                <div class="toolbar">
                    <div class="toolbar-search">
                        <i class="ph ph-magnifying-glass"></i>
                        <input type="search" id="mdSearchInput" placeholder="Search title, caption, alt text, path...">
                    </div>
                    <div class="toolbar-filters">
                        <select id="mdCategoryFilter" aria-label="Filter by category">
                            <option value="">All Categories</option>
                            ${CATEGORIES.map(c => `<option value="${c}">${c.charAt(0).toUpperCase() + c.slice(1)}</option>`).join('')}
                        </select>
                        <select id="mdPlacementFilter" aria-label="Filter by placement">
                            <option value="">All Placements</option>
                            <option value="gallery">Gallery</option>
                            <option value="homepage">Homepage</option>
                            <option value="about">About Page</option>
                        </select>
                        <select id="mdStatusFilter" aria-label="Filter by status">
                            <option value="">All Statuses</option>
                            <option value="published">Published</option>
                            <option value="draft">Draft</option>
                            <option value="archived">Archived</option>
                        </select>
                        <button type="button" class="btn-outline btn-xs" id="mdClearBtn">Clear</button>
                    </div>
                </div>
                <div class="results-bar"><span id="mdResultCount">Loading media...</span></div>
                <div id="mdGridWrap" style="padding:1.15rem;"><div class="table-loading"><span class="spinner"></span><span>Loading gallery items...</span></div></div>
            </div>

            <div id="mdAssetsPane" style="display:none;">
                <div class="toolbar">
                    <div class="toolbar-search">
                        <i class="ph ph-magnifying-glass"></i>
                        <input type="search" id="assetSearchInput" placeholder="Filter filenames (e.g. mango, bento, cookies)...">
                    </div>
                    <div class="toolbar-filters">
                        <select id="assetFolderFilter" aria-label="Filter by folder">
                            <option value="">All Folders</option>
                            <option value="assets">assets/</option>
                            <option value="og cake pics">og cake pics/</option>
                        </select>
                    </div>
                </div>
                <div class="results-bar"><span id="assetResultCount">Loading repository assets...</span></div>
                <div id="assetGridWrap" style="padding:1.15rem;"></div>
            </div>
        </section>
    `;
}

function renderSummary() {
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = String(v ?? 0); };
    set('mdTotal', state.summary.total);
    set('mdPublished', state.summary.published);
    set('mdDraft', state.summary.draft);
    set('mdHomepage', state.summary.homepage);
    set('mdAssetsCount', state.repoAssets.length);
}

function renderManaged() {
    const wrap = document.getElementById('mdGridWrap');
    const countEl = document.getElementById('mdResultCount');
    if (!wrap) return;
    if (countEl) countEl.textContent = `${state.media.length} managed ${state.media.length === 1 ? 'item' : 'items'}`;

    if (state.media.length === 0) {
        wrap.innerHTML = `
            <div class="empty-state">
                <i class="ph ph-images"></i>
                <h3>No managed gallery items yet</h3>
                <p>Switch to <strong>Browse Repository Assets</strong> to curate existing bakery photos with 1 click, or click <strong>Add Image</strong>.</p>
            </div>
        `;
        return;
    }

    const cards = state.media.map(m => {
        const src = toBrowserSrc(m.imageUrl);
        const statusPill = m.archived
            ? '<span class="status-pill status-archived">Archived</span>'
            : (m.isPublished ? '<span class="status-pill status-available">Published</span>' : '<span class="status-pill status-unavailable">Draft</span>');
        const placements = (m.placements || []).map(p => `<span class="cat-pill">${escapeHTML(p)}</span>`).join(' ');

        return `
            <div class="media-card">
                <div class="media-card-img-wrap">
                    <img src="${escapeHTML(src)}" alt="${escapeHTML(m.altText || m.title)}" loading="lazy" onerror="this.src='/assets/pro cake photo.jpeg'; this.classList.add('img-fallback-used');">
                    <div class="media-card-badge">${statusPill}</div>
                </div>
                <div class="media-card-body">
                    <strong class="media-card-title">${escapeHTML(m.title)}</strong>
                    <div class="cell-sub" style="word-break:break-all;">${escapeHTML(m.imageUrl)}</div>
                    <div class="media-card-tags">
                        <span class="moq-mini-pill" style="margin:0;">${escapeHTML(m.category)}</span>
                        ${placements}
                        <span class="cell-sub">#${Number(m.sortOrder)}</span>
                    </div>
                    <div class="media-card-actions">
                        <button type="button" class="btn-icon ${m.isFeatured ? 'star-active' : ''}" data-md-action="toggle_featured" data-id="${escapeHTML(m.id)}" title="Toggle Featured">
                            <i class="ph ${m.isFeatured ? 'ph-star-fill' : 'ph-star'}"></i>
                        </button>
                        ${!m.archived ? `
                            <button type="button" class="btn-icon" data-md-action="${m.isPublished ? 'unpublish' : 'publish'}" data-id="${escapeHTML(m.id)}" title="${m.isPublished ? 'Unpublish' : 'Publish'}">
                                <i class="ph ${m.isPublished ? 'ph-eye-slash' : 'ph-globe'}"></i>
                            </button>
                        ` : ''}
                        <button type="button" class="btn-icon" data-md-edit="${escapeHTML(m.id)}" title="Edit Metadata">
                            <i class="ph ph-pencil-simple"></i>
                        </button>
                        <button type="button" class="btn-icon ${m.archived ? '' : 'danger'}" data-md-action="${m.archived ? 'restore' : 'archive'}" data-id="${escapeHTML(m.id)}" title="${m.archived ? 'Restore as Draft' : 'Archive'}">
                            <i class="ph ${m.archived ? 'ph-arrow-counter-clockwise' : 'ph-archive'}"></i>
                        </button>
                    </div>
                </div>
            </div>
        `;
    }).join('');

    wrap.innerHTML = `<div class="media-grid">${cards}</div>`;

    wrap.querySelectorAll('[data-md-edit]').forEach(btn => {
        btn.addEventListener('click', () => {
            const item = state.media.find(x => x.id === btn.dataset.mdEdit);
            if (item) openMediaModal(item);
        });
    });
    wrap.querySelectorAll('[data-md-action]').forEach(btn => {
        btn.addEventListener('click', () => handleAction(btn.dataset.id, btn.dataset.mdAction));
    });
}

function renderRepoAssets() {
    const wrap = document.getElementById('assetGridWrap');
    const countEl = document.getElementById('assetResultCount');
    if (!wrap) return;

    const q = state.assetSearch.toLowerCase();
    const filtered = state.repoAssets.filter(a => {
        if (state.assetFolder && a.folder !== state.assetFolder) return false;
        if (q && !a.path.toLowerCase().includes(q)) return false;
        return true;
    });

    if (countEl) countEl.textContent = `Showing ${filtered.length} of ${state.repoAssets.length} repository images`;

    if (filtered.length === 0) {
        wrap.innerHTML = `<div class="empty-state"><i class="ph ph-folder-open"></i><h3>No matching assets</h3><p>Try a different filename filter.</p></div>`;
        return;
    }

    const existingSet = new Set(state.media.map(m => m.imageUrl));
    const cards = filtered.map(a => {
        const added = existingSet.has(a.path);
        return `
            <div class="media-card media-card-asset">
                <div class="media-card-img-wrap">
                    <img src="${escapeHTML(toBrowserSrc(a.path))}" alt="${escapeHTML(a.filename)}" loading="lazy" onerror="this.style.opacity='0.35';">
                </div>
                <div class="media-card-body">
                    <strong class="media-card-title" title="${escapeHTML(a.filename)}">${escapeHTML(a.filename)}</strong>
                    <div class="cell-sub">${escapeHTML(a.folder)}/</div>
                    <button type="button" class="btn-outline btn-xs" style="margin-top:0.5rem; width:100%; justify-content:center;" data-add-asset="${escapeHTML(a.path)}">
                        <i class="ph ${added ? 'ph-plus-circle' : 'ph-plus'}"></i> ${added ? 'Add Again' : 'Add to Gallery'}
                    </button>
                </div>
            </div>
        `;
    }).join('');

    wrap.innerHTML = `<div class="media-grid">${cards}</div>`;

    wrap.querySelectorAll('[data-add-asset]').forEach(btn => {
        btn.addEventListener('click', () => {
            const p = btn.dataset.addAsset;
            openMediaModal({
                title: suggestTitleFromPath(p),
                caption: '',
                imageUrl: p,
                altText: suggestTitleFromPath(p),
                category: /bento/i.test(p) ? 'bento' : /cookie/i.test(p) ? 'cookies' : /cupcake/i.test(p) ? 'cupcakes' : /pastr/i.test(p) ? 'pastries' : 'cakes',
                placements: ['gallery'],
                isPublished: false,
                isFeatured: false,
                sortOrder: 100
            }, false);
        });
    });
}

async function loadMedia() {
    const params = new URLSearchParams();
    if (state.filters.q) params.set('q', state.filters.q);
    if (state.filters.category) params.set('category', state.filters.category);
    if (state.filters.placement) params.set('placement', state.filters.placement);
    if (state.filters.status) params.set('status', state.filters.status);

    try {
        const res = await adminFetch(`/api/admin/list-media?${params.toString()}`);
        state.media = res.media || [];
        state.summary = res.summary || state.summary;
        state.repoAssets = res.repoAssets || [];
        renderSummary();
        renderManaged();
        renderRepoAssets();
    } catch (err) {
        const wrap = document.getElementById('mdGridWrap');
        if (wrap) {
            wrap.innerHTML = `<div class="empty-state"><i class="ph ph-warning-circle"></i><h3>Unable to load media</h3><p>${escapeHTML(err.message)}</p></div>`;
        }
    }
}

async function handleAction(id, action) {
    const item = state.media.find(m => m.id === id);
    if (!item) return;

    if (action === 'archive') {
        const ok = await showConfirmDialog({
            title: 'Archive Media Item',
            message: `Archive "${item.title}"? It will be removed from the public gallery immediately (the repository image file is never deleted).`,
            confirmLabel: 'Archive',
            danger: true
        });
        if (!ok) return;
    }

    try {
        await adminFetch('/api/admin/media-action', { method: 'POST', body: { id, action } });
        showToast('Media item updated.');
        await loadMedia();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function openMediaModal(item = null, isEditOverride = null) {
    const isEdit = isEditOverride !== null ? isEditOverride : Boolean(item && item.id);
    const m = item || {
        title: '',
        caption: '',
        imageUrl: '',
        altText: '',
        category: 'cakes',
        placements: ['gallery'],
        isPublished: false,
        isFeatured: false,
        sortOrder: 100
    };

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.innerHTML = `
        <div class="modal-dialog">
            <form id="mdModalForm">
                <div class="modal-header">
                    <h2>${isEdit ? 'Edit Media Item' : 'Add Gallery Image'}</h2>
                    <button type="button" class="btn-icon" data-close aria-label="Close"><i class="ph ph-x"></i></button>
                </div>
                <div class="modal-body">
                    <div class="form-field-plain">
                        <label for="mdPath">Image Path or Approved HTTPS URL *</label>
                        <div class="image-input-row">
                            <div class="image-preview-box" id="mdPreviewBox">
                                ${m.imageUrl ? `<img src="${escapeHTML(toBrowserSrc(m.imageUrl))}" alt="Preview" onerror="this.remove();">` : '<i class="ph ph-image"></i>'}
                            </div>
                            <input type="text" id="mdPath" required value="${escapeHTML(m.imageUrl || '')}" placeholder="assets/... or og cake pics/... or https://...">
                        </div>
                        <span class="field-hint">Only existing <code>assets/</code>, <code>og cake pics/</code>, or <code>https://</code> references are allowed.</span>
                    </div>

                    <div class="form-grid-2">
                        <div class="form-field-plain">
                            <label for="mdTitle">Title *</label>
                            <input type="text" id="mdTitle" required maxlength="140" value="${escapeHTML(m.title || '')}" placeholder="e.g. Signature Mango Cake">
                        </div>
                        <div class="form-field-plain">
                            <label for="mdCategory">Category *</label>
                            <select id="mdCategory">
                                ${CATEGORIES.map(c => `<option value="${c}" ${m.category === c ? 'selected' : ''}>${c.charAt(0).toUpperCase() + c.slice(1)}</option>`).join('')}
                            </select>
                        </div>
                    </div>

                    <div class="form-grid-2">
                        <div class="form-field-plain">
                            <label for="mdAlt">Alt Text (Accessibility)</label>
                            <input type="text" id="mdAlt" maxlength="220" value="${escapeHTML(m.altText || '')}" placeholder="Descriptive alt text">
                        </div>
                        <div class="form-field-plain">
                            <label for="mdSortOrder">Display Order</label>
                            <input type="number" id="mdSortOrder" min="0" max="9999" value="${Number.isFinite(Number(m.sortOrder)) ? Number(m.sortOrder) : 100}">
                        </div>
                    </div>

                    <div class="form-field-plain">
                        <label for="mdCaption">Caption / Description</label>
                        <textarea id="mdCaption" maxlength="600" placeholder="Optional caption shown on the gallery...">${escapeHTML(m.caption || '')}</textarea>
                    </div>

                    <div class="form-field-plain">
                        <label>Placements *</label>
                        <div class="display-checks-row">
                            ${PLACEMENTS.map(p => `
                                <label class="check-inline">
                                    <input type="checkbox" name="mdPlacement" value="${p}" ${(m.placements || ['gallery']).includes(p) ? 'checked' : ''}>
                                    ${p.charAt(0).toUpperCase() + p.slice(1)}
                                </label>
                            `).join('')}
                        </div>
                    </div>

                    <div class="toggles-row">
                        <label class="toggle-label"><input type="checkbox" id="mdPublished" ${m.isPublished ? 'checked' : ''}> Publish on public website</label>
                        <label class="toggle-label"><input type="checkbox" id="mdFeatured" ${m.isFeatured ? 'checked' : ''}> Mark as Featured</label>
                    </div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn-outline" data-close>Cancel</button>
                    <button type="submit" class="btn-primary-sm" id="mdSaveBtn"><i class="ph ph-floppy-disk"></i> ${isEdit ? 'Save Changes' : 'Save to Gallery'}</button>
                </div>
            </form>
        </div>
    `;
    document.body.appendChild(backdrop);

    const close = () => {
        backdrop.classList.remove('open');
        setTimeout(() => backdrop.remove(), 200);
    };
    backdrop.querySelectorAll('[data-close]').forEach(el => el.addEventListener('click', close));
    backdrop.addEventListener('click', e => { if (e.target === backdrop) close(); });

    const pathInput = backdrop.querySelector('#mdPath');
    const previewBox = backdrop.querySelector('#mdPreviewBox');
    pathInput.addEventListener('input', () => {
        const val = pathInput.value.trim();
        previewBox.innerHTML = val ? `<img src="${escapeHTML(toBrowserSrc(val))}" alt="Preview" onerror="this.remove();">` : '<i class="ph ph-image"></i>';
    });

    backdrop.querySelector('#mdModalForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const placements = [...backdrop.querySelectorAll('input[name="mdPlacement"]:checked')].map(el => el.value);
        if (placements.length === 0) {
            showToast('Select at least one placement.', 'error');
            return;
        }
        const saveBtn = backdrop.querySelector('#mdSaveBtn');
        saveBtn.disabled = true;
        try {
            await adminFetch('/api/admin/save-media', {
                method: 'POST',
                body: {
                    id: isEdit ? m.id : undefined,
                    title: backdrop.querySelector('#mdTitle').value.trim(),
                    caption: backdrop.querySelector('#mdCaption').value.trim(),
                    imageUrl: pathInput.value.trim(),
                    altText: backdrop.querySelector('#mdAlt').value.trim(),
                    category: backdrop.querySelector('#mdCategory').value,
                    placements,
                    sortOrder: Number(backdrop.querySelector('#mdSortOrder').value || 100),
                    isPublished: backdrop.querySelector('#mdPublished').checked,
                    isFeatured: backdrop.querySelector('#mdFeatured').checked
                }
            });
            showToast(isEdit ? 'Media updated.' : 'Added to gallery.');
            close();
            await loadMedia();
        } catch (err) {
            showToast(err.message, 'error');
            saveBtn.disabled = false;
        }
    });

    requestAnimationFrame(() => backdrop.classList.add('open'));
}

function bindEvents() {
    document.querySelectorAll('[data-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.tab = btn.dataset.tab;
            document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('active', b === btn));
            document.getElementById('mdManagedPane').style.display = state.tab === 'managed' ? '' : 'none';
            document.getElementById('mdAssetsPane').style.display = state.tab === 'assets' ? '' : 'none';
        });
    });

    let timer = null;
    document.getElementById('mdSearchInput')?.addEventListener('input', (e) => {
        clearTimeout(timer);
        timer = setTimeout(() => { state.filters.q = e.target.value.trim(); loadMedia(); }, 250);
    });
    document.getElementById('mdCategoryFilter')?.addEventListener('change', (e) => { state.filters.category = e.target.value; loadMedia(); });
    document.getElementById('mdPlacementFilter')?.addEventListener('change', (e) => { state.filters.placement = e.target.value; loadMedia(); });
    document.getElementById('mdStatusFilter')?.addEventListener('change', (e) => { state.filters.status = e.target.value; loadMedia(); });
    document.getElementById('mdClearBtn')?.addEventListener('click', () => {
        state.filters = { q: '', category: '', placement: '', status: '' };
        document.getElementById('mdSearchInput').value = '';
        document.getElementById('mdCategoryFilter').value = '';
        document.getElementById('mdPlacementFilter').value = '';
        document.getElementById('mdStatusFilter').value = '';
        loadMedia();
    });

    document.getElementById('assetSearchInput')?.addEventListener('input', (e) => { state.assetSearch = e.target.value.trim(); renderRepoAssets(); });
    document.getElementById('assetFolderFilter')?.addEventListener('change', (e) => { state.assetFolder = e.target.value; renderRepoAssets(); });
    document.getElementById('mdAddBtn')?.addEventListener('click', () => openMediaModal(null, false));
}

initOwnerPage({
    activePageId: 'media',
    pageTitle: 'Media & Gallery',
    pageSubtitle: 'Curate existing bakery photos for your public homepage & gallery (Spark Free plan)',
    requiredPermission: PERMISSIONS.MANAGE_REVIEWS_GALLERY,
    getContentHTML,
    onReady: () => {
        bindEvents();
        loadMedia();
    }
});
