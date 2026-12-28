// Website Content Management Controller (Phase 6)
// Drafts NEVER overwrite published content until explicitly published.

import { initOwnerPage, showToast, showConfirmDialog } from '/owner/js/shell.js';
import { adminFetch } from '/owner/js/admin-api.js';
import { resolvePreviewUrl, isValidImagePath } from '/owner/js/image-adapter.js';
import { PERMISSIONS } from '/shared/permissions.js';
import { escapeHTML, formatDateTime } from '/shared/utilities.js';

const GROUP_LABELS = {
    homepage: { title: 'Homepage', icon: 'ph-house', subtitle: 'Announcement bar, hero text, categories heading & promo spotlight' },
    about: { title: 'About Page', icon: 'ph-book-open', subtitle: 'Hero intro, brand story, philosophy & quality statement' },
    general: { title: 'General Website Content', icon: 'ph-globe', subtitle: 'Shared footer tagline & business contact details' }
};

let allSections = [];
let activeSection = null;

function statusBadge(s) {
    if (s.status === 'published' && s.hasUnpublishedChanges) {
        return '<span class="status-pill badge-awaiting">Published • Draft Pending</span>';
    }
    if (s.status === 'published') return '<span class="status-pill badge-completed">Published</span>';
    if (s.status === 'unpublished') return '<span class="status-pill badge-cancelled">Unpublished</span>';
    if (s.status === 'draft') return '<span class="status-pill badge-preparing">Draft</span>';
    return '<span class="status-pill badge-neutral">Default Fallback</span>';
}

function getContentTemplate() {
    return `
        <div class="kpi-grid">
            <div class="kpi-card">
                <div class="kpi-top"><span class="kpi-label">Editable Sections</span><div class="kpi-icon"><i class="ph ph-layout"></i></div></div>
                <div class="kpi-value" id="kpiCntTotal">—</div>
                <div class="kpi-meta">Curated storefront slots</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-top"><span class="kpi-label">Published</span><div class="kpi-icon"><i class="ph ph-check-circle"></i></div></div>
                <div class="kpi-value" id="kpiCntPublished">—</div>
                <div class="kpi-meta">Live on public website</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-top"><span class="kpi-label">Draft / Unsaved Edits</span><div class="kpi-icon"><i class="ph ph-note-pencil"></i></div></div>
                <div class="kpi-value" id="kpiCntDraft">—</div>
                <div class="kpi-meta">Hidden from customers</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-top"><span class="kpi-label">Last Updated</span><div class="kpi-icon"><i class="ph ph-clock"></i></div></div>
                <div class="kpi-value" id="kpiCntUpdated" style="font-size:1.05rem; margin-top:0.55rem;">—</div>
                <div class="kpi-meta">Latest content change</div>
            </div>
        </div>

        <div id="contentGroupsContainer">
            <div class="table-loading"><span class="spinner"></span><span>Loading content sections...</span></div>
        </div>

        <!-- Content Editor & Preview Modal -->
        <div class="modal-backdrop" id="contentModalBackdrop" role="dialog" aria-modal="true" aria-labelledby="contentModalTitle">
            <div class="modal-dialog modal-lg">
                <div class="modal-header">
                    <div>
                        <h2 id="contentModalTitle">Edit Content Section</h2>
                        <span class="field-hint" id="contentModalSub"></span>
                    </div>
                    <button type="button" class="btn-icon" id="closeContentModalBtn" aria-label="Close"><i class="ph ph-x"></i></button>
                </div>
                <form id="contentEditorForm" novalidate>
                    <div class="modal-body">
                        <div class="content-safety-note">
                            <i class="ph ph-shield-check"></i>
                            <span>Plain text only (HTML/JS/CSS tags are automatically stripped). Saving a draft <strong>does not</strong> change what customers see until you click <strong>Publish</strong>.</span>
                        </div>

                        <div class="form-grid-2">
                            <div class="form-field-plain">
                                <label for="cntHeading">Heading / Primary Text</label>
                                <input type="text" id="cntHeading" maxlength="200" placeholder="Heading or short label">
                            </div>
                            <div class="form-field-plain">
                                <label for="cntOrder">Display Order</label>
                                <input type="number" id="cntOrder" min="0" max="10000" step="10">
                            </div>
                        </div>

                        <div class="form-field-plain">
                            <label for="cntBody">Description / Body Text</label>
                            <textarea id="cntBody" rows="4" maxlength="3000" placeholder="Main body text (line breaks preserved)..."></textarea>
                        </div>

                        <div class="form-grid-2">
                            <div class="form-field-plain">
                                <label for="cntCtaLabel">Call-to-Action Label (optional)</label>
                                <input type="text" id="cntCtaLabel" maxlength="60" placeholder="e.g., Order Now">
                            </div>
                            <div class="form-field-plain">
                                <label for="cntCtaUrl">Call-to-Action Link (optional)</label>
                                <input type="text" id="cntCtaUrl" maxlength="300" placeholder="e.g., menu.html or https://...">
                            </div>
                        </div>

                        <div class="form-field-plain">
                            <label for="cntImageUrl">Image Path or URL (optional)</label>
                            <div class="image-input-row">
                                <div class="image-preview-box" id="cntImagePreviewBox"><i class="ph ph-image"></i></div>
                                <input type="text" id="cntImageUrl" maxlength="500" placeholder="assets/... or https://...">
                            </div>
                            <span class="field-hint">Spark plan mode: uses existing local <code>assets/</code> paths or HTTPS URLs (no Storage billing).</span>
                        </div>

                        <div class="form-field-plain">
                            <label for="cntInternalDesc">Internal Note (Admin Only — never public)</label>
                            <input type="text" id="cntInternalDesc" maxlength="400">
                        </div>

                        <!-- Simplified Brand Preview -->
                        <div class="preview-panel">
                            <div class="preview-panel-head">
                                <strong><i class="ph ph-eye"></i> Simplified Draft Preview</strong>
                                <span class="status-pill badge-preparing" id="cntPreviewBadge">Draft Preview</span>
                            </div>
                            <div class="preview-card-bakery" id="cntPreviewBox"></div>
                            <span class="field-hint">Simplified preview styled with the bakery theme — check the live local page after publishing for full layout.</span>
                        </div>
                    </div>
                    <div class="modal-footer" style="flex-wrap:wrap; justify-content:space-between;">
                        <div style="display:flex; gap:0.45rem; flex-wrap:wrap;">
                            <button type="button" class="btn-outline btn-xs" id="cntRestoreBtn" style="display:none;"><i class="ph ph-clock-counter-clockwise"></i> Restore Previous</button>
                            <button type="button" class="btn-outline btn-xs" id="cntDiscardBtn"><i class="ph ph-arrow-counter-clockwise"></i> Discard Draft</button>
                            <button type="button" class="btn-danger-sm btn-xs" id="cntUnpublishBtn" style="display:none;"><i class="ph ph-eye-slash"></i> Unpublish</button>
                        </div>
                        <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
                            <button type="button" class="btn-outline" id="cntSaveDraftBtn">Save Draft</button>
                            <button type="submit" class="btn-primary-sm" id="cntPublishBtn"><i class="ph ph-paper-plane-tilt"></i> Publish Live</button>
                        </div>
                    </div>
                </form>
            </div>
        </div>
    `;
}

