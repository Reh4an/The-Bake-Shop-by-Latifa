// Custom Cake Enquiries Management Controller (Phase 6.1)
// Reads & updates the actual Firestore collection `customCakeEnquiries` via protected /api/admin/* endpoints.

import { initOwnerPage, showToast, showConfirmDialog } from '/owner/js/shell.js';
import { adminFetch } from '/owner/js/admin-api.js';
import { PERMISSIONS } from '/shared/permissions.js';
import { escapeHTML, formatINR, formatDateTime, getOwnerPageUrl } from '/shared/utilities.js';

const ENQUIRY_STATUSES = ['New', 'Contacted', 'Quoted', 'Converted', 'Closed'];

const state = {
    search: '',
    status: 'all',
    dateFrom: '',
    dateTo: '',
    page: 1,
    pageSize: 20,
    enquiries: [],
    summary: null,
    pagination: { page: 1, pageSize: 20, totalItems: 0, totalPages: 1 },
    activeEnquiry: null,
    actorRole: ''
};

let searchTimer = null;

function badgeClass(status) {
    switch (status) {
        case 'New': return 'badge-awaiting';
        case 'Contacted': return 'badge-confirmed';
        case 'Quoted': return 'badge-preparing';
        case 'Converted': return 'badge-completed';
        case 'Closed': return 'badge-neutral';
        default: return 'badge-neutral';
    }
}

function formatArr(val) {
    if (!Array.isArray(val) || val.length === 0) return '—';
    return val.join(', ');
}

function buildWhatsAppUrl(phone, enquiryNumber) {
    const digits = String(phone || '').replace(/\D/g, '');
    if (digits.length < 7) return null;
    const text = encodeURIComponent(`Hi! Thank you for your custom cake enquiry (${enquiryNumber}) with The Bake Shop by Latifa.`);
    return `https://wa.me/${digits}?text=${text}`;
}

async function copyText(text, label) {
    try {
        await navigator.clipboard.writeText(String(text || ''));
        showToast(`${label} copied.`);
    } catch {
        showToast(`Could not copy ${label}.`, 'error');
    }
}

function getTemplate() {
    return `
        <div class="kpi-grid kpi-grid-orders" id="enqKpiGrid">
            <div class="kpi-card kpi-compact" data-quick-status="all"><div class="kpi-top"><span class="kpi-label">Total Enquiries</span><div class="kpi-icon"><i class="ph ph-cake"></i></div></div><div class="kpi-value" id="kpiEnqTotal">—</div></div>
            <div class="kpi-card kpi-compact" data-quick-status="New"><div class="kpi-top"><span class="kpi-label">New</span><div class="kpi-icon"><i class="ph ph-sparkle"></i></div></div><div class="kpi-value" id="kpiEnqNew">—</div></div>
            <div class="kpi-card kpi-compact" data-quick-status="Contacted"><div class="kpi-top"><span class="kpi-label">Contacted</span><div class="kpi-icon"><i class="ph ph-chat-circle-dots"></i></div></div><div class="kpi-value" id="kpiEnqContacted">—</div></div>
            <div class="kpi-card kpi-compact" data-quick-status="Quoted"><div class="kpi-top"><span class="kpi-label">Quoted</span><div class="kpi-icon"><i class="ph ph-currency-inr"></i></div></div><div class="kpi-value" id="kpiEnqQuoted">—</div></div>
            <div class="kpi-card kpi-compact" data-quick-status="Converted"><div class="kpi-top"><span class="kpi-label">Converted</span><div class="kpi-icon"><i class="ph ph-seal-check"></i></div></div><div class="kpi-value" id="kpiEnqConverted">—</div></div>
            <div class="kpi-card kpi-compact" data-quick-status="Closed"><div class="kpi-top"><span class="kpi-label">Closed</span><div class="kpi-icon"><i class="ph ph-archive"></i></div></div><div class="kpi-value" id="kpiEnqClosed">—</div></div>
        </div>

        <section class="panel-card">
            <div class="toolbar">
                <div class="toolbar-search">
                    <i class="ph ph-magnifying-glass"></i>
                    <input type="search" id="enqSearchInput" placeholder="Search ENQ ref, customer name or phone...">
                </div>
                <div class="toolbar-filters">
                    <select id="enqStatusFilter" aria-label="Filter by status">
                        <option value="all">All Statuses</option>
                        ${ENQUIRY_STATUSES.map(s => `<option value="${s}">${s}</option>`).join('')}
                    </select>
                    <input type="date" id="enqDateFrom" aria-label="Submitted from">
                    <input type="date" id="enqDateTo" aria-label="Submitted to">
                    <select id="enqPageSize" aria-label="Rows per page">
                        <option value="10">10 / page</option>
                        <option value="20" selected>20 / page</option>
                        <option value="50">50 / page</option>
                    </select>
                    <button type="button" class="btn-outline" id="clearEnqFiltersBtn">Clear</button>
                    <button type="button" class="btn-icon" id="refreshEnqBtn" title="Refresh enquiries"><i class="ph ph-arrow-clockwise"></i></button>
                </div>
            </div>

            <div class="table-scroll" id="enquiriesTableWrap">
                <div class="table-loading"><span class="spinner"></span><span>Loading custom cake enquiries...</span></div>
            </div>

            <div class="pagination-bar" id="enquiriesPagination" style="display:none;">
                <span id="enquiriesPaginationInfo">Page 1 of 1</span>
                <div class="pagination-controls">
                    <button type="button" class="btn-outline" id="enqPrevBtn">Previous</button>
                    <button type="button" class="btn-outline" id="enqNextBtn">Next</button>
                </div>
            </div>
        </section>

        <!-- Enquiry Details Modal -->
        <div class="modal-backdrop" id="enqDetailBackdrop" role="dialog" aria-modal="true" aria-labelledby="enqDetailTitle">
            <div class="modal-dialog modal-lg">
                <div class="modal-header">
                    <div>
                        <h2 id="enqDetailTitle">Enquiry Details</h2>
                        <span class="field-hint" id="enqDetailSub"></span>
                    </div>
                    <button type="button" class="btn-icon" id="closeEnqDetailBtn" aria-label="Close"><i class="ph ph-x"></i></button>
                </div>
                <div class="modal-body" id="enqDetailBody">
                    <div class="table-loading"><span class="spinner"></span><span>Loading details...</span></div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn-outline" id="enqDetailCloseFooterBtn">Close</button>
                </div>
            </div>
        </div>
    `;
}

