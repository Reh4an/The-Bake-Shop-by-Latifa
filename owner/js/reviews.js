// Phase 7: Reviews & Testimonials Management Controller
// Supports manual customer testimonials, external reviews, and press mentions.
// Honest source labeling: manual entries are NEVER presented as verified Google reviews.

import { initOwnerPage, showToast, showConfirmDialog } from './shell.js';
import { adminFetch } from './admin-api.js';
import { PERMISSIONS } from '/shared/permissions.js';
import { escapeHTML } from '/shared/utilities.js';

const state = {
    reviews: [],
    summary: { total: 0, published: 0, draft: 0, archived: 0, featured: 0, testimonials: 0, external: 0 },
    sources: [],
    filters: { q: '', entryType: '', status: '', source: '' }
};

const ENTRY_TYPE_LABELS = {
    testimonial: 'Manual Testimonial',
    external_review: 'External Review',
    press: 'Press Mention'
};

function renderStars(rating) {
    if (!rating) return '<span class="cell-sub">No rating</span>';
    const n = Math.max(1, Math.min(5, Number(rating)));
    return `<span class="star-rating" aria-label="${n} out of 5 stars">${'★'.repeat(n)}${'☆'.repeat(5 - n)}</span>`;
}

function getStatusBadge(r) {
    if (r.archived) return '<span class="status-pill status-archived">Archived</span>';
    if (r.isPublished) return '<span class="status-pill status-available">Published</span>';
    return '<span class="status-pill status-unavailable">Draft</span>';
}

function getTypeBadge(r) {
    const label = ENTRY_TYPE_LABELS[r.entryType] || r.entryType;
    const cls = r.entryType === 'press' ? 'badge-confirmed' : (r.entryType === 'external_review' ? 'badge-preparing' : 'cat-pill');
    return `<span class="status-pill ${cls}">${escapeHTML(label)}</span>`;
}

function getContentHTML() {
    return `
        <div class="info-note">
            <i class="ph ph-info"></i>
            <div>
                <strong>Authenticity notice:</strong> Manually added testimonials are flagged as <em>Manual Entry</em> and are never represented as verified Google reviews. Add genuine external review or press links only when their source is authentic.
            </div>
        </div>

        <section class="kpi-grid kpi-grid-orders" id="reviewsKpiGrid">
            <div class="kpi-card kpi-compact"><div class="kpi-label">Total Entries</div><div class="kpi-value" id="rvTotal">—</div></div>
            <div class="kpi-card kpi-compact"><div class="kpi-label">Published</div><div class="kpi-value" id="rvPublished">—</div></div>
            <div class="kpi-card kpi-compact"><div class="kpi-label">Draft</div><div class="kpi-value" id="rvDraft">—</div></div>
            <div class="kpi-card kpi-compact"><div class="kpi-label">Featured</div><div class="kpi-value" id="rvFeatured">—</div></div>
            <div class="kpi-card kpi-compact"><div class="kpi-label">Testimonials</div><div class="kpi-value" id="rvTestimonials">—</div></div>
            <div class="kpi-card kpi-compact"><div class="kpi-label">External &amp; Press</div><div class="kpi-value" id="rvExternal">—</div></div>
        </section>

        <section class="panel" style="margin-top:1.25rem;">
            <div class="toolbar">
                <div class="toolbar-search">
                    <i class="ph ph-magnifying-glass"></i>
                    <input type="search" id="rvSearchInput" placeholder="Search name, title, text, or source...">
                </div>
                <div class="toolbar-filters">
                    <select id="rvTypeFilter" aria-label="Filter by entry type">
                        <option value="">All Types</option>
                        <option value="testimonial">Manual Testimonial</option>
                        <option value="external_review">External Review</option>
                        <option value="press">Press Mention</option>
                    </select>
                    <select id="rvStatusFilter" aria-label="Filter by status">
                        <option value="">All Statuses</option>
                        <option value="published">Published</option>
                        <option value="draft">Draft</option>
                        <option value="featured">Featured</option>
                        <option value="archived">Archived</option>
                    </select>
                    <select id="rvSourceFilter" aria-label="Filter by source">
                        <option value="">All Sources</option>
                    </select>
                    <button type="button" class="btn-outline btn-xs" id="rvClearBtn">Clear</button>
                    <button type="button" class="btn-primary-sm" id="rvAddBtn"><i class="ph ph-plus"></i> Add Review / Mention</button>
                </div>
            </div>

            <div class="results-bar">
                <span id="rvResultCount">Loading reviews...</span>
            </div>

            <div class="table-scroll" id="rvTableWrap">
                <div class="table-loading"><span class="spinner"></span><span>Loading reviews...</span></div>
            </div>
        </section>
    `;
}