function updateImagePreview() {
    const val = document.getElementById('cntImageUrl')?.value || '';
    const box = document.getElementById('cntImagePreviewBox');
    if (!box) return;
    if (!val.trim() || !isValidImagePath(val)) {
        box.innerHTML = '<i class="ph ph-image"></i>';
        return;
    }
    box.innerHTML = `<img src="${escapeHTML(resolvePreviewUrl(val))}" alt="Preview" onerror="this.parentElement.innerHTML='<i class=\\'ph ph-warning\\'></i>'">`;
}

function updateLivePreview() {
    const box = document.getElementById('cntPreviewBox');
    if (!box) return;
    const heading = document.getElementById('cntHeading')?.value || '';
    const body = document.getElementById('cntBody')?.value || '';
    const ctaLabel = document.getElementById('cntCtaLabel')?.value || '';
    const imageUrl = document.getElementById('cntImageUrl')?.value || '';

    const imgHTML = imageUrl && isValidImagePath(imageUrl)
        ? `<img class="preview-bakery-img" src="${escapeHTML(resolvePreviewUrl(imageUrl))}" alt="Preview" onerror="this.style.display='none'">`
        : '';
    const paragraphs = body
        ? body.split(/\n+/).map(line => `<p>${escapeHTML(line)}</p>`).join('')
        : '<p style="opacity:0.6;">(No body text)</p>';
    const ctaHTML = ctaLabel ? `<span class="preview-bakery-cta">${escapeHTML(ctaLabel)}</span>` : '';

    box.innerHTML = `
        ${imgHTML}
        <div class="preview-bakery-text">
            <h4>${escapeHTML(heading || '(No heading)')}</h4>
            ${paragraphs}
            ${ctaHTML}
        </div>
    `;
}