function renderSummary(s) {
    if (!s) return;
    document.getElementById('kpiEnqTotal').textContent = String(s.total ?? 0);
    document.getElementById('kpiEnqNew').textContent = String(s.new ?? 0);
    document.getElementById('kpiEnqContacted').textContent = String(s.contacted ?? 0);
    document.getElementById('kpiEnqQuoted').textContent = String(s.quoted ?? 0);
    document.getElementById('kpiEnqConverted').textContent = String(s.converted ?? 0);
    document.getElementById('kpiEnqClosed').textContent = String(s.closed ?? 0);
}

function renderTable() {
    const wrap = document.getElementById('enquiriesTableWrap');
    const pagBar = document.getElementById('enquiriesPagination');
    if (!wrap) return;

    if (state.enquiries.length === 0) {
        const hasFilters = state.search || state.status !== 'all' || state.dateFrom || state.dateTo;
        wrap.innerHTML = `
            <div class="empty-state">
                <i class="ph ph-cake"></i>
                <h3>${hasFilters ? 'No matching enquiries found.' : 'No custom cake enquiries yet.'}</h3>
                <p>${hasFilters ? 'Try clearing your search or filters.' : 'Requests submitted through the Custom Cake Designer will appear here automatically.'}</p>
            </div>
        `;
        pagBar.style.display = 'none';
        return;
    }

    const rows = state.enquiries.map(e => `
        <tr class="clickable-row" data-enq-id="${escapeHTML(e.id)}">
            <td>
                <strong>${escapeHTML(e.enquiryNumber)}</strong>
                ${e.hasReferencePhoto ? '<span class="cell-sub" style="display:block;"><i class="ph ph-paperclip"></i> Photo ref (local)</span>' : ''}
            </td>
            <td><strong>${escapeHTML(e.customerName)}</strong></td>
            <td style="white-space:nowrap;">${escapeHTML(e.phone || '—')}</td>
            <td>${escapeHTML(e.email || '—')}</td>
            <td>${escapeHTML(e.type.length ? e.type.join(', ') : (e.occasion || '—'))}</td>
            <td style="white-space:nowrap; font-size:0.82rem;">${escapeHTML(e.requestedDate || '—')}</td>
            <td style="white-space:nowrap; font-size:0.8rem; color:var(--text-muted);">${escapeHTML(formatDateTime(e.createdAt))}</td>
            <td><span class="status-pill ${badgeClass(e.status)}">${escapeHTML(e.status)}</span></td>
            <td style="text-align:right;"><button type="button" class="btn-outline btn-xs" data-enq-id="${escapeHTML(e.id)}">View</button></td>
        </tr>
    `).join('');

    wrap.innerHTML = `
        <table class="data-table">
            <thead>
                <tr>
                    <th>Enquiry Ref</th>
                    <th>Customer</th>
                    <th>Phone</th>
                    <th>Email</th>
                    <th>Cake Type</th>
                    <th>Preferred Date</th>
                    <th>Submitted</th>
                    <th>Status</th>
                    <th style="text-align:right;">Actions</th>
                </tr>
            </thead>
            <tbody>${rows}</tbody>
        </table>
    `;

    const p = state.pagination;
    pagBar.style.display = p.totalItems > p.pageSize || p.totalPages > 1 ? 'flex' : 'none';
    document.getElementById('enquiriesPaginationInfo').textContent = `Showing ${state.enquiries.length} of ${p.totalItems} enquiry${p.totalItems === 1 ? '' : 'ies'} (Page ${p.page} of ${p.totalPages})`;
    document.getElementById('enqPrevBtn').disabled = p.page <= 1;
    document.getElementById('enqNextBtn').disabled = p.page >= p.totalPages;

    wrap.querySelectorAll('[data-enq-id]').forEach(el => {
        el.addEventListener('click', () => openDetail(el.dataset.enqId));
    });
}