function renderSummary() {
    const s = state.summary;
    const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = String(val ?? 0); };
    set('rvTotal', s.total);
    set('rvPublished', s.published);
    set('rvDraft', s.draft);
    set('rvFeatured', s.featured);
    set('rvTestimonials', s.testimonials);
    set('rvExternal', s.external);

    const srcSel = document.getElementById('rvSourceFilter');
    if (srcSel) {
        const current = state.filters.source;
        srcSel.innerHTML = `<option value="">All Sources</option>` +
            state.sources.map(src => `<option value="${escapeHTML(src.toLowerCase())}" ${src.toLowerCase() === current ? 'selected' : ''}>${escapeHTML(src)}</option>`).join('');
    }
}

function renderTable() {
    const wrap = document.getElementById('rvTableWrap');
    const countEl = document.getElementById('rvResultCount');
    if (!wrap) return;

    if (countEl) {
        countEl.textContent = `${state.reviews.length} ${state.reviews.length === 1 ? 'record' : 'records'} shown`;
    }

    if (state.reviews.length === 0) {
        wrap.innerHTML = `
            <div class="empty-state">
                <i class="ph ph-star"></i>
                <h3>No reviews or press mentions yet</h3>
                <p>Add genuine customer testimonials or authentic external press features here. Nothing is displayed publicly until you publish it.</p>
            </div>
        `;
        return;
    }

    const rows = state.reviews.map(r => {
        const heading = r.title || r.customerName || r.source;
        const sub = r.entryType === 'press'
            ? (r.source || '')
            : (r.isManuallyEntered ? `Manual Entry · ${r.source}` : r.source);
        const excerpt = r.reviewText ? (r.reviewText.length > 100 ? r.reviewText.slice(0, 100) + '…' : r.reviewText) : '—';
        const urlChip = r.externalUrl
            ? `<a href="${escapeHTML(r.externalUrl)}" target="_blank" rel="noopener noreferrer" class="inline-link"><i class="ph ph-arrow-square-out"></i> View Source</a>`
            : '';

        return `
            <tr>
                <td>
                    <div class="product-cell-meta">
                        <strong>${escapeHTML(heading)}</strong>
                        <span>${escapeHTML(sub)}</span>
                        ${urlChip}
                    </div>
                </td>
                <td>${getTypeBadge(r)}</td>
                <td><span class="cell-truncate" title="${escapeHTML(r.reviewText)}">${escapeHTML(excerpt)}</span></td>
                <td>${renderStars(r.rating)}</td>
                <td>
                    <div>${escapeHTML(r.reviewDate || '—')}</div>
                    <div class="cell-sub">Order: ${Number(r.sortOrder)}</div>
                </td>
                <td>
                    ${getStatusBadge(r)}
                    ${r.isFeatured ? '<div class="moq-mini-pill"><i class="ph ph-sparkle"></i> Featured</div>' : ''}
                </td>
                <td>
                    <div class="actions-cell">
                        <button type="button" class="btn-icon ${r.isFeatured ? 'star-active' : ''}" data-rv-action="toggle_featured" data-id="${escapeHTML(r.id)}" title="${r.isFeatured ? 'Remove Featured' : 'Mark Featured'}">
                            <i class="ph ${r.isFeatured ? 'ph-star-fill' : 'ph-star'}"></i>
                        </button>
                        ${!r.archived ? `
                            <button type="button" class="btn-icon" data-rv-action="${r.isPublished ? 'unpublish' : 'publish'}" data-id="${escapeHTML(r.id)}" title="${r.isPublished ? 'Unpublish' : 'Publish'}">
                                <i class="ph ${r.isPublished ? 'ph-eye-slash' : 'ph-globe'}"></i>
                            </button>
                        ` : ''}
                        <button type="button" class="btn-icon" data-rv-edit="${escapeHTML(r.id)}" title="Edit">
                            <i class="ph ph-pencil-simple"></i>
                        </button>
                        <button type="button" class="btn-icon ${r.archived ? '' : 'danger'}" data-rv-action="${r.archived ? 'restore' : 'archive'}" data-id="${escapeHTML(r.id)}" title="${r.archived ? 'Restore as Draft' : 'Archive'}">
                            <i class="ph ${r.archived ? 'ph-arrow-counter-clockwise' : 'ph-archive'}"></i>
                        </button>
                    </div>
                </td>
            </tr>
        `;
    }).join('');

    wrap.innerHTML = `
        <table class="data-table">
            <thead>
                <tr>
                    <th>Name / Headline</th>
                    <th>Type</th>
                    <th>Excerpt</th>
                    <th>Rating</th>
                    <th>Date / Sort</th>
                    <th>Status</th>
                    <th style="text-align:right;">Actions</th>
                </tr>
            </thead>
            <tbody>${rows}</tbody>
        </table>
    `;

    wrap.querySelectorAll('[data-rv-edit]').forEach(btn => {
        btn.addEventListener('click', () => {
            const item = state.reviews.find(x => x.id === btn.dataset.rvEdit);
            if (item) openReviewModal(item);
        });
    });
    wrap.querySelectorAll('[data-rv-action]').forEach(btn => {
        btn.addEventListener('click', () => handleAction(btn.dataset.id, btn.dataset.rvAction));
    });
}