function renderGroups() {
    const container = document.getElementById('contentGroupsContainer');
    if (!container) return;

    const groups = ['homepage', 'about', 'general'];
    container.innerHTML = groups.map(groupKey => {
        const meta = GROUP_LABELS[groupKey];
        const items = allSections.filter(s => s.group === groupKey)
            .sort((a, b) => Number(a.displayOrder ?? 100) - Number(b.displayOrder ?? 100));

        const rows = items.map(s => `
            <tr>
                <td>
                    <strong style="display:block;">${escapeHTML(s.sectionName)}</strong>
                    <span class="cell-sub">${escapeHTML(s.internalDescription)}</span>
                </td>
                <td style="max-width:260px;">
                    <span class="cell-truncate">${escapeHTML((s.draft?.heading || s.draft?.body || '—').slice(0, 75))}</span>
                </td>
                <td>${statusBadge(s)}</td>
                <td style="font-size:0.8rem; color:var(--text-muted); white-space:nowrap;">
                    ${s.updatedAt ? escapeHTML(formatDateTime(s.updatedAt)) : 'Default'}
                    ${s.updatedByEmail ? `<span class="cell-sub" style="display:block;">${escapeHTML(s.updatedByEmail)}</span>` : ''}
                </td>
                <td style="text-align:right; white-space:nowrap;">
                    <button type="button" class="btn-outline btn-xs" data-edit-key="${escapeHTML(s.sectionKey)}">
                        <i class="ph ph-pencil-simple"></i> Edit
                    </button>
                </td>
            </tr>
        `).join('');

        return `
            <section class="panel-card" style="margin-bottom:1.35rem;">
                <div class="panel-header">
                    <div>
                        <h2 style="display:flex; align-items:center; gap:0.45rem;">
                            <i class="ph ${meta.icon}" style="color:var(--accent-gold);"></i> ${escapeHTML(meta.title)}
                        </h2>
                        <span class="cell-sub">${escapeHTML(meta.subtitle)}</span>
                    </div>
                </div>
                <div class="table-scroll">
                    <table class="data-table">
                        <thead>
                            <tr><th>Section</th><th>Current Draft Summary</th><th>Status</th><th>Last Updated</th><th style="text-align:right;">Action</th></tr>
                        </thead>
                        <tbody>${rows}</tbody>
                    </table>
                </div>
            </section>
        `;
    }).join('');

    container.querySelectorAll('[data-edit-key]').forEach(btn => {
        btn.addEventListener('click', () => {
            const sec = allSections.find(s => s.sectionKey === btn.dataset.editKey);
            if (sec) openEditor(sec);
        });
    });
}

function openEditor(sec) {
    activeSection = sec;
    document.getElementById('contentModalTitle').textContent = sec.sectionName;
    document.getElementById('contentModalSub').textContent = `Key: ${sec.sectionKey} • Status: ${sec.status}${sec.hasUnpublishedChanges ? ' (draft edits pending)' : ''}`;

    const d = sec.draft || {};
    document.getElementById('cntHeading').value = d.heading || '';
    document.getElementById('cntBody').value = d.body || '';
    document.getElementById('cntCtaLabel').value = d.ctaLabel || '';
    document.getElementById('cntCtaUrl').value = d.ctaUrl || '';
    document.getElementById('cntImageUrl').value = d.imageUrl || '';
    document.getElementById('cntOrder').value = Number(d.displayOrder ?? sec.displayOrder ?? 10);
    document.getElementById('cntInternalDesc').value = sec.internalDescription || '';

    document.getElementById('cntUnpublishBtn').style.display = sec.status === 'published' ? 'inline-flex' : 'none';
    document.getElementById('cntRestoreBtn').style.display = sec.previousPublished ? 'inline-flex' : 'none';
    document.getElementById('cntDiscardBtn').style.display = sec.existsInDb ? 'inline-flex' : 'none';

    const badge = document.getElementById('cntPreviewBadge');
    badge.textContent = sec.status === 'published' && !sec.hasUnpublishedChanges ? 'Matches Published' : 'Draft Preview (Not Live Yet)';

    updateImagePreview();
    updateLivePreview();
    document.getElementById('contentModalBackdrop').classList.add('open');
}

function closeEditor() {
    document.getElementById('contentModalBackdrop')?.classList.remove('open');
    activeSection = null;
}