async function fetchEnquiries() {
    const wrap = document.getElementById('enquiriesTableWrap');
    if (wrap) wrap.innerHTML = '<div class="table-loading"><span class="spinner"></span><span>Loading enquiries...</span></div>';

    const params = new URLSearchParams({
        page: String(state.page),
        pageSize: String(state.pageSize)
    });
    if (state.search) params.set('search', state.search);
    if (state.status !== 'all') params.set('status', state.status);
    if (state.dateFrom) params.set('dateFrom', state.dateFrom);
    if (state.dateTo) params.set('dateTo', state.dateTo);

    try {
        const data = await adminFetch(`/api/admin/list-enquiries?${params.toString()}`);
        state.enquiries = data.enquiries || [];
        state.summary = data.summary || null;
        state.pagination = data.pagination || state.pagination;
        renderSummary(state.summary);
        renderTable();
    } catch (err) {
        if (wrap) {
            wrap.innerHTML = `
                <div class="empty-state">
                    <i class="ph ph-warning-circle"></i>
                    <h3>Unable to load enquiries</h3>
                    <p>${escapeHTML(err.message)}</p>
                    <button type="button" class="btn-outline" id="retryEnqBtn"><i class="ph ph-arrow-clockwise"></i> Retry</button>
                </div>
            `;
            document.getElementById('retryEnqBtn')?.addEventListener('click', fetchEnquiries);
        }
    }
}

