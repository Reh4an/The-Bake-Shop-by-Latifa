// Promotions Management Controller (Phase 6)
// Server-side validation, lifecycle automation (Draft/Scheduled/Active/Expired/Inactive/Archived),
// and safe promo-code previews.

import { initOwnerPage, showToast, showConfirmDialog } from '/owner/js/shell.js';
import { adminFetch } from '/owner/js/admin-api.js';
import { resolvePreviewUrl, isValidImagePath } from '/owner/js/image-adapter.js';
import { PERMISSIONS } from '/shared/permissions.js';
import { escapeHTML, formatINR, formatDateTime } from '/shared/utilities.js';

const TYPE_LABELS = {
    announcement: 'Announcement Only',
    percentage: 'Percentage Discount',
    fixed: 'Fixed Amount Discount',
    product: 'Product-Specific Discount',
    category: 'Category-Specific Discount'
};

const state = {
    search: '',
    status: 'all',
    promoType: 'all',
    sort: 'updated_desc',
    page: 1,
    pageSize: 20,
    promotions: [],
    summary: null,
    pagination: { page: 1, pageSize: 20, totalItems: 0, totalPages: 1 },
    categories: [],
    products: [],
    editingId: null
};

let searchTimer = null;

function statusBadgeClass(lifecycle) {
    switch (lifecycle) {
        case 'Active': return 'badge-completed';
        case 'Scheduled': return 'badge-confirmed';
        case 'Draft': return 'badge-preparing';
        case 'Expired': return 'badge-cancelled';
        case 'Inactive': return 'badge-neutral';
        case 'Archived': return 'badge-neutral';
        default: return 'badge-neutral';
    }
}