function readEditorPayload() {
    return {
        heading: document.getElementById('cntHeading').value.trim(),
        body: document.getElementById('cntBody').value,
        ctaLabel: document.getElementById('cntCtaLabel').value.trim(),
        ctaUrl: document.getElementById('cntCtaUrl').value.trim(),
        imageUrl: document.getElementById('cntImageUrl').value.trim(),
        displayOrder: Number(document.getElementById('cntOrder').value || 0)
    };
}

async function runContentAction(action) {
    if (!activeSection) return;
    if (action === 'unpublish') {
        const ok = await showConfirmDialog({
            title: `Unpublish "${activeSection.sectionName}"?`,
            message: 'The public website will revert to its safe default text. Your draft remains saved.',
            confirmLabel: 'Unpublish',
            danger: true
        });
        if (!ok) return;
    }
    if (action === 'restore_previous') {
        const ok = await showConfirmDialog({
            title: 'Restore Previous Published Version?',
            message: `This will replace the current live content of "${activeSection.sectionName}" with the previously published version.`,
            confirmLabel: 'Restore Live'
        });
        if (!ok) return;
    }
    if (action === 'discard_draft') {
        const ok = await showConfirmDialog({
            title: 'Discard Draft Changes?',
            message: 'Revert draft fields back to the currently published version (or default fallback)?',
            confirmLabel: 'Discard Draft',
            danger: true
        });
        if (!ok) return;
    }

    try {
        await adminFetch('/api/admin/save-content', {
            method: 'POST',
            body: {
                sectionKey: activeSection.sectionKey,
                action,
                internalDescription: document.getElementById('cntInternalDesc').value.trim(),
                content: readEditorPayload()
            }
        });
        const label = {
            save_draft: 'Draft saved (not published yet).',
            publish: 'Content published live!',
            unpublish: 'Content unpublished.',
            discard_draft: 'Draft changes discarded.',
            restore_previous: 'Previous version restored live.'
        }[action] || 'Updated.';
        showToast(label);
        closeEditor();
        await loadContent();
    } catch (err) {
        showToast(err.message || 'Unable to save content.', 'error');
    }
}

async function loadContent() {
    try {
        const data = await adminFetch('/api/admin/list-content');
        allSections = data.sections || [];
        document.getElementById('kpiCntTotal').textContent = String(data.summary?.total ?? 0);
        document.getElementById('kpiCntPublished').textContent = String(data.summary?.published ?? 0);
        document.getElementById('kpiCntDraft').textContent = String(data.summary?.draft ?? 0);
        document.getElementById('kpiCntUpdated').textContent = data.lastUpdated ? formatDateTime(data.lastUpdated) : '—';
        renderGroups();
    } catch (err) {
        document.getElementById('contentGroupsContainer').innerHTML = `
            <div class="panel-card"><div class="empty-state"><i class="ph ph-warning-circle"></i><h3>Unable to load content</h3><p>${escapeHTML(err.message)}</p></div></div>
        `;
    }
}

function wireEvents() {
    ['cntHeading', 'cntBody', 'cntCtaLabel', 'cntCtaUrl'].forEach(id => {
        document.getElementById(id)?.addEventListener('input', updateLivePreview);
    });
    document.getElementById('cntImageUrl')?.addEventListener('input', () => {
        updateImagePreview();
        updateLivePreview();
    });
    document.getElementById('cntSaveDraftBtn')?.addEventListener('click', () => runContentAction('save_draft'));
    document.getElementById('contentEditorForm')?.addEventListener('submit', (e) => {
        e.preventDefault();
        runContentAction('publish');
    });
    document.getElementById('cntUnpublishBtn')?.addEventListener('click', () => runContentAction('unpublish'));
    document.getElementById('cntDiscardBtn')?.addEventListener('click', () => runContentAction('discard_draft'));
    document.getElementById('cntRestoreBtn')?.addEventListener('click', () => runContentAction('restore_previous'));
    document.getElementById('closeContentModalBtn')?.addEventListener('click', closeEditor);
    document.getElementById('contentModalBackdrop')?.addEventListener('click', (e) => {
        if (e.target.id === 'contentModalBackdrop') closeEditor();
    });
}

initOwnerPage({
    activePageId: 'content',
    pageTitle: 'Website Content',
    pageSubtitle: 'Edit selected public website text with safe Draft & Publish workflow',
    requiredPermission: PERMISSIONS.MANAGE_CONTENT,
    getContentHTML: getContentTemplate,
    onReady: async () => {
        wireEvents();
        await loadContent();
    }
});