function renderDetailModal() {
    const e = state.activeEnquiry;
    const body = document.getElementById('enqDetailBody');
    document.getElementById('enqDetailTitle').textContent = `Enquiry ${e.enquiryNumber}`;
    document.getElementById('enqDetailSub').textContent = `Submitted ${formatDateTime(e.createdAt)} • Collection: customCakeEnquiries`;

    const waUrl = buildWhatsAppUrl(e.phone, e.enquiryNumber);
    const telUrl = String(e.phone || '').replace(/[^\d+]/g, '');

    const historyHTML = [...(e.statusHistory || [])].reverse().map(h => `
        <div class="timeline-entry">
            <div class="timeline-dot"></div>
            <div class="timeline-content">
                <div class="timeline-head">
                    <span class="status-pill ${badgeClass(h.status)}">${escapeHTML(h.status)}</span>
                    <span class="cell-sub">${escapeHTML(formatDateTime(h.changedAt))}</span>
                </div>
                ${h.previousStatus ? `<p class="cell-sub">From <strong>${escapeHTML(h.previousStatus)}</strong></p>` : ''}
                ${h.note ? `<p style="font-size:0.84rem; margin-top:0.2rem;">${escapeHTML(h.note)}</p>` : ''}
                <p class="cell-sub">By: ${escapeHTML(h.changedByEmail || h.changedByUid || 'staff')}</p>
            </div>
        </div>
    `).join('') || '<p class="cell-sub">Initial status: New (no changes yet).</p>';

    const notesHTML = [...(e.internalNotesHistory || [])].reverse().map(n => `
        <div class="pay-history-row" style="flex-direction:column; align-items:flex-start;">
            <p style="font-size:0.86rem; color:var(--text-primary); margin:0;">${escapeHTML(n.text)}</p>
            <span class="cell-sub">${escapeHTML(n.authorEmail || n.authorUid)} • ${escapeHTML(formatDateTime(n.createdAt))}</span>
        </div>
    `).join('') || (e.internalNotes ? `<p style="font-size:0.86rem;">${escapeHTML(e.internalNotes)}</p>` : '<p class="cell-sub">No internal notes yet.</p>');

    const refPhotoBlock = e.hasReferencePhoto
        ? `
            <div class="content-safety-note" style="margin-top:0.65rem; margin-bottom:0;">
                <i class="ph ph-info"></i>
                <div>
                    <strong>Reference Photo Selected Locally (Not Uploaded)</strong>
                    <div class="cell-sub">Firebase Storage is not enabled on the Spark plan. Ask the customer to attach this image in WhatsApp.</div>
                    ${e.referencePhotoNames.length > 0
                        ? `<div class="cell-sub" style="margin-top:0.25rem;">Filenames: ${escapeHTML(e.referencePhotoNames.join(', '))}</div>`
                        : ''}
                </div>
            </div>
          `
        : '<p class="cell-sub">No reference photo selected.</p>';

    body.innerHTML = `
        <div class="detail-grid">
            <div class="detail-card">
                <h4><i class="ph ph-user"></i> Customer Contact</h4>
                <p><strong>${escapeHTML(e.customerName)}</strong></p>
                <p>${escapeHTML(e.phone || '—')}</p>
                ${e.email ? `<p>${escapeHTML(e.email)}</p>` : ''}
                <div class="detail-actions-row">
                    ${telUrl ? `<a class="btn-outline btn-xs" href="tel:${escapeHTML(telUrl)}"><i class="ph ph-phone"></i> Call</a>` : ''}
                    ${waUrl ? `<a class="btn-outline btn-xs" href="${escapeHTML(waUrl)}" target="_blank" rel="noopener noreferrer"><i class="ph ph-whatsapp-logo"></i> WhatsApp</a>` : ''}
                    ${e.phone ? `<button type="button" class="btn-outline btn-xs" id="copyEnqPhoneBtn"><i class="ph ph-copy"></i> Copy Phone</button>` : ''}
                    <button type="button" class="btn-outline btn-xs" id="copyEnqRefBtn"><i class="ph ph-copy"></i> Copy Ref</button>
                </div>
            </div>

            <div class="detail-card">
                <h4><i class="ph ph-calendar-blank"></i> Fulfillment &amp; Budget</h4>
                <p><strong>Method:</strong> ${escapeHTML(e.fulfillmentMethod)}</p>
                <p><strong>Preferred Date:</strong> ${escapeHTML(e.requestedDate || 'Not specified')}</p>
                <p><strong>Preferred Time:</strong> ${escapeHTML(e.requestedTime || 'Not specified')}</p>
                ${e.deliveryAddress ? `<p><strong>Address:</strong> ${escapeHTML(e.deliveryAddress)}</p>` : ''}
                <p><strong>Customer Budget:</strong> ${e.budget !== null ? escapeHTML(formatINR(e.budget)) : 'Not specified'}</p>
                ${e.quotedPrice !== null ? `<p><strong>Quoted Price:</strong> ${escapeHTML(formatINR(e.quotedPrice))}</p>` : ''}
            </div>
        </div>

        <div class="detail-section">
            <h4><i class="ph ph-cake"></i> Custom Cake Design Details</h4>
            <div class="detail-grid" style="margin-bottom:0.5rem;">
                <div>
                    <p><strong>Occasion:</strong> ${escapeHTML(e.occasion || '—')}</p>
                    <p><strong>Cake Type:</strong> ${escapeHTML(formatArr(e.type))}</p>
                    <p><strong>Size / Weight:</strong> ${escapeHTML(e.size || '—')}</p>
                    <p><strong>Flavors:</strong> ${escapeHTML(formatArr(e.flavors))}</p>
                </div>
                <div>
                    <p><strong>Frosting:</strong> ${escapeHTML(formatArr(e.frosting))}</p>
                    <p><strong>Theme / Style:</strong> ${escapeHTML(formatArr(e.theme))}</p>
                    <p><strong>Colors:</strong> ${escapeHTML(formatArr(e.colors))}</p>
                    <p><strong>Message on Cake:</strong> ${escapeHTML(e.cakeMessage || '—')}</p>
                </div>
            </div>
            ${e.additionalNotes ? `<p style="margin-top:0.45rem;"><strong>Additional Notes / Allergies:</strong> ${escapeHTML(e.additionalNotes)}</p>` : ''}
            ${refPhotoBlock}
        </div>

        <div class="detail-grid">
            <div class="detail-card">
                <h4><i class="ph ph-arrows-clockwise"></i> Status Workflow</h4>
                <div style="margin-bottom:0.7rem;">
                    <span class="status-pill ${badgeClass(e.status)}">${escapeHTML(e.status)}</span>
                    ${e.convertedOrderId ? `
                        <a class="inline-link" style="display:inline-flex; align-items:center; gap:0.25rem; margin-left:0.6rem;" href="${escapeHTML(getOwnerPageUrl('orders.html'))}?orderId=${encodeURIComponent(e.convertedOrderId)}">
                            <i class="ph ph-arrow-square-out"></i> View Order ${escapeHTML(e.convertedOrderNumber || '')}
                        </a>
                    ` : `<span class="cell-sub" style="display:block; margin-top:0.35rem;">Selecting <strong>Converted</strong> automatically creates a normal order in Orders using the Quoted Price (₹).</span>`}
                </div>
                <div class="form-field-plain" style="margin-bottom:0.5rem;">
                    <label for="enqStatusSelect">Update Status</label>
                    <select id="enqStatusSelect">
                        ${ENQUIRY_STATUSES.map(s => `<option value="${s}" ${s === e.status ? 'selected' : ''}>${s}</option>`).join('')}
                    </select>
                </div>
                <div class="form-field-plain" style="margin-bottom:0.5rem;">
                    <label for="enqQuoteInput">Quoted Price (₹, optional)</label>
                    <input type="number" id="enqQuoteInput" min="0" step="1" value="${e.quotedPrice !== null ? escapeHTML(e.quotedPrice) : ''}" placeholder="e.g., 3500">
                </div>
                <div class="form-field-plain" style="margin-bottom:0.65rem;">
                    <label for="enqStatusNote">Status Note (optional)</label>
                    <input type="text" id="enqStatusNote" maxlength="500" placeholder="e.g., Sent quote on WhatsApp">
                </div>
                <div style="display:flex; gap:0.5rem; flex-wrap:wrap; align-items:center;">
                    <button type="button" class="btn-primary-sm" id="updateEnqStatusBtn">Save Status</button>
                    <a class="btn-outline btn-xs" href="${escapeHTML(getOwnerPageUrl('orders.html'))}"><i class="ph ph-shopping-bag"></i> Go to Orders</a>
                </div>
            </div>

            <div class="detail-card">
                <h4><i class="ph ph-clock-counter-clockwise"></i> Status History</h4>
                <div class="timeline-list">${historyHTML}</div>
            </div>
        </div>

        <div class="detail-section">
            <h4><i class="ph ph-note-pencil"></i> Internal Notes (Private — Staff Only)</h4>
            <div class="form-field-plain" style="margin-bottom:0.6rem;">
                <textarea id="enqNewNoteInput" rows="2" maxlength="1500" placeholder="Add a private note (author & timestamp saved automatically)..."></textarea>
            </div>
            <button type="button" class="btn-outline btn-xs" id="addEnqNoteBtn" style="margin-bottom:0.8rem;"><i class="ph ph-plus"></i> Add Note</button>
            <div class="pay-history-list">${notesHTML}</div>
        </div>

        ${state.actorRole === 'owner' ? `
        <div class="detail-card" style="margin-top:1rem; border-color: rgba(185,28,28,0.35); background:#FEF2F2;">
            <h4 style="color:var(--status-danger);"><i class="ph ph-trash"></i> Danger Zone — Delete Enquiry Permanently</h4>
            <p style="font-size:0.84rem; color:#7F1D1D; margin-bottom:0.75rem;">
                Removes custom cake enquiry <strong>${escapeHTML(e.enquiryNumber)}</strong> completely, including its design details, status history, and internal notes. This cannot be undone.
            </p>
            <div>
                <button type="button" class="btn-danger-sm" id="deleteEnquiryPermanentBtn">
                    <i class="ph ph-trash"></i> Delete Enquiry Completely
                </button>
            </div>
        </div>
        ` : ''}
    `;

    document.getElementById('copyEnqPhoneBtn')?.addEventListener('click', () => copyText(e.phone, 'Phone number'));
    document.getElementById('copyEnqRefBtn')?.addEventListener('click', () => copyText(e.enquiryNumber, 'Enquiry reference'));
    document.getElementById('updateEnqStatusBtn')?.addEventListener('click', handleStatusSave);
    document.getElementById('addEnqNoteBtn')?.addEventListener('click', handleAddNote);
    document.getElementById('deleteEnquiryPermanentBtn')?.addEventListener('click', handleDeleteEnquiryPermanent);
}

