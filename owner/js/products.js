// Full Firestore Products Management Module (Phase 3)
// Enforces: unique slugs, numeric price checks, category reference checks,
// variant/option preservation, Cupcake MOQ metadata preservation, soft archive/restore,
// and append-only audit logging.

import {
    collection,
    doc,
    getDocs,
    setDoc,
    updateDoc,
    serverTimestamp
} from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js';
import { ensureFirebase } from '/shared/firebase-client.js';
import { PERMISSIONS } from '/shared/permissions.js';
import { escapeHTML, formatINR, formatDateTime } from '/shared/utilities.js';
import { initOwnerPage, showToast, showConfirmDialog } from '/owner/js/shell.js';
import { logAuditAction } from '/owner/js/audit.js';
import { isValidImagePath, resolvePreviewUrl, normalizeStoredImagePath } from '/owner/js/image-adapter.js';

const PAGE_SIZE = 20;

let currentProfile = null;
let allProducts = [];
let allCategories = [];
let currentPage = 1;
let editingProductId = null;
let modalVariants = [];

const filters = {
    search: '',
    categoryId: 'all',
    status: 'active', // 'active' | 'available' | 'unavailable' | 'featured' | 'archived' | 'all'
    sort: 'sortOrder' // 'sortOrder' | 'nameAsc' | 'nameDesc' | 'priceAsc' | 'priceDesc' | 'updatedDesc'
};

