// Full Firestore Categories Management Module (Phase 3)
// Safely counts products per category and prevents deleting categories with assigned products.

import {
    collection,
    doc,
    getDocs,
    setDoc,
    updateDoc,
    deleteDoc,
    serverTimestamp
} from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js';
import { ensureFirebase } from '/shared/firebase-client.js';
import { PERMISSIONS } from '/shared/permissions.js';
import { escapeHTML, formatDateTime } from '/shared/utilities.js';
import { initOwnerPage, showToast, showConfirmDialog } from '/owner/js/shell.js';
import { logAuditAction } from '/owner/js/audit.js';
import { isValidImagePath, resolvePreviewUrl, normalizeStoredImagePath } from '/owner/js/image-adapter.js';

let currentProfile = null;
let allCategories = [];
let allProducts = [];
let editingCategoryId = null;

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
                    <input type="text" id="categorySearchInput" placeholder="Search categories...">
                </div>
            </div>
            <button type="button" class="btn-primary-sm" id="addCategoryBtn">
                <i class="ph ph-plus"></i> Add Category
            </button>
        </div>

        <section class="panel-card">
            <div class="results-bar">
                <span id="categoryResultsSummary">Loading categories...</span>
                <span style="color:var(--text-muted);">Categories with assigned products cannot be deleted.</span>
            </div>
            <div class="table-scroll" id="categoriesTableWrap">
                <div class="table-loading">
                    <span class="spinner"></span>
                    <span>Loading categories from Firestore...</span>
                </div>
            </div>
        </section>

        <!-- Category Add/Edit Modal -->
        <div class="modal-backdrop" id="categoryModalBackdrop" role="dialog" aria-modal="true" aria-labelledby="categoryModalTitle">
            <div class="modal-dialog modal-sm" style="max-width:540px;">
                <div class="modal-header">
                    <h2 id="categoryModalTitle">Add Category</h2>
                    <button type="button" class="btn-icon" id="closeCategoryModalBtn" aria-label="Close"><i class="ph ph-x"></i></button>
                </div>
                <form id="categoryForm" novalidate>
                    <div class="modal-body">
                        <div class="alert alert-error" id="categoryFormAlert" role="alert">
                            <i class="ph ph-warning-circle"></i>
                            <span id="categoryFormAlertText"></span>
                        </div>

                        <div class="form-grid-2">
                            <div class="form-field-plain">
                                <label for="catName">Category Name *</label>
                                <input type="text" id="catName" maxlength="100" required placeholder="e.g., Seasonal Specials">
                            </div>
                            <div class="form-field-plain">
                                <label for="catSlug">Unique Slug *</label>
                                <input type="text" id="catSlug" maxlength="120" required placeholder="e.g., seasonal-specials">
                            </div>
                        </div>

                        <div class="form-field-plain">
                            <label for="catDescription">Description</label>
                            <textarea id="catDescription" maxlength="600" placeholder="Short description of this category..."></textarea>
                        </div>

                        <div class="form-grid-2">
                            <div class="form-field-plain">
                                <label for="catSortOrder">Display Order</label>
                                <input type="number" id="catSortOrder" min="0" max="100000" step="10" value="10">
                            </div>
                            <div class="form-field-plain">
                                <label for="catDefaultMoq">Default MOQ (optional)</label>
                                <input type="number" id="catDefaultMoq" min="1" max="1000" step="1" placeholder="Leave blank for 1">
                            </div>
                        </div>

                        <div class="form-field-plain">
                            <label for="catImage">Image Asset Path or URL</label>
                            <div class="image-input-row">
                                <div class="image-preview-box" id="catImagePreviewBox">
                                    <i class="ph ph-image"></i>
                                </div>
                                <div style="flex:1;">
                                    <input type="text" id="catImage" maxlength="500" placeholder="assets/example.jpg or https://...">
                                </div>
                            </div>
                        </div>

                        <div class="toggles-row">
                            <label class="toggle-label">
                                <input type="checkbox" id="catActive" checked> Active (visible in storefront menu)
                            </label>
                        </div>
                    </div>

                    <div class="modal-footer">
                        <button type="button" class="btn-outline" id="cancelCategoryModalBtn">Cancel</button>
                        <button type="submit" class="btn-primary-sm" id="saveCategoryBtn">
                            <i class="ph ph-floppy-disk"></i> Save Category
                        </button>
                    </div>
                </form>
            </div>
        </div>
    `;
}

function getProductCountForCategory(categoryId) {
    return allProducts.filter(p => p.categoryId === categoryId).length;
}

function renderCategoriesTable() {
    const wrap = document.getElementById('categoriesTableWrap');
    const summaryEl = document.getElementById('categoryResultsSummary');
    const search = (document.getElementById('categorySearchInput')?.value || '').trim().toLowerCase();

    const filtered = [...allCategories]
        .filter(c => {
            if (!search) return true;
            return `${c.name} ${c.slug} ${c.description || ''}`.toLowerCase().includes(search);
        })
        .sort((a, b) => Number(a.sortOrder ?? 9999) - Number(b.sortOrder ?? 9999));

    summaryEl.textContent = `${filtered.length} of ${allCategories.length} categor${allCategories.length === 1 ? 'y' : 'ies'}`;

    if (filtered.length === 0) {
        wrap.innerHTML = `
            <div class="empty-state">
                <i class="ph ph-folders"></i>
                <h3>No matching categories</h3>
                <p>Try clearing your search filter.</p>
            </div>
        `;
        return;
    }

    const rows = filtered.map(c => {
        const count = getProductCountForCategory(c.id);
        const imgUrl = resolvePreviewUrl(c.image || c.imageUrl || '');
        const statusPill = c.isActive === true
            ? '<span class="status-pill status-available"><i class="ph ph-check-circle"></i> Active</span>'
            : '<span class="status-pill status-archived"><i class="ph ph-eye-slash"></i> Hidden</span>';

        return `
            <tr>
                <td>
                    <div class="product-cell">
                        <img class="thumb-img" src="${escapeHTML(imgUrl)}" alt="${escapeHTML(c.name)}" onerror="this.style.visibility='hidden'">
                        <div class="product-cell-meta">
                            <strong>${escapeHTML(c.name)}</strong>
                            <span>${escapeHTML(c.id)} • ${escapeHTML(c.slug || '')}</span>
                        </div>
                    </div>
                </td>
                <td style="max-width:260px; color:var(--text-secondary); font-size:0.82rem;">
                    ${escapeHTML(c.description || '—')}
                </td>
                <td style="font-weight:600; text-align:center;">${count}</td>
                <td style="text-align:center;">${Number(c.sortOrder ?? 0)}</td>
                <td>
                    <button type="button" class="quick-toggle-btn" data-action="toggle-active" data-id="${escapeHTML(c.id)}" title="Click to toggle visibility">
                        ${statusPill}
                    </button>
                </td>
                <td style="color:var(--text-muted); font-size:0.8rem; white-space:nowrap;">
                    ${escapeHTML(formatDateTime(c.updatedAt))}
                </td>
                <td>
                    <div class="actions-cell">
                        <button type="button" class="btn-icon" data-action="edit" data-id="${escapeHTML(c.id)}" title="Edit category">
                            <i class="ph ph-pencil-simple"></i>
                        </button>
                        <button type="button" class="btn-icon danger" data-action="delete" data-id="${escapeHTML(c.id)}" title="${count > 0 ? 'Reassign products before deleting' : 'Delete category'}">
                            <i class="ph ph-trash"></i>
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
                    <th>Category</th>
                    <th>Description</th>
                    <th style="text-align:center;">Products</th>
                    <th style="text-align:center;">Order</th>
                    <th>Visibility</th>
                    <th>Last Updated</th>
                    <th style="text-align:right;">Actions</th>
                </tr>
            </thead>
            <tbody>${rows}</tbody>
        </table>
    `;

    wrap.querySelectorAll('[data-action]').forEach(btn => {
        btn.addEventListener('click', async () => {
            const action = btn.dataset.action;
            const cat = allCategories.find(x => x.id === btn.dataset.id);
            if (!cat) return;
            if (action === 'edit') openCategoryModal(cat);
            if (action === 'toggle-active') await handleToggleActive(cat);
            if (action === 'delete') await handleDeleteCategory(cat);
        });
    });
}

function updateImagePreview() {
    const val = document.getElementById('catImage')?.value || '';
    const box = document.getElementById('catImagePreviewBox');
    if (!box) return;
    if (!val.trim() || !isValidImagePath(val)) {
        box.innerHTML = '<i class="ph ph-image"></i>';
        return;
    }
    const url = resolvePreviewUrl(val);
    box.innerHTML = `<img src="${escapeHTML(url)}" alt="Preview" onerror="this.parentElement.innerHTML='<i class=\\'ph ph-warning\\'></i>'">`;
}

function showFormError(msg) {
    document.getElementById('categoryFormAlert')?.classList.add('show');
    document.getElementById('categoryFormAlertText').textContent = msg;
}

function clearFormError() {
    document.getElementById('categoryFormAlert')?.classList.remove('show');
}

function openCategoryModal(category = null) {
    clearFormError();
    editingCategoryId = category ? category.id : null;

    document.getElementById('categoryModalTitle').textContent = category ? `Edit Category — ${category.name}` : 'Add Category';
    document.getElementById('catName').value = category ? category.name : '';
    document.getElementById('catSlug').value = category ? (category.slug || '') : '';
    document.getElementById('catSlug').dataset.auto = category ? 'false' : 'true';
    document.getElementById('catDescription').value = category ? (category.description || '') : '';
    document.getElementById('catSortOrder').value = category
        ? Number(category.sortOrder ?? 10)
        : (Math.max(0, ...allCategories.map(x => Number(x.sortOrder) || 0)) + 10);
    document.getElementById('catDefaultMoq').value = category && category.defaultMoq ? Number(category.defaultMoq) : '';
    document.getElementById('catImage').value = category ? (category.image || category.imageUrl || '') : '';
    document.getElementById('catActive').checked = category ? category.isActive !== false : true;

    updateImagePreview();
    document.getElementById('categoryModalBackdrop').classList.add('open');
}

function closeCategoryModal() {
    document.getElementById('categoryModalBackdrop').classList.remove('open');
    editingCategoryId = null;
}

async function handleSaveCategory(e) {
    e.preventDefault();
    clearFormError();

    const name = document.getElementById('catName').value.trim();
    const slug = slugify(document.getElementById('catSlug').value);
    const description = document.getElementById('catDescription').value.trim();
    const sortOrder = Number(document.getElementById('catSortOrder').value || 0);
    const rawMoq = document.getElementById('catDefaultMoq').value.trim();
    const rawImage = document.getElementById('catImage').value.trim();
    const isActive = document.getElementById('catActive').checked;

    if (!name || name.length > 100) {
        return showFormError('Category name is required (max 100 characters).');
    }
    if (!slug) {
        return showFormError('Please enter a valid unique slug.');
    }
    if (!isValidImagePath(rawImage)) {
        return showFormError('Image must be a valid assets/... path (no "../") or https:// / http:// URL.');
    }

    const slugConflict = allCategories.find(c => c.slug === slug && c.id !== editingCategoryId);
    if (slugConflict) {
        return showFormError(`Slug "${slug}" is already used by "${slugConflict.name}".`);
    }

    const saveBtn = document.getElementById('saveCategoryBtn');
    saveBtn.disabled = true;

    try {
        const { db } = ensureFirebase();
        const normalizedImage = normalizeStoredImagePath(rawImage);
        const payload = {
            name,
            slug,
            description,
            image: normalizedImage,
            imageUrl: normalizedImage,
            sortOrder: Number.isFinite(sortOrder) && sortOrder >= 0 ? sortOrder : 0,
            isActive,
            updatedAt: serverTimestamp(),
            updatedBy: currentProfile.uid
        };
        if (rawMoq !== '') {
            const moqNum = Math.floor(Number(rawMoq));
            if (Number.isFinite(moqNum) && moqNum >= 1 && moqNum <= 1000) {
                payload.defaultMoq = moqNum;
            }
        }

        if (editingCategoryId) {
            await updateDoc(doc(db, 'categories', editingCategoryId), payload);
            await logAuditAction({
                profile: currentProfile,
                action: 'category.update',
                entityType: 'categories',
                entityId: editingCategoryId,
                summary: `Updated category "${name}"`,
                details: { slug, sortOrder: payload.sortOrder, isActive }
            });
            showToast(`Updated "${name}".`);
        } else {
            const newId = `cat_${slug}`;
            if (allCategories.some(c => c.id === newId)) {
                return showFormError(`A category with ID "${newId}" already exists.`);
            }
            await setDoc(doc(db, 'categories', newId), {
                ...payload,
                createdAt: serverTimestamp()
            });
            await logAuditAction({
                profile: currentProfile,
                action: 'category.create',
                entityType: 'categories',
                entityId: newId,
                summary: `Created category "${name}"`,
                details: { slug, sortOrder: payload.sortOrder, isActive }
            });
            showToast(`Added "${name}".`);
        }

        closeCategoryModal();
        await loadData();
    } catch (err) {
        showFormError(`Failed to save category: ${err?.message || 'Permission or validation error.'}`);
    } finally {
        saveBtn.disabled = false;
    }
}

async function handleToggleActive(cat) {
    const next = !(cat.isActive === true);
    try {
        const { db } = ensureFirebase();
        await updateDoc(doc(db, 'categories', cat.id), {
            isActive: next,
            updatedAt: serverTimestamp(),
            updatedBy: currentProfile.uid
        });
        await logAuditAction({
            profile: currentProfile,
            action: 'category.toggle_active',
            entityType: 'categories',
            entityId: cat.id,
            summary: `${next ? 'Enabled' : 'Hidden'} category "${cat.name}"`,
            details: { isActive: next }
        });
        showToast(`"${cat.name}" is now ${next ? 'Active' : 'Hidden'}.`);
        await loadData();
    } catch (err) {
        showToast(err?.message || 'Could not update category visibility.', 'error');
    }
}

async function handleDeleteCategory(cat) {
    const assignedCount = getProductCountForCategory(cat.id);
    if (assignedCount > 0) {
        await showConfirmDialog({
            title: 'Cannot Delete Category',
            message: `"${cat.name}" currently has ${assignedCount} assigned product(s). To protect the catalog from broken references, please reassign or archive those products first, or hide the category instead.`,
            confirmLabel: 'Understood',
            cancelLabel: 'Close',
            danger: false
        });
        return;
    }

    const ok = await showConfirmDialog({
        title: 'Delete Empty Category?',
        message: `"${cat.name}" has 0 assigned products. Permanently delete this category?`,
        confirmLabel: 'Delete Category',
        danger: true
    });
    if (!ok) return;

    try {
        const { db } = ensureFirebase();
        await deleteDoc(doc(db, 'categories', cat.id));
        await logAuditAction({
            profile: currentProfile,
            action: 'category.delete',
            entityType: 'categories',
            entityId: cat.id,
            summary: `Deleted empty category "${cat.name}"`,
            details: { slug: cat.slug || '' }
        });
        showToast(`Deleted "${cat.name}".`);
        await loadData();
    } catch (err) {
        showToast(err?.message || 'Could not delete category.', 'error');
    }
}

async function loadData() {
    const { db } = ensureFirebase();
    try {
        const [catSnap, prodSnap] = await Promise.all([
            getDocs(collection(db, 'categories')),
            getDocs(collection(db, 'products'))
        ]);
        allCategories = catSnap.docs.map(d => ({ id: d.id, ...d.data() }));
        allProducts = prodSnap.docs.map(d => ({ id: d.id, ...d.data() }));
        renderCategoriesTable();
    } catch (err) {
        document.getElementById('categoriesTableWrap').innerHTML = `
            <div class="empty-state">
                <i class="ph ph-warning-circle"></i>
                <h3>Failed to load categories</h3>
                <p>${escapeHTML(err?.message || 'Please check your permissions and connection.')}</p>
            </div>
        `;
    }
}

function wireEvents() {
    document.getElementById('categorySearchInput')?.addEventListener('input', renderCategoriesTable);
    document.getElementById('addCategoryBtn')?.addEventListener('click', () => openCategoryModal(null));
    document.getElementById('closeCategoryModalBtn')?.addEventListener('click', closeCategoryModal);
    document.getElementById('cancelCategoryModalBtn')?.addEventListener('click', closeCategoryModal);
    document.getElementById('categoryModalBackdrop')?.addEventListener('click', (e) => {
        if (e.target.id === 'categoryModalBackdrop') closeCategoryModal();
    });

    const nameInput = document.getElementById('catName');
    const slugInput = document.getElementById('catSlug');
    nameInput?.addEventListener('input', () => {
        if (!editingCategoryId && slugInput.dataset.auto === 'true') {
            slugInput.value = slugify(nameInput.value);
        }
    });
    slugInput?.addEventListener('input', () => {
        slugInput.dataset.auto = 'false';
    });

    document.getElementById('catImage')?.addEventListener('input', updateImagePreview);
    document.getElementById('categoryForm')?.addEventListener('submit', handleSaveCategory);

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && document.getElementById('categoryModalBackdrop')?.classList.contains('open')) {
            closeCategoryModal();
        }
    });
}

initOwnerPage({
    activePageId: 'categories',
    pageTitle: 'Categories',
    pageSubtitle: 'Organize menu sections, visibility & display ordering',
    requiredPermission: PERMISSIONS.MANAGE_CATEGORIES,
    getContentHTML: getTemplate,
    onReady: async ({ profile }) => {
        currentProfile = profile;
        wireEvents();
        await loadData();
    }
});