async function handleDeleteEnquiryPermanent() {
    const e = state.activeEnquiry;
    if (!e) return;

    const ok = await showConfirmDialog({
        title: `Permanently Delete ${e.enquiryNumber}?`,
        message: `This will completely erase custom cake enquiry ${e.enquiryNumber}, all of its status history, and internal notes. Ideal for removing test enquiries. This action cannot be undone.`,
        confirmLabel: 'Yes, Delete Completely',
        danger: true
    });
    if (!ok) return;

    const btn = document.getElementById('deleteEnquiryPermanentBtn');
    if (btn) btn.disabled = true;

    try {
        await adminFetch('/api/admin/delete-enquiry', {
            method: 'POST',
            body: {
                enquiryId: e.id,
                confirmEnquiryNumber: e.enquiryNumber
            }
        });
        showToast(`Enquiry ${e.enquiryNumber} was deleted completely.`);
        closeDetail();
        await fetchEnquiries();
    } catch (err) {
        showToast(err.message, 'error');
        if (btn) btn.disabled = false;
    }
}

async function handleStatusSave() {
    const e = state.activeEnquiry;
    if (!e) return;
    const nextStatus = document.getElementById('enqStatusSelect').value;
    const quoteRaw = document.getElementById('enqQuoteInput').value.trim();
    const note = document.getElementById('enqStatusNote').value.trim();

    if (nextStatus === 'Converted' && !e.convertedOrderId) {
        const quoteVal = quoteRaw !== '' ? Number(quoteRaw) : (e.quotedPrice !== null ? Number(e.quotedPrice) : NaN);
        if (!Number.isFinite(quoteVal) || quoteVal <= 0) {
            showToast('Please enter a Quoted Price (₹) greater than 0 before converting to an order.', 'error');
            document.getElementById('enqQuoteInput')?.focus();
            return;
        }
        const ok = await showConfirmDialog({
            title: 'Convert Enquiry to Normal Order?',
            message: `This will automatically create a new order in Orders for ₹${quoteVal.toLocaleString('en-IN')} with status "Awaiting Confirmation", linked to this enquiry.`,
            confirmLabel: 'Convert & Create Order'
        });
        if (!ok) return;
    } else if (nextStatus !== e.status && nextStatus === 'Closed') {
        const ok = await showConfirmDialog({
            title: 'Mark enquiry as "Closed"?',
            message: 'This marks the enquiry as Closed while keeping it preserved in history.',
            confirmLabel: 'Mark Closed'
        });
        if (!ok) return;
    }

    const btn = document.getElementById('updateEnqStatusBtn');
    btn.disabled = true;
    try {
        const res = await adminFetch('/api/admin/update-enquiry-status', {
            method: 'POST',
            body: {
                enquiryId: e.id,
                status: nextStatus,
                note,
                ...(quoteRaw !== '' ? { quotedPrice: Number(quoteRaw) } : {})
            }
        });
        state.activeEnquiry = res.enquiry;
        renderDetailModal();
        if (res.convertedOrder) {
            showToast(`Converted! Created Order ${res.convertedOrder.orderNumber} (₹${res.convertedOrder.total}).`);
        } else {
            showToast(`Enquiry updated to ${nextStatus}.`);
        }
        await fetchEnquiries();
    } catch (err) {
        showToast(err.message || 'Could not update status.', 'error');
        btn.disabled = false;
    }
}