function slugify(value) {
    return String(value || '')
        .toLowerCase()
        .trim()
        .replace(/&/g, 'and')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

function getTemplate() {
    return `
        <div class="page-toolbar">
            <div class="toolbar-filters">
                <div class="search-box">
                    <i class="ph ph-magnifying-glass"></i>
                    <input type="text" id="productSearchInput" placeholder="Search by name, slug, or tag...">
                </div>
                <select class="filter-select" id="productCategoryFilter" aria-label="Filter by category">
                    <option value="all">All Categories</option>
                </select>
                <select class="filter-select" id="productStatusFilter" aria-label="Filter by availability">
                    <option value="active">Active (Published)</option>
                    <option value="available">Available Only</option>
                    <option value="unavailable">Unavailable Only</option>
                    <option value="featured">Featured Only</option>
                    <option value="archived">Archived / Hidden</option>
                    <option value="all">All (Including Archived)</option>
                </select>
                <select class="filter-select" id="productSortSelect" aria-label="Sort products">
                    <option value="sortOrder">Catalog Order</option>
                    <option value="nameAsc">Name (A → Z)</option>
                    <option value="nameDesc">Name (Z → A)</option>
                    <option value="priceAsc">Price (Low → High)</option>
                    <option value="priceDesc">Price (High → Low)</option>
                    <option value="updatedDesc">Recently Updated</option>
                </select>
            </div>
            <button type="button" class="btn-primary-sm" id="addProductBtn">
                <i class="ph ph-plus"></i> Add Product
            </button>
        </div>

        <section class="panel-card">
            <div class="results-bar">
                <span id="productResultsSummary">Loading products...</span>
                <span id="productTotalBadge" style="color:var(--text-muted);"></span>
            </div>
            <div class="table-scroll" id="productsTableWrap">
                <div class="table-loading">
                    <span class="spinner"></span>
                    <span>Loading catalog from Firestore...</span>
                </div>
            </div>
            <div class="pagination-bar" id="productPaginationBar" style="display:none;">
                <span id="paginationInfo"></span>
                <div class="pagination-controls">
                    <button type="button" class="btn-outline" id="prevPageBtn"><i class="ph ph-caret-left"></i> Prev</button>
                    <button type="button" class="btn-outline" id="nextPageBtn">Next <i class="ph ph-caret-right"></i></button>
                </div>
            </div>
        </section>

        <!-- Product Add/Edit Modal -->
        <div class="modal-backdrop" id="productModalBackdrop" role="dialog" aria-modal="true" aria-labelledby="productModalTitle">
            <div class="modal-dialog">
                <div class="modal-header">
                    <h2 id="productModalTitle">Add Product</h2>
                    <button type="button" class="btn-icon" id="closeProductModalBtn" aria-label="Close"><i class="ph ph-x"></i></button>
                </div>
                <form id="productForm" novalidate>
                    <div class="modal-body">
                        <div class="alert alert-error" id="productFormAlert" role="alert">
                            <i class="ph ph-warning-circle"></i>
                            <span id="productFormAlertText"></span>
                        </div>

                        <div id="moqProtectedNotice" class="info-note" style="display:none;">
                            <i class="ph ph-shield-check"></i>
                            <span id="moqProtectedNoticeText"></span>
                        </div>

                        <div class="form-grid-2">
                            <div class="form-field-plain">
                                <label for="prodName">Product Name *</label>
                                <input type="text" id="prodName" maxlength="120" required placeholder="e.g., Belgian Choco Block">
                            </div>
                            <div class="form-field-plain">
                                <label for="prodSlug">Unique Slug *</label>
                                <input type="text" id="prodSlug" maxlength="140" required placeholder="e.g., belgian-choco-block">
                                <span class="field-hint">Must be unique across all products (used for clean URLs).</span>
                            </div>
                        </div>

                        <div class="form-grid-2">
                            <div class="form-field-plain">
                                <label for="prodCategory">Category *</label>
                                <select id="prodCategory" required></select>
                            </div>
                            <div class="form-field-plain">
                                <label for="prodWeight">Weight / Pack Label</label>
                                <input type="text" id="prodWeight" maxlength="80" placeholder="e.g., 1/2 kg, 1 Piece, MOQ 12 pcs">
                            </div>
                        </div>

                        <div class="form-field-plain">
                            <label for="prodDescription">Description</label>
                            <textarea id="prodDescription" maxlength="2000" placeholder="Short description shown on the menu card..."></textarea>
                        </div>

                        <div class="form-grid-2">
                            <div class="form-field-plain">
                                <label for="prodPrice">Base / Starting Price (₹) *</label>
                                <input type="number" id="prodPrice" min="0" max="1000000" step="1" required placeholder="e.g., 500">
                            </div>
                            <div class="form-field-plain">
                                <label for="prodSortOrder">Display Order</label>
                                <input type="number" id="prodSortOrder" min="0" max="100000" step="10" placeholder="e.g., 10">
                            </div>
                        </div>

                        <div class="form-field-plain">
                            <label for="prodImage">Image Asset Path or URL</label>
                            <div class="image-input-row">
                                <div class="image-preview-box" id="prodImagePreviewBox">
                                    <i class="ph ph-image"></i>
                                </div>
                                <div style="flex:1;">
                                    <input type="text" id="prodImage" maxlength="500" placeholder="assets/example.jpg or https://...">
                                    <span class="field-hint">Spark plan mode: uses existing <code>assets/</code> paths or HTTPS URLs (no Storage billing).</span>
                                </div>
                            </div>
                        </div>

                        <div class="form-field-plain">
                            <label for="prodTags">Tags (comma-separated)</label>
                            <input type="text" id="prodTags" placeholder="e.g., Bestseller, Signature, Seasonal">
                            <span class="field-hint">Up to 20 tags. Leave blank if none.</span>
                        </div>

                        <!-- Cupcake MOQ fields (shown when Cupcakes category or MOQ already present) -->
                        <div id="prodMoqFields" class="form-grid-2" style="display:none;">
                            <div class="form-field-plain">
                                <label for="prodMinOrderQty">Minimum Order Qty (MOQ)</label>
                                <input type="number" id="prodMinOrderQty" min="1" max="1000" step="1" value="1">
                                <span class="field-hint">Regular cupcakes: 12 combined; Mini Cupcakes: 25 standalone.</span>
                            </div>
                            <div class="form-field-plain">
                                <label for="prodMoqGroup">MOQ Group</label>
                                <select id="prodMoqGroup">
                                    <option value="">None (Standard item)</option>
                                    <option value="regular_cupcakes">regular_cupcakes (12 min combined)</option>
                                    <option value="mini_cupcakes">mini_cupcakes (25 min standalone)</option>
                                </select>
                            </div>
                        </div>

                        <!-- Variants / Options Builder -->
                        <div class="variant-section">
                            <div class="variant-header">
                                <h3>Variants / Options <span id="variantCountLabel" style="color:var(--text-muted); font-weight:400;"></span></h3>
                                <button type="button" class="btn-outline" id="addVariantBtn" style="padding:0.38rem 0.7rem; font-size:0.78rem;">
                                    <i class="ph ph-plus"></i> Add Option
                                </button>
                            </div>
                            <div class="variant-list" id="variantListContainer"></div>
                            <span class="field-hint" style="margin-top:0.5rem;">Use options for sizes or boxes (e.g., 1/2 kg, 1kg, Box of 4). When options exist, the base price is updated to the lowest option price automatically if desired.</span>
                        </div>

                        <div class="toggles-row">
                            <label class="toggle-label">
                                <input type="checkbox" id="prodAvailable" checked> Available for ordering
                            </label>
                            <label class="toggle-label">
                                <input type="checkbox" id="prodPublished" checked> Published (visible in catalog)
                            </label>
                            <label class="toggle-label">
                                <input type="checkbox" id="prodFeatured"> Featured
                            </label>
                            <label class="toggle-label" id="prodCustomDecorWrap" style="display:none;">
                                <input type="checkbox" id="prodCustomDecorNote"> Show custom decor cost note
                            </label>
                        </div>
                    </div>

                    <div class="modal-footer">
                        <button type="button" class="btn-outline" id="cancelProductModalBtn">Cancel</button>
                        <button type="submit" class="btn-primary-sm" id="saveProductBtn">
                            <i class="ph ph-floppy-disk"></i> Save Product
                        </button>
                    </div>
                </form>
            </div>
        </div>
    `;
}

function getEffectivePrice(p) {
    if (p.hasOptions && Array.isArray(p.options) && p.options.length > 0) {
        const prices = p.options.map(o => Number(o.price)).filter(n => Number.isFinite(n));
        if (prices.length > 0) return Math.min(...prices);
    }
    return Number(p.price ?? p.basePrice ?? 0);
}

function getFilteredSortedProducts() {
    const searchLower = filters.search.trim().toLowerCase();

    const filtered = allProducts.filter(p => {
        if (filters.categoryId !== 'all' && p.categoryId !== filters.categoryId) return false;

        if (filters.status === 'active' && p.isPublished !== true) return false;
        if (filters.status === 'available' && !(p.isPublished === true && p.isAvailable === true)) return false;
        if (filters.status === 'unavailable' && !(p.isPublished === true && p.isAvailable === false)) return false;
        if (filters.status === 'featured' && !(p.isPublished === true && p.isFeatured === true)) return false;
        if (filters.status === 'archived' && p.isPublished !== false) return false;

        if (searchLower) {
            const haystack = [
                p.id,
                p.name,
                p.slug,
                p.categoryName,
                ...(Array.isArray(p.tags) ? p.tags : [])
            ].join(' ').toLowerCase();
            if (!haystack.includes(searchLower)) return false;
        }
        return true;
    });

    const sorted = [...filtered].sort((a, b) => {
        switch (filters.sort) {
            case 'nameAsc':
                return String(a.name || '').localeCompare(String(b.name || ''));
            case 'nameDesc':
                return String(b.name || '').localeCompare(String(a.name || ''));
            case 'priceAsc':
                return getEffectivePrice(a) - getEffectivePrice(b);
            case 'priceDesc':
                return getEffectivePrice(b) - getEffectivePrice(a);
            case 'updatedDesc': {
                const ta = a.updatedAt?.toMillis ? a.updatedAt.toMillis() : 0;
                const tb = b.updatedAt?.toMillis ? b.updatedAt.toMillis() : 0;
                return tb - ta;
            }
            case 'sortOrder':
            default:
                return Number(a.sortOrder ?? 99999) - Number(b.sortOrder ?? 99999);
        }
    });

    return sorted;
}

function getStatusPill(p) {
    if (p.isPublished === false) {
        return '<span class="status-pill status-archived"><i class="ph ph-archive"></i> Archived</span>';
    }
    if (p.isAvailable === true) {
        return '<span class="status-pill status-available"><i class="ph ph-check-circle"></i> Available</span>';
    }
    return '<span class="status-pill status-unavailable"><i class="ph ph-pause-circle"></i> Unavailable</span>';
}

function renderProductsTable() {
    const wrap = document.getElementById('productsTableWrap');
    const summaryEl = document.getElementById('productResultsSummary');
    const badgeEl = document.getElementById('productTotalBadge');
    const pagBar = document.getElementById('productPaginationBar');
    const pagInfo = document.getElementById('paginationInfo');
    const prevBtn = document.getElementById('prevPageBtn');
    const nextBtn = document.getElementById('nextPageBtn');

    const items = getFilteredSortedProducts();
    const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
    if (currentPage > totalPages) currentPage = totalPages;

    const start = (currentPage - 1) * PAGE_SIZE;
    const pageItems = items.slice(start, start + PAGE_SIZE);

    summaryEl.textContent = `Showing ${pageItems.length} of ${items.length} matching product(s)`;
    const archivedTotal = allProducts.filter(p => p.isPublished === false).length;
    badgeEl.textContent = `${allProducts.length} total in Firestore${archivedTotal ? ` (${archivedTotal} archived)` : ''}`;

    if (items.length === 0) {
        wrap.innerHTML = `
            <div class="empty-state">
                <i class="ph ph-cookie"></i>
                <h3>No matching products</h3>
                <p>Try clearing your search or switching the category/status filter.</p>
            </div>
        `;
        pagBar.style.display = 'none';
        return;
    }

    const rows = pageItems.map(p => {
        const imgUrl = resolvePreviewUrl(p.image || p.imageUrl || '');
        const hasOpts = p.hasOptions && Array.isArray(p.options) && p.options.length > 0;
        const priceDisplay = hasOpts
            ? `From ${formatINR(getEffectivePrice(p))}`
            : formatINR(p.price ?? p.basePrice);
        const variantHint = hasOpts ? `<span style="display:block; font-size:0.72rem; color:var(--text-muted);">${p.options.length} variant(s)</span>` : '';
        const moqPill = (p.minOrderQty && p.minOrderQty > 1)
            ? `<span class="moq-mini-pill"><i class="ph ph-lock-simple"></i> MOQ ${p.minOrderQty}</span>`
            : '';
        const isArchived = p.isPublished === false;

        return `
            <tr>
                <td>
                    <div class="product-cell">
                        <img class="thumb-img" src="${escapeHTML(imgUrl)}" alt="${escapeHTML(p.name)}" onerror="this.style.visibility='hidden'">
                        <div class="product-cell-meta">
                            <strong>${escapeHTML(p.name)}</strong>
                            <span>${escapeHTML(p.id)} • ${escapeHTML(p.slug || 'no-slug')}</span>
                            ${moqPill}
                        </div>
                    </div>
                </td>
                <td><span class="cat-pill">${escapeHTML(p.categoryName || p.categoryId)}</span></td>
                <td>
                    <strong style="font-weight:600;">${escapeHTML(priceDisplay)}</strong>
                    ${variantHint}
                </td>
                <td>
                    <button type="button" class="quick-toggle-btn" data-action="toggle-availability" data-id="${escapeHTML(p.id)}" title="${isArchived ? 'Restore to make available' : 'Click to toggle availability'}">
                        ${getStatusPill(p)}
                    </button>
                </td>
                <td style="text-align:center;">
                    <button type="button" class="btn-icon ${p.isFeatured ? 'star-active' : ''}" data-action="toggle-featured" data-id="${escapeHTML(p.id)}" title="Toggle Featured">
                        <i class="ph${p.isFeatured ? '-fill' : ''} ph-star"></i>
                    </button>
                </td>
                <td style="color:var(--text-muted); font-size:0.8rem; white-space:nowrap;">
                    ${escapeHTML(formatDateTime(p.updatedAt))}
                </td>
                <td>
                    <div class="actions-cell">
                        <button type="button" class="btn-icon" data-action="edit" data-id="${escapeHTML(p.id)}" title="Edit product">
                            <i class="ph ph-pencil-simple"></i>
                        </button>
                        ${isArchived
                            ? `<button type="button" class="btn-icon" data-action="restore" data-id="${escapeHTML(p.id)}" title="Restore product">
                                   <i class="ph ph-arrow-counter-clockwise"></i>
                               </button>`
                            : `<button type="button" class="btn-icon danger" data-action="archive" data-id="${escapeHTML(p.id)}" title="Archive product">
                                   <i class="ph ph-archive"></i>
                               </button>`
                        }
                    </div>
                </td>
            </tr>
        `;
    }).join('');

    wrap.innerHTML = `
        <table class="data-table">
            <thead>
                <tr>
                    <th>Product</th>
                    <th>Category</th>
                    <th>Price</th>
                    <th>Status</th>
                    <th style="text-align:center;">Featured</th>
                    <th>Last Updated</th>
                    <th style="text-align:right;">Actions</th>
                </tr>
            </thead>
            <tbody>${rows}</tbody>
        </table>
    `;

    pagBar.style.display = totalPages > 1 ? 'flex' : 'none';
    pagInfo.textContent = `Page ${currentPage} of ${totalPages}`;
    prevBtn.disabled = currentPage <= 1;
    nextBtn.disabled = currentPage >= totalPages;

    // Delegate row button clicks
    wrap.querySelectorAll('[data-action]').forEach(btn => {
        btn.addEventListener('click', async () => {
            const action = btn.dataset.action;
            const id = btn.dataset.id;
            const product = allProducts.find(x => x.id === id);
            if (!product) return;

            if (action === 'edit') openProductModal(product);
            if (action === 'toggle-availability') await handleToggleAvailability(product);
            if (action === 'toggle-featured') await handleToggleFeatured(product);
            if (action === 'archive') await handleArchiveProduct(product);
            if (action === 'restore') await handleRestoreProduct(product);
        });
    });
}

function populateCategoryDropdowns() {
    const filterSel = document.getElementById('productCategoryFilter');
    const formSel = document.getElementById('prodCategory');
    const sortedCats = [...allCategories].sort((a, b) => Number(a.sortOrder ?? 999) - Number(b.sortOrder ?? 999));

    if (filterSel) {
        filterSel.innerHTML = '<option value="all">All Categories</option>' +
            sortedCats.map(c => `<option value="${escapeHTML(c.id)}">${escapeHTML(c.name)}</option>`).join('');
        filterSel.value = filters.categoryId;
    }
    if (formSel) {
        formSel.innerHTML = sortedCats.map(c => `<option value="${escapeHTML(c.id)}">${escapeHTML(c.name)}</option>`).join('');
    }
}

function updateModalConditionalFields(product = null) {
    const catId = document.getElementById('prodCategory')?.value;
    const cat = allCategories.find(c => c.id === catId);
    const isCupcakeCat = cat && cat.name === 'Cupcakes';
    const isCreamyCat = cat && cat.name === 'Creamy Cakes';

    const moqFields = document.getElementById('prodMoqFields');
    const showMoq = Boolean(isCupcakeCat || (product && product.moqGroup) || (product && Number(product.minOrderQty) > 1));
    if (moqFields) moqFields.style.display = showMoq ? 'grid' : 'none';

    const decorWrap = document.getElementById('prodCustomDecorWrap');
    const showDecor = Boolean(isCreamyCat || (product && product.customDecorNote));
    if (decorWrap) decorWrap.style.display = showDecor ? 'inline-flex' : 'none';

    const moqNotice = document.getElementById('moqProtectedNotice');
    const moqNoticeText = document.getElementById('moqProtectedNoticeText');
    if (product && (product.legacyId === 100 || (product.legacyId >= 19 && product.legacyId <= 27))) {
        moqNotice.style.display = 'flex';
        moqNoticeText.textContent = product.legacyId === 100
            ? 'Mini Cupcakes (prod_100) enforces a separate standalone minimum of 25 pieces. Keep MOQ set to 25 / mini_cupcakes to preserve checkout rules.'
            : 'Regular Cupcake (prod_19–prod_27) participates in the combined standalone 12-piece minimum. Keep MOQ set to 12 / regular_cupcakes to preserve checkout rules.';
    } else {
        moqNotice.style.display = 'none';
    }
}

function renderVariantRows() {
    const container = document.getElementById('variantListContainer');
    const countLabel = document.getElementById('variantCountLabel');
    if (!container) return;

    countLabel.textContent = modalVariants.length > 0 ? `(${modalVariants.length})` : '(none)';
    if (modalVariants.length === 0) {
        container.innerHTML = '<p style="font-size:0.8rem; color:var(--text-muted);">No variants configured. Product will use the single base price above.</p>';
        return;
    }

    container.innerHTML = modalVariants.map((opt, idx) => `
        <div class="variant-row">
            <input type="text" data-vidx="${idx}" data-vfield="name" value="${escapeHTML(opt.name)}" placeholder="Option name (e.g., 1/2 kg)" maxlength="80">
            <input type="number" data-vidx="${idx}" data-vfield="price" value="${escapeHTML(opt.price)}" min="0" max="1000000" step="1" placeholder="Price ₹">
            <div style="display:flex; gap:0.25rem;">
                <button type="button" class="btn-icon" data-vaction="up" data-vidx="${idx}" title="Move up" ${idx === 0 ? 'disabled' : ''} style="width:30px;height:30px;"><i class="ph ph-arrow-up"></i></button>
                <button type="button" class="btn-icon" data-vaction="down" data-vidx="${idx}" title="Move down" ${idx === modalVariants.length - 1 ? 'disabled' : ''} style="width:30px;height:30px;"><i class="ph ph-arrow-down"></i></button>
                <button type="button" class="btn-icon danger" data-vaction="remove" data-vidx="${idx}" title="Remove option" style="width:30px;height:30px;"><i class="ph ph-trash"></i></button>
            </div>
        </div>
    `).join('');

    container.querySelectorAll('input').forEach(inp => {
        inp.addEventListener('input', () => {
            const idx = Number(inp.dataset.vidx);
            const field = inp.dataset.vfield;
            if (!modalVariants[idx]) return;
            modalVariants[idx][field] = field === 'price' ? inp.value : inp.value;
        });
    });

    container.querySelectorAll('[data-vaction]').forEach(btn => {
        btn.addEventListener('click', () => {
            const idx = Number(btn.dataset.vidx);
            const action = btn.dataset.vaction;
            if (action === 'remove') modalVariants.splice(idx, 1);
            if (action === 'up' && idx > 0) {
                [modalVariants[idx - 1], modalVariants[idx]] = [modalVariants[idx], modalVariants[idx - 1]];
            }
            if (action === 'down' && idx < modalVariants.length - 1) {
                [modalVariants[idx], modalVariants[idx + 1]] = [modalVariants[idx + 1], modalVariants[idx]];
            }
            renderVariantRows();
        });
    });
}

function updateImagePreview() {
    const val = document.getElementById('prodImage')?.value || '';
    const box = document.getElementById('prodImagePreviewBox');
    if (!box) return;
    if (!val.trim() || !isValidImagePath(val)) {
        box.innerHTML = '<i class="ph ph-image"></i>';
        return;
    }
    const url = resolvePreviewUrl(val);
    box.innerHTML = `<img src="${escapeHTML(url)}" alt="Preview" onerror="this.parentElement.innerHTML='<i class=\\'ph ph-warning\\'></i>'">`;
}

function showFormError(msg) {
    const alert = document.getElementById('productFormAlert');
    const text = document.getElementById('productFormAlertText');
    alert.classList.add('show');
    text.textContent = msg;
}

function clearFormError() {
    document.getElementById('productFormAlert')?.classList.remove('show');
}

function openProductModal(product = null) {
    clearFormError();
    editingProductId = product ? product.id : null;

    document.getElementById('productModalTitle').textContent = product ? `Edit Product — ${product.id}` : 'Add Product';
    document.getElementById('prodName').value = product ? product.name : '';
    document.getElementById('prodSlug').value = product ? (product.slug || '') : '';
    document.getElementById('prodSlug').dataset.auto = product ? 'false' : 'true';
    document.getElementById('prodWeight').value = product ? (product.weight || '') : '';
    document.getElementById('prodDescription').value = product ? (product.description || '') : '';
    document.getElementById('prodPrice').value = product ? Number(product.price ?? product.basePrice ?? 0) : '';
    document.getElementById('prodSortOrder').value = product
        ? Number(product.sortOrder ?? 10)
        : (Math.max(0, ...allProducts.map(x => Number(x.sortOrder) || 0)) + 10);
    document.getElementById('prodImage').value = product ? (product.image || product.imageUrl || '') : '';
    document.getElementById('prodTags').value = product && Array.isArray(product.tags) ? product.tags.join(', ') : '';

    document.getElementById('prodAvailable').checked = product ? product.isAvailable !== false : true;
    document.getElementById('prodPublished').checked = product ? product.isPublished !== false : true;
    document.getElementById('prodFeatured').checked = product ? product.isFeatured === true : false;
    document.getElementById('prodCustomDecorNote').checked = product ? product.customDecorNote === true : false;

    const catSel = document.getElementById('prodCategory');
    if (product && product.categoryId) {
        catSel.value = product.categoryId;
    } else if (allCategories.length > 0) {
        catSel.selectedIndex = 0;
    }

    document.getElementById('prodMinOrderQty').value = product ? Number(product.minOrderQty || 1) : 1;
    document.getElementById('prodMoqGroup').value = product ? (product.moqGroup || '') : '';

    modalVariants = product && Array.isArray(product.options)
        ? product.options.map(o => ({ name: String(o.name || ''), price: Number(o.price ?? 0) }))
        : [];

    renderVariantRows();
    updateImagePreview();
    updateModalConditionalFields(product);

    document.getElementById('productModalBackdrop').classList.add('open');
}

function closeProductModal() {
    document.getElementById('productModalBackdrop').classList.remove('open');
    editingProductId = null;
}

async function handleSaveProduct(e) {
    e.preventDefault();
    clearFormError();

    const name = document.getElementById('prodName').value.trim();
    const slug = slugify(document.getElementById('prodSlug').value);
    const categoryId = document.getElementById('prodCategory').value;
    const category = allCategories.find(c => c.id === categoryId);
    const weight = document.getElementById('prodWeight').value.trim();
    const description = document.getElementById('prodDescription').value.trim();
    const rawPrice = Number(document.getElementById('prodPrice').value);
    const rawSortOrder = Number(document.getElementById('prodSortOrder').value || 0);
    const rawImage = document.getElementById('prodImage').value.trim();
    const tags = document.getElementById('prodTags').value
        .split(',')
        .map(t => t.trim())
        .filter(Boolean)
        .slice(0, 20);
    const isAvailable = document.getElementById('prodAvailable').checked;
    const isPublished = document.getElementById('prodPublished').checked;
    const isFeatured = document.getElementById('prodFeatured').checked;
    const customDecorNote = document.getElementById('prodCustomDecorNote').checked;

    if (!name || name.length > 120) {
        return showFormError('Product name is required (max 120 characters).');
    }
    if (!slug) {
        return showFormError('Please enter a valid URL slug.');
    }
    if (!category) {
        return showFormError('Please select a valid category.');
    }
    if (!Number.isFinite(rawPrice) || rawPrice < 0 || rawPrice > 1000000) {
        return showFormError('Price must be a valid number between 0 and 1,000,000.');
    }
    if (!isValidImagePath(rawImage)) {
        return showFormError('Image must be a valid assets/... path (no "../") or an https:// / http:// URL.');
    }

    // Duplicate slug validation (across all products, excluding the product being edited)
    const slugConflict = allProducts.find(p => p.slug === slug && p.id !== editingProductId);
    if (slugConflict) {
        return showFormError(`Slug "${slug}" is already used by "${slugConflict.name}" (${slugConflict.id}). Please choose a unique slug.`);
    }

    // Clean & validate variants
    const cleanedOptions = [];
    for (let i = 0; i < modalVariants.length; i++) {
        const optName = String(modalVariants[i].name || '').trim();
        const optPrice = Number(modalVariants[i].price);
        if (!optName) {
            return showFormError(`Variant #${i + 1} is missing a name.`);
        }
        if (!Number.isFinite(optPrice) || optPrice < 0 || optPrice > 1000000) {
            return showFormError(`Variant "${optName}" must have a valid non-negative price.`);
        }
        cleanedOptions.push({
            optionIndex: i,
            name: optName,
            price: optPrice,
            sortOrder: (i + 1) * 10
        });
    }

    const existing = editingProductId ? allProducts.find(p => p.id === editingProductId) : null;

    // Preserve MOQ metadata safely
    let minOrderQty = Math.max(1, Math.floor(Number(document.getElementById('prodMinOrderQty').value) || 1));
    let moqGroup = document.getElementById('prodMoqGroup').value || null;
    if (existing && existing.legacyId === 100 && (!moqGroup || minOrderQty < 25)) {
        const ok = await showConfirmDialog({
            title: 'Cupcake MOQ Warning',
            message: 'Mini Cupcakes (prod_100) normally requires MOQ 25 / mini_cupcakes. Are you sure you want to save different MOQ settings?',
            confirmLabel: 'Save Anyway',
            danger: true
        });
        if (!ok) return;
    }

    const normalizedImage = normalizeStoredImagePath(rawImage);
    const saveBtn = document.getElementById('saveProductBtn');
    saveBtn.disabled = true;

    try {
        const { db } = ensureFirebase();
        const payload = {
            name,
            slug,
            categoryId: category.id,
            categoryName: category.name,
            description,
            weight,
            price: rawPrice,
            basePrice: rawPrice,
            image: normalizedImage,
            imageUrl: normalizedImage,
            imagePath: existing?.imagePath ?? null,
            hasOptions: cleanedOptions.length > 0,
            options: cleanedOptions,
            customDecorNote,
            tags,
            minOrderQty,
            moqGroup,
            isAvailable,
            isPublished,
            isFeatured,
            sortOrder: Number.isFinite(rawSortOrder) && rawSortOrder >= 0 ? rawSortOrder : 0,
            updatedAt: serverTimestamp(),
            updatedBy: currentProfile.uid
        };

        if (existing) {
            if (existing.legacyId !== undefined && existing.legacyId !== null) {
                payload.legacyId = existing.legacyId;
            }
            await updateDoc(doc(db, 'products', existing.id), payload);
            await logAuditAction({
                profile: currentProfile,
                action: 'product.update',
                entityType: 'products',
                entityId: existing.id,
                summary: `Updated product "${name}"`,
                details: { price: rawPrice, categoryId: category.id, isAvailable, isPublished, variantCount: cleanedOptions.length }
            });
            showToast(`Updated "${name}".`);
        } else {
            const newId = `prod_${slug.slice(0, 50)}_${Date.now().toString(36)}`;
            await setDoc(doc(db, 'products', newId), {
                ...payload,
                createdAt: serverTimestamp()
            });
            await logAuditAction({
                profile: currentProfile,
                action: 'product.create',
                entityType: 'products',
                entityId: newId,
                summary: `Created product "${name}"`,
                details: { price: rawPrice, categoryId: category.id, variantCount: cleanedOptions.length }
            });
            showToast(`Added "${name}".`);
        }

        closeProductModal();
        await loadData();
    } catch (err) {
        showFormError(`Failed to save product: ${err?.message || 'Permission or validation error.'}`);
    } finally {
        saveBtn.disabled = false;
    }
}

async function handleToggleAvailability(product) {
    if (product.isPublished === false) {
        return handleRestoreProduct(product);
    }
    const next = !(product.isAvailable === true);
    try {
        const { db } = ensureFirebase();
        await updateDoc(doc(db, 'products', product.id), {
            isAvailable: next,
            updatedAt: serverTimestamp(),
            updatedBy: currentProfile.uid
        });
        await logAuditAction({
            profile: currentProfile,
            action: 'product.availability_toggle',
            entityType: 'products',
            entityId: product.id,
            summary: `Marked "${product.name}" as ${next ? 'Available' : 'Unavailable'}`,
            details: { isAvailable: next }
        });
        showToast(`"${product.name}" is now ${next ? 'Available' : 'Unavailable'}.`);
        await loadData();
    } catch (err) {
        showToast(err?.message || 'Could not update availability.', 'error');
    }
}

async function handleToggleFeatured(product) {
    const next = !(product.isFeatured === true);
    try {
        const { db } = ensureFirebase();
        await updateDoc(doc(db, 'products', product.id), {
            isFeatured: next,
            updatedAt: serverTimestamp(),
            updatedBy: currentProfile.uid
        });
        await logAuditAction({
            profile: currentProfile,
            action: 'product.featured_toggle',
            entityType: 'products',
            entityId: product.id,
            summary: `${next ? 'Featured' : 'Unfeatured'} "${product.name}"`,
            details: { isFeatured: next }
        });
        showToast(`${next ? 'Featured' : 'Removed featured status for'} "${product.name}".`);
        await loadData();
    } catch (err) {
        showToast(err?.message || 'Could not update featured status.', 'error');
    }
}

async function handleArchiveProduct(product) {
    const ok = await showConfirmDialog({
        title: 'Archive Product?',
        message: `"${product.name}" will be hidden from the catalog and marked unavailable. Its record, ID, variants, and history are safely preserved and can be restored anytime.`,
        confirmLabel: 'Archive Product',
        danger: true
    });
    if (!ok) return;

    try {
        const { db } = ensureFirebase();
        await updateDoc(doc(db, 'products', product.id), {
            isPublished: false,
            isAvailable: false,
            updatedAt: serverTimestamp(),
            updatedBy: currentProfile.uid
        });
        await logAuditAction({
            profile: currentProfile,
            action: 'product.archive',
            entityType: 'products',
            entityId: product.id,
            summary: `Archived product "${product.name}"`,
            details: { isPublished: false, isAvailable: false }
        });
        showToast(`Archived "${product.name}".`);
        await loadData();
    } catch (err) {
        showToast(err?.message || 'Could not archive product.', 'error');
    }
}

async function handleRestoreProduct(product) {
    try {
        const { db } = ensureFirebase();
        await updateDoc(doc(db, 'products', product.id), {
            isPublished: true,
            isAvailable: true,
            updatedAt: serverTimestamp(),
            updatedBy: currentProfile.uid
        });
        await logAuditAction({
            profile: currentProfile,
            action: 'product.restore',
            entityType: 'products',
            entityId: product.id,
            summary: `Restored product "${product.name}"`,
            details: { isPublished: true, isAvailable: true }
        });
        showToast(`Restored "${product.name}".`);
        await loadData();
    } catch (err) {
        showToast(err?.message || 'Could not restore product.', 'error');
    }
}

async function loadData() {
    const { db } = ensureFirebase();
    try {
        const [prodSnap, catSnap] = await Promise.all([
            getDocs(collection(db, 'products')),
            getDocs(collection(db, 'categories'))
        ]);
        allProducts = prodSnap.docs.map(d => ({ id: d.id, ...d.data() }));
        allCategories = catSnap.docs.map(d => ({ id: d.id, ...d.data() }));
        populateCategoryDropdowns();
        renderProductsTable();
    } catch (err) {
        document.getElementById('productsTableWrap').innerHTML = `
            <div class="empty-state">
                <i class="ph ph-warning-circle"></i>
                <h3>Failed to load products</h3>
                <p>${escapeHTML(err?.message || 'Please check your permissions and connection.')}</p>
            </div>
        `;
    }
}

function wireEvents() {
    document.getElementById('productSearchInput')?.addEventListener('input', (e) => {
        filters.search = e.target.value;
        currentPage = 1;
        renderProductsTable();
    });
    document.getElementById('productCategoryFilter')?.addEventListener('change', (e) => {
        filters.categoryId = e.target.value;
        currentPage = 1;
        renderProductsTable();
    });
    document.getElementById('productStatusFilter')?.addEventListener('change', (e) => {
        filters.status = e.target.value;
        currentPage = 1;
        renderProductsTable();
    });
    document.getElementById('productSortSelect')?.addEventListener('change', (e) => {
        filters.sort = e.target.value;
        currentPage = 1;
        renderProductsTable();
    });
    document.getElementById('prevPageBtn')?.addEventListener('click', () => {
        if (currentPage > 1) {
            currentPage--;
            renderProductsTable();
        }
    });
    document.getElementById('nextPageBtn')?.addEventListener('click', () => {
        currentPage++;
        renderProductsTable();
    });

    document.getElementById('addProductBtn')?.addEventListener('click', () => openProductModal(null));
    document.getElementById('closeProductModalBtn')?.addEventListener('click', closeProductModal);
    document.getElementById('cancelProductModalBtn')?.addEventListener('click', closeProductModal);
    document.getElementById('productModalBackdrop')?.addEventListener('click', (e) => {
        if (e.target.id === 'productModalBackdrop') closeProductModal();
    });

    // Auto-slug on new product name typing
    const nameInput = document.getElementById('prodName');
    const slugInput = document.getElementById('prodSlug');
    nameInput?.addEventListener('input', () => {
        if (!editingProductId && slugInput.dataset.auto === 'true') {
            slugInput.value = slugify(nameInput.value);
        }
    });
    slugInput?.addEventListener('input', () => {
        slugInput.dataset.auto = 'false';
    });

    document.getElementById('prodCategory')?.addEventListener('change', () => {
        const existing = editingProductId ? allProducts.find(p => p.id === editingProductId) : null;
        updateModalConditionalFields(existing);
    });
    document.getElementById('prodImage')?.addEventListener('input', updateImagePreview);
    document.getElementById('addVariantBtn')?.addEventListener('click', () => {
        if (modalVariants.length >= 30) {
            showToast('Maximum 30 variants per product.', 'error');
            return;
        }
        modalVariants.push({ name: '', price: 0 });
        renderVariantRows();
    });

    document.getElementById('productForm')?.addEventListener('submit', handleSaveProduct);

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && document.getElementById('productModalBackdrop')?.classList.contains('open')) {
            closeProductModal();
        }
    });
}

initOwnerPage({
    activePageId: 'products',
    pageTitle: 'Products',
    pageSubtitle: 'Manage pricing, variants, availability & tags across your bakery catalog',
    requiredPermission: PERMISSIONS.MANAGE_PRODUCTS,
    getContentHTML: getTemplate,
    onReady: async ({ profile }) => {
        currentProfile = profile;
        wireEvents();
        await loadData();
        const params = new URLSearchParams(window.location.search);
        if (params.get('action') === 'new') {
            openProductModal(null);
        }
    }
});