function toLocalDatetimeInput(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getPromotionsTemplate() {
    return `
        <div class="kpi-grid kpi-grid-orders">
            <div class="kpi-card kpi-compact" data-quick-status="all"><div class="kpi-top"><span class="kpi-label">Total</span><div class="kpi-icon"><i class="ph ph-tag"></i></div></div><div class="kpi-value" id="kpiPromoTotal">—</div></div>
            <div class="kpi-card kpi-compact" data-quick-status="Active"><div class="kpi-top"><span class="kpi-label">Active</span><div class="kpi-icon"><i class="ph ph-check-circle"></i></div></div><div class="kpi-value" id="kpiPromoActive">—</div></div>
            <div class="kpi-card kpi-compact" data-quick-status="Scheduled"><div class="kpi-top"><span class="kpi-label">Scheduled</span><div class="kpi-icon"><i class="ph ph-calendar-plus"></i></div></div><div class="kpi-value" id="kpiPromoScheduled">—</div></div>
            <div class="kpi-card kpi-compact" data-quick-status="Expired"><div class="kpi-top"><span class="kpi-label">Expired</span><div class="kpi-icon"><i class="ph ph-clock-countdown"></i></div></div><div class="kpi-value" id="kpiPromoExpired">—</div></div>
            <div class="kpi-card kpi-compact" data-quick-status="Draft"><div class="kpi-top"><span class="kpi-label">Drafts</span><div class="kpi-icon"><i class="ph ph-note-pencil"></i></div></div><div class="kpi-value" id="kpiPromoDraft">—</div></div>
        </div>

        <section class="panel-card">
            <div class="toolbar">
                <div class="toolbar-search">
                    <i class="ph ph-magnifying-glass"></i>
                    <input type="search" id="promoSearchInput" placeholder="Search name, heading or promo code...">
                </div>
                <div class="toolbar-filters">
                    <select id="promoStatusFilter">
                        <option value="all">All (excl. Archived)</option>
                        <option value="Active">Active</option>
                        <option value="Scheduled">Scheduled</option>
                        <option value="Expired">Expired</option>
                        <option value="Draft">Draft</option>
                        <option value="Inactive">Inactive</option>
                        <option value="Archived">Archived</option>
                    </select>
                    <select id="promoTypeFilter">
                        <option value="all">All Types</option>
                        <option value="announcement">Announcement Only</option>
                        <option value="percentage">Percentage</option>
                        <option value="fixed">Fixed Amount</option>
                        <option value="product">Product-Specific</option>
                        <option value="category">Category-Specific</option>
                    </select>
                    <select id="promoSortSelect">
                        <option value="updated_desc">Recently Updated</option>
                        <option value="start_asc">Start Date (Earliest)</option>
                        <option value="start_desc">Start Date (Latest)</option>
                        <option value="end_asc">Ending Soon</option>
                    </select>
                    <select id="promoPageSize">
                        <option value="10">10 / page</option>
                        <option value="20" selected>20 / page</option>
                        <option value="50">50 / page</option>
                    </select>
                    <button type="button" class="btn-outline" id="clearPromoFiltersBtn">Clear</button>
                    <button type="button" class="btn-danger-sm" id="clearAllPromosBtn" style="display:none;"><i class="ph ph-trash"></i> Clear All</button>
                    <button type="button" class="btn-primary-sm" id="addPromoBtn"><i class="ph ph-plus"></i> New Promotion</button>
                </div>
            </div>

            <div class="table-scroll" id="promosTableWrap">
                <div class="table-loading"><span class="spinner"></span><span>Loading promotions...</span></div>
            </div>

            <div class="pagination-bar" id="promosPagination" style="display:none;">
                <span id="promosPaginationInfo">Page 1 of 1</span>
                <div class="pagination-controls">
                    <button type="button" class="btn-outline" id="promosPrevBtn">Previous</button>
                    <button type="button" class="btn-outline" id="promosNextBtn">Next</button>
                </div>
            </div>
        </section>

        <!-- Promotion Create / Edit Modal -->
        <div class="modal-backdrop" id="promoModalBackdrop" role="dialog" aria-modal="true" aria-labelledby="promoModalTitle">
            <div class="modal-dialog modal-lg">
                <div class="modal-header">
                    <h2 id="promoModalTitle">Create Promotion</h2>
                    <button type="button" class="btn-icon" id="closePromoModalBtn" aria-label="Close"><i class="ph ph-x"></i></button>
                </div>
                <form id="promoForm" novalidate>
                    <div class="modal-body">
                        <div class="form-grid-2">
                            <div class="form-field-plain">
                                <label for="prName">Promotion Name (Internal) *</label>
                                <input type="text" id="prName" maxlength="120" required placeholder="e.g., Festive 10% Off">
                            </div>
                            <div class="form-field-plain">
                                <label for="prType">Promotion Type *</label>
                                <select id="prType">
                                    <option value="announcement">Announcement Only (No Discount)</option>
                                    <option value="percentage">Percentage Discount (%)</option>
                                    <option value="fixed">Fixed Amount Discount (₹)</option>
                                    <option value="product">Product-Specific Discount</option>
                                    <option value="category">Category-Specific Discount</option>
                                </select>
                            </div>
                        </div>

                        <div class="form-grid-2">
                            <div class="form-field-plain">
                                <label for="prHeading">Public Promotional Heading *</label>
                                <input type="text" id="prHeading" maxlength="140" required placeholder="e.g., 10% Off All Celebration Cakes">
                            </div>
                            <div class="form-field-plain">
                                <label for="prInternalDesc">Internal Description (Admin Only)</label>
                                <input type="text" id="prInternalDesc" maxlength="500" placeholder="Campaign notes...">
                            </div>
                        </div>

                        <div class="form-field-plain">
                            <label for="prPublicDesc">Public Description</label>
                            <textarea id="prPublicDesc" rows="2" maxlength="600" placeholder="Shown on promotional banner or menu section..."></textarea>
                        </div>

                        <div id="prDiscountFields" style="display:none;">
                            <div class="form-grid-2">
                                <div class="form-field-plain" id="prSubTypeWrap" style="display:none;">
                                    <label for="prDiscountSubType">Discount Calculation</label>
                                    <select id="prDiscountSubType">
                                        <option value="percentage">Percentage (%)</option>
                                        <option value="fixed">Fixed Amount (₹)</option>
                                    </select>
                                </div>
                                <div class="form-field-plain">
                                    <label for="prCode">Promo Code *</label>
                                    <input type="text" id="prCode" maxlength="32" placeholder="e.g., SWEET10" style="text-transform:uppercase;">
                                </div>
                                <div class="form-field-plain">
                                    <label for="prDiscountValue">Discount Value *</label>
                                    <input type="number" id="prDiscountValue" min="1" step="1" placeholder="e.g., 10">
                                </div>
                            </div>
                            <div class="form-grid-2">
                                <div class="form-field-plain">
                                    <label for="prMinOrder">Minimum Order Amount (₹)</label>
                                    <input type="number" id="prMinOrder" min="0" step="1" value="0">
                                </div>
                                <div class="form-field-plain">
                                    <label for="prMaxDiscount">Max Discount Cap (₹, optional)</label>
                                    <input type="number" id="prMaxDiscount" min="0" step="1" placeholder="No cap">
                                </div>
                            </div>
                            <div class="form-grid-2">
                                <div class="form-field-plain">
                                    <label for="prUsageLimit">Global Usage Limit (optional)</label>
                                    <input type="number" id="prUsageLimit" min="1" step="1" placeholder="Unlimited">
                                    <span class="field-hint">Total redemptions allowed across all customers.</span>
                                </div>
                                <div class="form-field-plain">
                                    <label for="prPerCustomerLimit">Max Uses Per Customer (phone)</label>
                                    <input type="number" id="prPerCustomerLimit" min="1" step="1" placeholder="Unlimited (e.g., 1)">
                                    <span class="field-hint">Enforced atomically per normalized phone number.</span>
                                </div>
                            </div>
                            <div class="display-checks-row" style="margin-bottom:0.85rem;">
                                <label class="check-inline"><input type="checkbox" id="prFirstOrderOnly"> <strong>First-Order Only</strong> (no prior non-cancelled orders)</label>
                                <label class="check-inline"><input type="checkbox" id="prReleaseOnCancel" checked> Restore promo if order is cancelled</label>
                            </div>
                            <div class="field-hint" style="margin-bottom:0.85rem;">Note: Guest checkout checks normalized phone numbers (without SMS OTP verification).</div>
                        </div>

                        <div class="form-field-plain" id="prCategoriesWrap" style="display:none;">
                            <label>Applicable Categories *</label>
                            <div class="checkbox-picker-grid" id="prCategoriesList"></div>
                        </div>

                        <div class="form-field-plain" id="prProductsWrap" style="display:none;">
                            <label>Applicable Products *</label>
                            <div class="checkbox-picker-grid checkbox-picker-tall" id="prProductsList"></div>
                        </div>

                        <div class="form-grid-2">
                            <div class="form-field-plain">
                                <label for="prStart">Start Date &amp; Time *</label>
                                <input type="datetime-local" id="prStart" required>
                            </div>
                            <div class="form-field-plain">
                                <label for="prEnd">End Date &amp; Time *</label>
                                <input type="datetime-local" id="prEnd" required>
                            </div>
                        </div>

                        <div class="form-field-plain">
                            <label for="prBannerUrl">Optional Banner Image (assets/... or https://)</label>
                            <input type="text" id="prBannerUrl" maxlength="500" placeholder="Optional banner image path">
                        </div>

                        <div class="form-field-plain">
                            <label>Display Locations</label>
                            <div class="display-checks-row">
                                <label class="check-inline"><input type="checkbox" id="prShowAnnouncement"> Announcement Bar</label>
                                <label class="check-inline"><input type="checkbox" id="prShowHome" checked> Homepage Banner</label>
                                <label class="check-inline"><input type="checkbox" id="prShowMenu" checked> Menu Page Banner</label>
                            </div>
                        </div>

                        <div class="preview-panel">
                            <div class="preview-panel-head">
                                <strong><i class="ph ph-eye"></i> Promotion Preview</strong>
                                <span class="status-pill badge-preparing">Simplified Preview</span>
                            </div>
                            <div id="prPreviewBox" class="preview-card-bakery"></div>
                        </div>
                    </div>
                    <div class="modal-footer" style="flex-wrap:wrap; justify-content:space-between;">
                        <button type="button" class="btn-outline" id="cancelPromoModalBtn">Cancel</button>
                        <div style="display:flex; gap:0.5rem;">
                            <button type="button" class="btn-outline" id="savePromoDraftBtn">Save as Draft</button>
                            <button type="submit" class="btn-primary-sm" id="publishPromoBtn"><i class="ph ph-paper-plane-tilt"></i> Save &amp; Activate</button>
                        </div>
                    </div>
                </form>
            </div>
        </div>
    `;
}

function updatePromoConditionalUI() {
    const type = document.getElementById('prType').value;
    document.getElementById('prDiscountFields').style.display = type === 'announcement' ? 'none' : 'block';
    document.getElementById('prSubTypeWrap').style.display = (type === 'product' || type === 'category') ? 'block' : 'none';
    document.getElementById('prCategoriesWrap').style.display = type === 'category' ? 'block' : 'none';
    document.getElementById('prProductsWrap').style.display = type === 'product' ? 'block' : 'none';
    updatePromoPreview();
}

function updatePromoPreview() {
    const box = document.getElementById('prPreviewBox');
    if (!box) return;
    const heading = document.getElementById('prHeading')?.value || 'Promotion Heading';
    const desc = document.getElementById('prPublicDesc')?.value || '';
    const code = (document.getElementById('prCode')?.value || '').toUpperCase();
    const banner = document.getElementById('prBannerUrl')?.value || '';
    const type = document.getElementById('prType')?.value || 'announcement';

    const imgHTML = banner && isValidImagePath(banner)
        ? `<img class="preview-bakery-img" src="${escapeHTML(resolvePreviewUrl(banner))}" alt="Banner" onerror="this.style.display='none'">`
        : '';

    box.innerHTML = `
        ${imgHTML}
        <div class="preview-bakery-text">
            <h4>${escapeHTML(heading)}</h4>
            ${desc ? `<p>${escapeHTML(desc)}</p>` : ''}
            ${type !== 'announcement' && code ? `<span class="preview-bakery-cta">Use Code: ${escapeHTML(code)}</span>` : ''}
        </div>
    `;
}

function populatePickers(selectedCats = [], selectedProds = []) {
    const catBox = document.getElementById('prCategoriesList');
    const prodBox = document.getElementById('prProductsList');
    if (catBox) {
        catBox.innerHTML = state.categories.map(c => `
            <label class="check-inline">
                <input type="checkbox" name="prCatPick" value="${escapeHTML(c.id)}" ${selectedCats.includes(c.id) ? 'checked' : ''}>
                ${escapeHTML(c.name)}
            </label>
        `).join('');
    }
    if (prodBox) {
        prodBox.innerHTML = state.products.map(p => `
            <label class="check-inline">
                <input type="checkbox" name="prProdPick" value="${escapeHTML(p.id)}" ${selectedProds.includes(p.id) ? 'checked' : ''}>
                <span>${escapeHTML(p.name)} <small style="color:var(--text-muted);">(${escapeHTML(p.categoryName)})</small></span>
            </label>
        `).join('');
    }
}

function openPromoModal(promo = null) {
    state.editingId = promo ? promo.id : null;
    document.getElementById('promoModalTitle').textContent = promo ? `Edit Promotion — ${promo.name}` : 'Create Promotion';

    const now = new Date();
    const nextWeek = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

    document.getElementById('prName').value = promo ? promo.name : '';
    document.getElementById('prType').value = promo ? promo.promoType : 'announcement';
    document.getElementById('prHeading').value = promo ? promo.publicHeading : '';
    document.getElementById('prInternalDesc').value = promo ? promo.internalDescription : '';
    document.getElementById('prPublicDesc').value = promo ? promo.publicDescription : '';
    document.getElementById('prDiscountSubType').value = promo?.discountType === 'fixed' ? 'fixed' : 'percentage';
    document.getElementById('prCode').value = promo ? promo.code : '';
    document.getElementById('prDiscountValue').value = promo && promo.discountValue > 0 ? promo.discountValue : '';
    document.getElementById('prMinOrder').value = promo ? promo.minOrderAmount : 0;
    document.getElementById('prMaxDiscount').value = promo && promo.maxDiscountAmount !== null ? promo.maxDiscountAmount : '';
    document.getElementById('prUsageLimit').value = promo && promo.usageLimit !== null ? promo.usageLimit : '';
    document.getElementById('prPerCustomerLimit').value = promo && promo.perCustomerLimit !== null ? promo.perCustomerLimit : '';
    document.getElementById('prFirstOrderOnly').checked = promo ? promo.firstOrderOnly === true : false;
    document.getElementById('prReleaseOnCancel').checked = promo ? promo.releaseOnCancel !== false : true;
    document.getElementById('prStart').value = promo ? toLocalDatetimeInput(promo.startAt) : toLocalDatetimeInput(now.toISOString());
    document.getElementById('prEnd').value = promo ? toLocalDatetimeInput(promo.endAt) : toLocalDatetimeInput(nextWeek.toISOString());
    document.getElementById('prBannerUrl').value = promo ? promo.bannerUrl : '';
    document.getElementById('prShowAnnouncement').checked = promo ? promo.showAnnouncementBar : false;
    document.getElementById('prShowHome').checked = promo ? promo.displayOnHomepage : true;
    document.getElementById('prShowMenu').checked = promo ? promo.displayOnMenu : true;

    populatePickers(promo?.applicableCategoryIds || [], promo?.applicableProductIds || []);
    updatePromoConditionalUI();
    document.getElementById('promoModalBackdrop').classList.add('open');
}

function closePromoModal() {
    document.getElementById('promoModalBackdrop')?.classList.remove('open');
    state.editingId = null;
}

async function savePromotion(mode) {
    const startRaw = document.getElementById('prStart').value;
    const endRaw = document.getElementById('prEnd').value;
    const payload = {
        id: state.editingId || undefined,
        mode,
        name: document.getElementById('prName').value.trim(),
        promoType: document.getElementById('prType').value,
        discountType: document.getElementById('prDiscountSubType').value,
        discountValue: Number(document.getElementById('prDiscountValue').value || 0),
        code: document.getElementById('prCode').value.trim(),
        publicHeading: document.getElementById('prHeading').value.trim(),
        internalDescription: document.getElementById('prInternalDesc').value.trim(),
        publicDescription: document.getElementById('prPublicDesc').value.trim(),
        minOrderAmount: document.getElementById('prMinOrder').value,
        maxDiscountAmount: document.getElementById('prMaxDiscount').value,
        usageLimit: document.getElementById('prUsageLimit').value,
        perCustomerLimit: document.getElementById('prPerCustomerLimit').value,
        firstOrderOnly: document.getElementById('prFirstOrderOnly').checked,
        releaseOnCancel: document.getElementById('prReleaseOnCancel').checked,
        applicableCategoryIds: [...document.querySelectorAll('input[name="prCatPick"]:checked')].map(el => el.value),
        applicableProductIds: [...document.querySelectorAll('input[name="prProdPick"]:checked')].map(el => el.value),
        startAt: startRaw ? new Date(startRaw).toISOString() : '',
        endAt: endRaw ? new Date(endRaw).toISOString() : '',
        bannerUrl: document.getElementById('prBannerUrl').value.trim(),
        showAnnouncementBar: document.getElementById('prShowAnnouncement').checked,
        displayOnHomepage: document.getElementById('prShowHome').checked,
        displayOnMenu: document.getElementById('prShowMenu').checked
    };

    try {
        await adminFetch('/api/admin/save-promotion', { method: 'POST', body: payload });
        showToast(mode === 'publish' ? 'Promotion saved & activated.' : 'Promotion saved as draft.');
        closePromoModal();
        await fetchPromotions();
    } catch (err) {
        showToast(err.message || 'Could not save promotion.', 'error');
    }
}

async function runLifecycleAction(promo, action) {
    const labelMap = {
        activate: `Activate "${promo.name}"?`,
        deactivate: `Deactivate "${promo.name}"?`,
        archive: `Archive "${promo.name}"?`,
        restore: `Restore "${promo.name}" as Draft?`
    };
    const confirmed = await showConfirmDialog({
        title: labelMap[action] || 'Confirm action',
        message: action === 'archive'
            ? 'Archived promotions stop displaying publicly and are preserved in history.'
            : action === 'deactivate'
                ? 'Customers will immediately stop seeing or redeeming this promotion.'
                : 'This promotion will follow its configured start/end dates.',
        confirmLabel: action.charAt(0).toUpperCase() + action.slice(1),
        danger: action === 'archive' || action === 'deactivate'
    });
    if (!confirmed) return;

    try {
        await adminFetch('/api/admin/promotion-action', { method: 'POST', body: { id: promo.id, action } });
        showToast(`Promotion ${action}d.`);
        await fetchPromotions();
    } catch (err) {
        showToast(err.message || 'Could not update promotion.', 'error');
    }
}

function renderSummary(s) {
    if (!s) return;
    document.getElementById('kpiPromoTotal').textContent = String(s.total ?? 0);
    document.getElementById('kpiPromoActive').textContent = String(s.active ?? 0);
    document.getElementById('kpiPromoScheduled').textContent = String(s.scheduled ?? 0);
    document.getElementById('kpiPromoExpired').textContent = String(s.expired ?? 0);
    document.getElementById('kpiPromoDraft').textContent = String(s.draft ?? 0);
}

function renderTable() {
    const wrap = document.getElementById('promosTableWrap');
    const pagBar = document.getElementById('promosPagination');
    if (state.promotions.length === 0) {
        wrap.innerHTML = `
            <div class="empty-state">
                <i class="ph ph-tag"></i>
                <h3>No promotions found.</h3>
                <p>Create an announcement or server-validated discount campaign to promote seasonal bakes.</p>
            </div>
        `;
        pagBar.style.display = 'none';
        return;
    }

    const rows = state.promotions.map(p => {
        const discountLabel = p.promoType === 'announcement'
            ? '—'
            : (p.discountType === 'percentage' ? `${p.discountValue}% off` : `${formatINR(p.discountValue)} off`);
        const isArchived = p.lifecycleStatus === 'Archived';
        return `
            <tr>
                <td>
                    <strong style="display:block;">${escapeHTML(p.name)}</strong>
                    <span class="cell-sub">${escapeHTML(p.publicHeading)}</span>
                </td>
                <td>
                    <span class="cat-pill">${escapeHTML(TYPE_LABELS[p.promoType] || p.promoType)}</span>
                    <span class="cell-sub" style="display:block;">${escapeHTML(discountLabel)}</span>
                </td>
                <td>
                    ${p.code ? `<code class="promo-code-chip">${escapeHTML(p.code)}</code>` : '<span class="cell-sub">—</span>'}
                    ${p.usageLimit ? `<span class="cell-sub" style="display:block;">${p.usageCount}/${p.usageLimit} used</span>` : (p.usageCount ? `<span class="cell-sub" style="display:block;">${p.usageCount} used</span>` : '')}
                    ${p.firstOrderOnly ? '<span class="moq-mini-pill" style="margin-top:2px;">1st Order</span>' : ''}
                    ${!p.firstOrderOnly && p.perCustomerLimit ? `<span class="cell-sub" style="display:block;">${p.perCustomerLimit}/customer</span>` : ''}
                </td>
                <td style="font-size:0.78rem; white-space:nowrap;">
                    <div>${escapeHTML(formatDateTime(p.startAt))}</div>
                    <div class="cell-sub">to ${escapeHTML(formatDateTime(p.endAt))}</div>
                </td>
                <td><span class="status-pill ${statusBadgeClass(p.lifecycleStatus)}">${escapeHTML(p.lifecycleStatus)}</span></td>
                <td style="font-size:0.78rem; color:var(--text-muted); white-space:nowrap;">${escapeHTML(formatDateTime(p.updatedAt))}</td>
                <td style="text-align:right; white-space:nowrap;">
                    <div class="actions-cell">
                        <button type="button" class="btn-icon" data-action="edit" data-id="${escapeHTML(p.id)}" title="Edit"><i class="ph ph-pencil-simple"></i></button>
                        ${isArchived
                            ? `<button type="button" class="btn-icon" data-action="restore" data-id="${escapeHTML(p.id)}" title="Restore"><i class="ph ph-arrow-counter-clockwise"></i></button>`
                            : (p.isActive && !p.isDraft
                                ? `<button type="button" class="btn-icon" data-action="deactivate" data-id="${escapeHTML(p.id)}" title="Deactivate"><i class="ph ph-pause-circle"></i></button>`
                                : `<button type="button" class="btn-icon" data-action="activate" data-id="${escapeHTML(p.id)}" title="Activate"><i class="ph ph-play-circle"></i></button>`
                              )
                        }
                        ${!isArchived ? `<button type="button" class="btn-icon danger" data-action="archive" data-id="${escapeHTML(p.id)}" title="Archive"><i class="ph ph-archive"></i></button>` : ''}
                        ${state.actorRole === 'owner' ? `<button type="button" class="btn-icon danger" data-action="delete" data-id="${escapeHTML(p.id)}" title="Delete Permanently"><i class="ph ph-trash"></i></button>` : ''}
                    </div>
                </td>
            </tr>
        `;
    }).join('');

    wrap.innerHTML = `
        <table class="data-table">
            <thead>
                <tr><th>Promotion</th><th>Type</th><th>Code</th><th>Schedule</th><th>Status</th><th>Updated</th><th style="text-align:right;">Actions</th></tr>
            </thead>
            <tbody>${rows}</tbody>
        </table>
    `;

    const pg = state.pagination;
    pagBar.style.display = pg.totalItems > pg.pageSize || pg.totalPages > 1 ? 'flex' : 'none';
    document.getElementById('promosPaginationInfo').textContent = `Showing ${state.promotions.length} of ${pg.totalItems} (Page ${pg.page} of ${pg.totalPages})`;
    document.getElementById('promosPrevBtn').disabled = pg.page <= 1;
    document.getElementById('promosNextBtn').disabled = pg.page >= pg.totalPages;

    wrap.querySelectorAll('[data-action]').forEach(btn => {
        btn.addEventListener('click', () => {
            const p = state.promotions.find(x => x.id === btn.dataset.id);
            if (!p) return;
            if (btn.dataset.action === 'edit') openPromoModal(p);
            else if (btn.dataset.action === 'delete') deleteSinglePromotion(p);
            else runLifecycleAction(p, btn.dataset.action);
        });
    });
}

async function fetchPromotions(includeMeta = false) {
    const params = new URLSearchParams({
        page: String(state.page),
        pageSize: String(state.pageSize),
        sort: state.sort
    });
    if (state.search) params.set('search', state.search);
    if (state.status !== 'all') params.set('status', state.status);
    if (state.promoType !== 'all') params.set('promoType', state.promoType);
    if (includeMeta) params.set('includeMeta', '1');

    try {
        const data = await adminFetch(`/api/admin/list-promotions?${params.toString()}`);
        state.promotions = data.promotions || [];
        state.summary = data.summary || null;
        state.pagination = data.pagination || state.pagination;
        if (data.categories) state.categories = data.categories;
        if (data.products) state.products = data.products;
        renderSummary(state.summary);
        renderTable();
        const clearAllBtn = document.getElementById('clearAllPromosBtn');
        if (clearAllBtn) {
            const isOwner = state.actorRole === 'owner';
            clearAllBtn.style.display = isOwner ? 'inline-flex' : 'none';
            clearAllBtn.disabled = !state.summary || (state.summary.total || 0) === 0;
        }
    } catch (err) {
        document.getElementById('promosTableWrap').innerHTML = `<div class="empty-state"><i class="ph ph-warning-circle"></i><h3>Unable to load promotions</h3><p>${escapeHTML(err.message)}</p></div>`;
    }
}

function wireEvents() {
    document.querySelectorAll('[data-quick-status]').forEach(card => {
        card.style.cursor = 'pointer';
        card.addEventListener('click', () => {
            state.status = card.dataset.quickStatus;
            state.page = 1;
            document.getElementById('promoStatusFilter').value = state.status;
            fetchPromotions();
        });
    });
    document.getElementById('promoSearchInput')?.addEventListener('input', e => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => { state.search = e.target.value.trim(); state.page = 1; fetchPromotions(); }, 250);
    });
    document.getElementById('promoStatusFilter')?.addEventListener('change', e => { state.status = e.target.value; state.page = 1; fetchPromotions(); });
    document.getElementById('promoTypeFilter')?.addEventListener('change', e => { state.promoType = e.target.value; state.page = 1; fetchPromotions(); });
    document.getElementById('promoSortSelect')?.addEventListener('change', e => { state.sort = e.target.value; state.page = 1; fetchPromotions(); });
    document.getElementById('promoPageSize')?.addEventListener('change', e => { state.pageSize = Number(e.target.value) || 20; state.page = 1; fetchPromotions(); });
    document.getElementById('clearPromoFiltersBtn')?.addEventListener('click', () => {
        state.search = ''; state.status = 'all'; state.promoType = 'all'; state.sort = 'updated_desc'; state.page = 1;
        document.getElementById('promoSearchInput').value = '';
        document.getElementById('promoStatusFilter').value = 'all';
        document.getElementById('promoTypeFilter').value = 'all';
        document.getElementById('promoSortSelect').value = 'updated_desc';
        fetchPromotions();
    });
    document.getElementById('addPromoBtn')?.addEventListener('click', () => openPromoModal(null));
    document.getElementById('clearAllPromosBtn')?.addEventListener('click', clearAllPromotions);
    document.getElementById('closePromoModalBtn')?.addEventListener('click', closePromoModal);
    document.getElementById('cancelPromoModalBtn')?.addEventListener('click', closePromoModal);
    document.getElementById('promoModalBackdrop')?.addEventListener('click', e => { if (e.target.id === 'promoModalBackdrop') closePromoModal(); });
    document.getElementById('prType')?.addEventListener('change', updatePromoConditionalUI);
    ['prHeading', 'prPublicDesc', 'prCode', 'prBannerUrl'].forEach(id => {
        document.getElementById(id)?.addEventListener('input', updatePromoPreview);
    });
    document.getElementById('savePromoDraftBtn')?.addEventListener('click', () => savePromotion('draft'));
    document.getElementById('promoForm')?.addEventListener('submit', e => { e.preventDefault(); savePromotion('publish'); });
    document.getElementById('promosPrevBtn')?.addEventListener('click', () => { if (state.page > 1) { state.page--; fetchPromotions(); } });
    document.getElementById('promosNextBtn')?.addEventListener('click', () => { if (state.page < state.pagination.totalPages) { state.page++; fetchPromotions(); } });
}