async function handleAddNote() {
    const e = state.activeEnquiry;
    if (!e) return;
    const note = document.getElementById('enqNewNoteInput').value.trim();
    if (!note) {
        showToast('Enter a note first.', 'error');
        return;
    }
    const btn = document.getElementById('addEnqNoteBtn');
    btn.disabled = true;
    try {
        const res = await adminFetch('/api/admin/update-enquiry', {
            method: 'POST',
            body: { enquiryId: e.id, note }
        });
        state.activeEnquiry = res.enquiry;
        renderDetailModal();
        showToast('Internal note saved.');
    } catch (err) {
        showToast(err.message || 'Could not save note.', 'error');
        btn.disabled = false;
    }
}

async function openDetail(enquiryId) {
    const backdrop = document.getElementById('enqDetailBackdrop');
    const body = document.getElementById('enqDetailBody');
    backdrop.classList.add('open');
    body.innerHTML = '<div class="table-loading"><span class="spinner"></span><span>Loading enquiry details...</span></div>';
    try {
        const data = await adminFetch(`/api/admin/get-enquiry?id=${encodeURIComponent(enquiryId)}`);
        state.activeEnquiry = data.enquiry;
        renderDetailModal();
    } catch (err) {
        body.innerHTML = `<div class="empty-state"><i class="ph ph-warning-circle"></i><h3>Could not load enquiry</h3><p>${escapeHTML(err.message)}</p></div>`;
    }
}