async function loadReviews() {
    const wrap = document.getElementById('rvTableWrap');
    if (wrap) wrap.innerHTML = '<div class="table-loading"><span class="spinner"></span><span>Loading reviews...</span></div>';

    const params = new URLSearchParams();
    if (state.filters.q) params.set('q', state.filters.q);
    if (state.filters.entryType) params.set('entryType', state.filters.entryType);
    if (state.filters.status) params.set('status', state.filters.status);
    if (state.filters.source) params.set('source', state.filters.source);

    try {
        const res = await adminFetch(`/api/admin/list-reviews?${params.toString()}`);
        state.reviews = res.reviews || [];
        state.summary = res.summary || state.summary;
        state.sources = res.sources || [];
        renderSummary();
        renderTable();
    } catch (err) {
        if (wrap) {
            wrap.innerHTML = `
                <div class="empty-state">
                    <i class="ph ph-warning-circle"></i>
                    <h3>Unable to load reviews</h3>
                    <p>${escapeHTML(err.message)}</p>
                    <button type="button" class="btn-outline btn-xs" id="rvRetryBtn" style="margin-top:0.85rem;">Retry</button>
                </div>
            `;
            document.getElementById('rvRetryBtn')?.addEventListener('click', loadReviews);
        }
    }
}

async function handleAction(id, action) {
    const item = state.reviews.find(r => r.id === id);
    if (!item) return;

    if (action === 'archive') {
        const ok = await showConfirmDialog({
            title: 'Archive Review',
            message: `Archive "${item.title || item.customerName || item.source}"? It will be unpublished immediately and kept in history.`,
            confirmLabel: 'Archive',
            danger: true
        });
        if (!ok) return;
    }

    try {
        await adminFetch('/api/admin/review-action', { method: 'POST', body: { id, action } });
        const msgMap = {
            publish: 'Review published to public site.',
            unpublish: 'Review unpublished (saved as draft).',
            archive: 'Review archived.',
            restore: 'Review restored as draft.',
            toggle_featured: 'Featured status updated.'
        };
        showToast(msgMap[action] || 'Review updated.');
        await loadReviews();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function openReviewModal(existing = null) {
    const isEdit = Boolean(existing);
    const r = existing || {
        entryType: 'testimonial',
        customerName: '',
        title: '',
        reviewText: '',
        rating: '',
        source: 'Manual Entry',
        isManuallyEntered: true,
        externalUrl: '',
        reviewDate: '',
        sortOrder: 100,
        isPublished: false,
        isFeatured: false
    };

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.innerHTML = `
        <div class="modal-dialog">
            <form id="rvModalForm">
                <div class="modal-header">
                    <h2>${isEdit ? 'Edit Review / Mention' : 'Add Review / Press Mention'}</h2>
                    <button type="button" class="btn-icon" data-close aria-label="Close"><i class="ph ph-x"></i></button>
                </div>
                <div class="modal-body">
                    <div class="form-grid-2">
                        <div class="form-field-plain">
                            <label for="rvEntryType">Entry Type *</label>
                            <select id="rvEntryType" required>
                                <option value="testimonial" ${r.entryType === 'testimonial' ? 'selected' : ''}>Manual Customer Testimonial</option>
                                <option value="external_review" ${r.entryType === 'external_review' ? 'selected' : ''}>External Review Link</option>
                                <option value="press" ${r.entryType === 'press' ? 'selected' : ''}>Press / Media Mention</option>
                            </select>
                        </div>
                        <div class="form-field-plain">
                            <label for="rvSource">Source *</label>
                            <input type="text" id="rvSource" value="${escapeHTML(r.source || '')}" maxlength="100" placeholder="e.g. Manual Entry, ItsGoa, Navhind Times">
                            <span class="field-hint" id="rvSourceHint">Manual testimonials are transparently labeled as Manual Entry.</span>
                        </div>
                    </div>

                    <div class="form-grid-2">
                        <div class="form-field-plain">
                            <label for="rvCustomerName" id="rvNameLabel">Customer / Display Name *</label>
                            <input type="text" id="rvCustomerName" value="${escapeHTML(r.customerName || '')}" maxlength="120" placeholder="e.g. Ananya S.">
                        </div>
                        <div class="form-field-plain">
                            <label for="rvTitle">Headline / Article Title</label>
                            <input type="text" id="rvTitle" value="${escapeHTML(r.title || '')}" maxlength="160" placeholder="e.g. Whipping Up Health">
                        </div>
                    </div>

                    <div class="form-field-plain">
                        <label for="rvText" id="rvTextLabel">Review Text / Short Description *</label>
                        <textarea id="rvText" maxlength="1500" placeholder="Enter the genuine customer quote or publication summary...">${escapeHTML(r.reviewText || '')}</textarea>
                    </div>

                    <div class="form-grid-2">
                        <div class="form-field-plain">
                            <label for="rvRating">Rating (Optional, 1–5)</label>
                            <select id="rvRating">
                                <option value="">No rating</option>
                                ${[5, 4, 3, 2, 1].map(n => `<option value="${n}" ${Number(r.rating) === n ? 'selected' : ''}>${n} Star${n > 1 ? 's' : ''}</option>`).join('')}
                            </select>
                        </div>
                        <div class="form-field-plain">
                            <label for="rvDate">Review / Publication Date</label>
                            <input type="date" id="rvDate" value="${escapeHTML((r.reviewDate || '').slice(0, 10))}">
                        </div>
                    </div>

                    <div class="form-grid-2">
                        <div class="form-field-plain">
                            <label for="rvExternalUrl">External URL (Optional https:// link)</label>
                            <input type="text" id="rvExternalUrl" value="${escapeHTML(r.externalUrl || '')}" maxlength="500" placeholder="https://itsgoa.com/...">
                        </div>
                        <div class="form-field-plain">
                            <label for="rvSortOrder">Display Order</label>
                            <input type="number" id="rvSortOrder" min="0" max="9999" value="${Number.isFinite(Number(r.sortOrder)) ? Number(r.sortOrder) : 100}">
                        </div>
                    </div>

                    <div class="toggles-row">
                        <label class="toggle-label"><input type="checkbox" id="rvPublished" ${r.isPublished ? 'checked' : ''}> Publish on public website</label>
                        <label class="toggle-label"><input type="checkbox" id="rvFeatured" ${r.isFeatured ? 'checked' : ''}> Mark as Featured</label>
                    </div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn-outline" data-close>Cancel</button>
                    <button type="submit" class="btn-primary-sm" id="rvSaveBtn"><i class="ph ph-floppy-disk"></i> ${isEdit ? 'Save Changes' : 'Save Entry'}</button>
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

    const typeSel = backdrop.querySelector('#rvEntryType');
    const nameLabel = backdrop.querySelector('#rvNameLabel');
    const textLabel = backdrop.querySelector('#rvTextLabel');
    const sourceHint = backdrop.querySelector('#rvSourceHint');
    const syncLabels = () => {
        const t = typeSel.value;
        nameLabel.textContent = t === 'press' ? 'Author / Contact (Optional)' : 'Customer / Display Name *';
        textLabel.textContent = t === 'press' ? 'Short Description' : 'Review Text *';
        sourceHint.textContent = t === 'testimonial'
            ? 'Manual testimonials are transparently labeled as Manual Entry.'
            : 'Provide the genuine publication or external review platform name.';
    };
    typeSel.addEventListener('change', syncLabels);
    syncLabels();

    backdrop.querySelector('#rvModalForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const saveBtn = backdrop.querySelector('#rvSaveBtn');
        saveBtn.disabled = true;
        try {
            const payload = {
                id: isEdit ? r.id : undefined,
                entryType: typeSel.value,
                source: backdrop.querySelector('#rvSource').value.trim(),
                customerName: backdrop.querySelector('#rvCustomerName').value.trim(),
                title: backdrop.querySelector('#rvTitle').value.trim(),
                reviewText: backdrop.querySelector('#rvText').value.trim(),
                rating: backdrop.querySelector('#rvRating').value ? Number(backdrop.querySelector('#rvRating').value) : null,
                reviewDate: backdrop.querySelector('#rvDate').value || '',
                externalUrl: backdrop.querySelector('#rvExternalUrl').value.trim(),
                sortOrder: Number(backdrop.querySelector('#rvSortOrder').value || 100),
                isPublished: backdrop.querySelector('#rvPublished').checked,
                isFeatured: backdrop.querySelector('#rvFeatured').checked,
                isManuallyEntered: typeSel.value === 'testimonial'
            };
            await adminFetch('/api/admin/save-review', { method: 'POST', body: payload });
            showToast(isEdit ? 'Review updated.' : 'Review entry created.');
            close();
            await loadReviews();
        } catch (err) {
            showToast(err.message, 'error');
            saveBtn.disabled = false;
        }
    });

    requestAnimationFrame(() => backdrop.classList.add('open'));
}

function bindEvents() {
    let searchTimer = null;
    document.getElementById('rvSearchInput')?.addEventListener('input', (e) => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
            state.filters.q = e.target.value.trim();
            loadReviews();
        }, 250);
    });
    document.getElementById('rvTypeFilter')?.addEventListener('change', (e) => {
        state.filters.entryType = e.target.value;
        loadReviews();
    });
    document.getElementById('rvStatusFilter')?.addEventListener('change', (e) => {
        state.filters.status = e.target.value;
        loadReviews();
    });
    document.getElementById('rvSourceFilter')?.addEventListener('change', (e) => {
        state.filters.source = e.target.value;
        loadReviews();
    });
    document.getElementById('rvClearBtn')?.addEventListener('click', () => {
        state.filters = { q: '', entryType: '', status: '', source: '' };
        document.getElementById('rvSearchInput').value = '';
        document.getElementById('rvTypeFilter').value = '';
        document.getElementById('rvStatusFilter').value = '';
        document.getElementById('rvSourceFilter').value = '';
        loadReviews();
    });
    document.getElementById('rvAddBtn')?.addEventListener('click', () => openReviewModal(null));
}

initOwnerPage({
    activePageId: 'reviews',
    pageTitle: 'Reviews & Testimonials',
    pageSubtitle: 'Manage genuine customer testimonials, external reviews & press features',
    requiredPermission: PERMISSIONS.MANAGE_REVIEWS_GALLERY,
    getContentHTML,
    onReady: () => {
        bindEvents();
        loadReviews();
    }
});