async function deleteSinglePromotion(promo) {
    const ok = await showConfirmDialog({
        title: `Delete "${promo.name}" Permanently?`,
        message: `This will completely remove "${promo.name}"${promo.code ? ` (code: ${promo.code})` : ''} from Firestore. It cannot be undone.`,
        confirmLabel: 'Yes, Delete Permanently',
        danger: true
    });
    if (!ok) return;

    try {
        await adminFetch('/api/admin/delete-promotion', {
            method: 'POST',
            body: { mode: 'single', id: promo.id }
        });
        showToast(`Deleted promotion "${promo.name}".`);
        await fetchPromotions();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function clearAllPromotions() {
    const total = state.summary?.total || 0;
    if (total === 0) return;
    const ok = await showConfirmDialog({
        title: `Clear All ${total} Promotion${total === 1 ? '' : 's'}?`,
        message: `This will permanently delete ALL ${total} promotion(s) — active, scheduled, draft, expired, and archived — from your website and dashboard. This cannot be undone.`,
        confirmLabel: 'Yes, Clear All Promotions',
        danger: true
    });
    if (!ok) return;

    const btn = document.getElementById('clearAllPromosBtn');
    if (btn) btn.disabled = true;
    try {
        const res = await adminFetch('/api/admin/delete-promotion', {
            method: 'POST',
            body: { mode: 'all', confirmText: 'DELETE ALL PROMOTIONS' }
        });
        showToast(`Cleared ${res.deletedCount} promotion(s).`);
        state.page = 1;
        await fetchPromotions();
    } catch (err) {
        showToast(err.message, 'error');
        if (btn) btn.disabled = false;
    }
}

initOwnerPage({
    activePageId: 'promotions',
    pageTitle: 'Promotions',
    pageSubtitle: 'Announcements, scheduled offers & server-validated discount codes',
    requiredPermission: PERMISSIONS.MANAGE_PROMOTIONS,
    getContentHTML: getPromotionsTemplate,
    onReady: async ({ profile }) => {
        state.actorRole = profile?.role || '';
        wireEvents();
        await fetchPromotions(true);
    }
});