function closeDetail() {
    document.getElementById('enqDetailBackdrop')?.classList.remove('open');
    state.activeEnquiry = null;
}

function wireEvents() {
    document.querySelectorAll('#enqKpiGrid [data-quick-status]').forEach(card => {
        card.style.cursor = 'pointer';
        card.addEventListener('click', () => {
            state.status = card.dataset.quickStatus;
            state.page = 1;
            document.getElementById('enqStatusFilter').value = state.status;
            fetchEnquiries();
        });
    });
    document.getElementById('enqSearchInput')?.addEventListener('input', e => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => { state.search = e.target.value.trim(); state.page = 1; fetchEnquiries(); }, 250);
    });
    document.getElementById('enqStatusFilter')?.addEventListener('change', e => { state.status = e.target.value; state.page = 1; fetchEnquiries(); });
    document.getElementById('enqDateFrom')?.addEventListener('change', e => { state.dateFrom = e.target.value; state.page = 1; fetchEnquiries(); });
    document.getElementById('enqDateTo')?.addEventListener('change', e => { state.dateTo = e.target.value; state.page = 1; fetchEnquiries(); });
    document.getElementById('enqPageSize')?.addEventListener('change', e => { state.pageSize = Number(e.target.value) || 20; state.page = 1; fetchEnquiries(); });
    document.getElementById('clearEnqFiltersBtn')?.addEventListener('click', () => {
        state.search = ''; state.status = 'all'; state.dateFrom = ''; state.dateTo = ''; state.page = 1;
        document.getElementById('enqSearchInput').value = '';
        document.getElementById('enqStatusFilter').value = 'all';
        document.getElementById('enqDateFrom').value = '';
        document.getElementById('enqDateTo').value = '';
        fetchEnquiries();
    });
    document.getElementById('refreshEnqBtn')?.addEventListener('click', fetchEnquiries);
    document.getElementById('enqPrevBtn')?.addEventListener('click', () => { if (state.page > 1) { state.page--; fetchEnquiries(); } });
    document.getElementById('enqNextBtn')?.addEventListener('click', () => { if (state.page < state.pagination.totalPages) { state.page++; fetchEnquiries(); } });
    document.getElementById('closeEnqDetailBtn')?.addEventListener('click', closeDetail);
    document.getElementById('enqDetailCloseFooterBtn')?.addEventListener('click', closeDetail);
    document.getElementById('enqDetailBackdrop')?.addEventListener('click', e => { if (e.target.id === 'enqDetailBackdrop') closeDetail(); });

    const params = new URLSearchParams(window.location.search);
    const linked = params.get('enquiryId');
    if (linked) openDetail(linked);
}

initOwnerPage({
    activePageId: 'enquiries',
    pageTitle: 'Custom Cake Enquiries',
    pageSubtitle: 'Review bespoke requests submitted from the Custom Cake Designer',
    requiredPermission: PERMISSIONS.MANAGE_ENQUIRIES,
    getContentHTML: getTemplate,
    onReady: async ({ profile }) => {
        state.actorRole = profile?.role || '';
        wireEvents();
        await fetchEnquiries();
    }
});
