// Orders Management Controller (Phase 5)
// ALL reads & mutations execute through authenticated /api/admin/* endpoints using Firebase Admin SDK.

import { initOwnerPage, showToast, showConfirmDialog } from '/owner/js/shell.js';
import { adminFetch } from '/owner/js/admin-api.js';
import { resolvePreviewUrl } from '/owner/js/image-adapter.js';
import { PERMISSIONS } from '/shared/permissions.js';
import { escapeHTML, formatINR, formatDateTime, getOwnerPageUrl } from '/shared/utilities.js';

const PAYMENT_METHODS = ['UPI', 'Cash', 'Bank Transfer', 'Card', 'Other'];

const state = {
    search: '',
    status: 'all',
    paymentStatus: 'all',
    fulfillmentMethod: 'all',
    dateFrom: '',
    dateTo: '',
    page: 1,
    pageSize: 20,
    orders: [],
    summary: null,
    pagination: { page: 1, pageSize: 20, totalItems: 0, totalPages: 1 },
    activeOrder: null,
    allowedNextStatuses: [],
    actorRole: ''
};

let searchTimer = null;

function statusBadgeClass(status) {
    switch (status) {
        case 'Awaiting Confirmation': return 'badge-awaiting';
        case 'Confirmed': return 'badge-confirmed';
        case 'Preparing': return 'badge-preparing';
        case 'Ready for Pickup':
        case 'Out for Delivery': return 'badge-ready';
        case 'Completed': return 'badge-completed';
        case 'Cancelled': return 'badge-cancelled';
        default: return 'badge-neutral';
    }
}

function paymentBadgeClass(paymentStatus) {
    switch (paymentStatus) {
        case 'Paid': return 'badge-pay-paid';
        case 'Partially Paid': return 'badge-pay-partial';
        case 'Refunded': return 'badge-pay-refunded';
        default: return 'badge-pay-pending';
    }
}

function formatDateOnly(val) {
    if (!val) return '—';
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return String(val);
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function buildWhatsAppHref(phone, orderNumber) {
    const digits = String(phone || '').replace(/\D/g, '');
    if (!digits) return '#';
    const msg = encodeURIComponent(`Hi! Regarding your order ${orderNumber} with The Bake Shop by Latifa.`);
    return `https://wa.me/${digits}?text=${msg}`;
}

function getOrdersTemplate() {
    return `
        <div class="kpi-grid kpi-grid-orders" id="ordersKpiGrid">
            <div class="kpi-card kpi-compact" data-quick-status="all">
                <div class="kpi-top"><span class="kpi-label">Total Orders</span><div class="kpi-icon"><i class="ph ph-shopping-bag"></i></div></div>
                <div class="kpi-value" id="kpiOrdTotal">—</div>
            </div>
            <div class="kpi-card kpi-compact" data-quick-status="Awaiting Confirmation">
                <div class="kpi-top"><span class="kpi-label">Awaiting</span><div class="kpi-icon"><i class="ph ph-hourglass-medium"></i></div></div>
                <div class="kpi-value" id="kpiOrdAwaiting">—</div>
            </div>
            <div class="kpi-card kpi-compact" data-quick-status="Confirmed">
                <div class="kpi-top"><span class="kpi-label">Confirmed</span><div class="kpi-icon"><i class="ph ph-check-circle"></i></div></div>
                <div class="kpi-value" id="kpiOrdConfirmed">—</div>
            </div>
            <div class="kpi-card kpi-compact" data-quick-status="Preparing">
                <div class="kpi-top"><span class="kpi-label">Preparing</span><div class="kpi-icon"><i class="ph ph-cooking-pot"></i></div></div>
                <div class="kpi-value" id="kpiOrdPreparing">—</div>
            </div>
            <div class="kpi-card kpi-compact" data-quick-status="ready_or_out">
                <div class="kpi-top"><span class="kpi-label">Ready / Out</span><div class="kpi-icon"><i class="ph ph-moped"></i></div></div>
                <div class="kpi-value" id="kpiOrdReady">—</div>
            </div>
            <div class="kpi-card kpi-compact" data-quick-status="Completed">
                <div class="kpi-top"><span class="kpi-label">Completed</span><div class="kpi-icon"><i class="ph ph-seal-check"></i></div></div>
                <div class="kpi-value" id="kpiOrdCompleted">—</div>
            </div>
            <div class="kpi-card kpi-compact" data-quick-status="Cancelled">
                <div class="kpi-top"><span class="kpi-label">Cancelled</span><div class="kpi-icon"><i class="ph ph-x-circle"></i></div></div>
                <div class="kpi-value" id="kpiOrdCancelled">—</div>
            </div>
        </div>

        <section class="panel-card">
            <div class="toolbar">
                <div class="toolbar-search">
                    <i class="ph ph-magnifying-glass"></i>
                    <input type="search" id="orderSearchInput" placeholder="Search order #, customer name or phone...">
                </div>
                <div class="toolbar-filters">
                    <select id="orderStatusFilter" aria-label="Filter by order status">
                        <option value="all">All Statuses</option>
                        <option value="Awaiting Confirmation">Awaiting Confirmation</option>
                        <option value="Confirmed">Confirmed</option>
                        <option value="Preparing">Preparing</option>
                        <option value="Ready for Pickup">Ready for Pickup</option>
                        <option value="Out for Delivery">Out for Delivery</option>
                        <option value="ready_or_out">Ready / Out for Delivery</option>
                        <option value="Completed">Completed</option>
                        <option value="Cancelled">Cancelled</option>
                    </select>
                    <select id="orderPaymentFilter" aria-label="Filter by payment status">
                        <option value="all">All Payments</option>
                        <option value="Pending">Pending</option>
                        <option value="Partially Paid">Partially Paid</option>
                        <option value="Paid">Paid</option>
                        <option value="Refunded">Refunded</option>
                    </select>
                    <select id="orderFulfillmentFilter" aria-label="Filter by fulfillment">
                        <option value="all">Pickup &amp; Delivery</option>
                        <option value="pickup">Store Pickup</option>
                        <option value="delivery">Delivery</option>
                    </select>
                    <input type="date" id="orderDateFrom" aria-label="Order date from" title="From date">
                    <input type="date" id="orderDateTo" aria-label="Order date to" title="To date">
                    <select id="orderPageSize" aria-label="Rows per page">
                        <option value="10">10 / page</option>
                        <option value="20" selected>20 / page</option>
                        <option value="50">50 / page</option>
                    </select>
                    <button type="button" class="btn-outline" id="clearOrderFiltersBtn">Clear</button>
                    <button type="button" class="btn-icon" id="refreshOrdersBtn" title="Refresh orders"><i class="ph ph-arrow-clockwise"></i></button>
                </div>
            </div>

            <div class="table-scroll" id="ordersTableWrap">
                <div class="table-loading"><span class="spinner"></span><span>Loading orders...</span></div>
            </div>

            <div class="pagination-bar" id="ordersPagination" style="display:none;">
                <span id="ordersPaginationInfo">Page 1 of 1</span>
                <div class="pagination-controls">
                    <button type="button" class="btn-outline" id="ordersPrevBtn">Previous</button>
                    <button type="button" class="btn-outline" id="ordersNextBtn">Next</button>
                </div>
            </div>
        </section>

        <!-- Order Details Modal -->
        <div class="modal-backdrop" id="orderDetailBackdrop" role="dialog" aria-modal="true" aria-labelledby="orderDetailTitle">
            <div class="modal-dialog modal-lg">
                <div class="modal-header">
                    <div>
                        <h2 id="orderDetailTitle">Order Details</h2>
                        <span class="field-hint" id="orderDetailSubtitle"></span>
                    </div>
                    <div style="display:flex; align-items:center; gap:0.5rem;">
                        <button type="button" class="btn-outline btn-xs" id="printOrderSlipBtn"><i class="ph ph-printer"></i> Print</button>
                        <button type="button" class="btn-icon" id="closeOrderDetailBtn" aria-label="Close"><i class="ph ph-x"></i></button>
                    </div>
                </div>
                <div class="modal-body" id="orderDetailBody">
                    <div class="table-loading"><span class="spinner"></span><span>Loading order details...</span></div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn-outline" id="orderDetailCloseFooterBtn">Close</button>
                </div>
            </div>
        </div>
    `;
}

function renderSummary(summary) {
    if (!summary) return;
    document.getElementById('kpiOrdTotal').textContent = String(summary.total ?? 0);
    document.getElementById('kpiOrdAwaiting').textContent = String(summary.awaitingConfirmation ?? 0);
    document.getElementById('kpiOrdConfirmed').textContent = String(summary.confirmed ?? 0);
    document.getElementById('kpiOrdPreparing').textContent = String(summary.preparing ?? 0);
    document.getElementById('kpiOrdReady').textContent = String(summary.readyOrOut ?? 0);
    document.getElementById('kpiOrdCompleted').textContent = String(summary.completed ?? 0);
    document.getElementById('kpiOrdCancelled').textContent = String(summary.cancelled ?? 0);
}

function renderOrdersTable() {
    const wrap = document.getElementById('ordersTableWrap');
    const pagBar = document.getElementById('ordersPagination');
    const pagInfo = document.getElementById('ordersPaginationInfo');
    const prevBtn = document.getElementById('ordersPrevBtn');
    const nextBtn = document.getElementById('ordersNextBtn');
    if (!wrap) return;

    if (state.orders.length === 0) {
        const hasFilters = state.search || state.status !== 'all' || state.paymentStatus !== 'all' ||
            state.fulfillmentMethod !== 'all' || state.dateFrom || state.dateTo;
        wrap.innerHTML = `
            <div class="empty-state">
                <i class="ph ph-shopping-bag"></i>
                <h3>${hasFilters ? 'No matching orders found.' : 'No orders yet.'}</h3>
                <p>${hasFilters ? 'Try clearing or adjusting your search and filters.' : 'Orders submitted from the public website checkout will appear here automatically.'}</p>
            </div>
        `;
        pagBar.style.display = 'none';
        return;
    }

    const rows = state.orders.map(o => `
        <tr class="clickable-row" data-order-id="${escapeHTML(o.id)}">
            <td>
                <strong style="display:block; color:var(--text-primary);">${escapeHTML(o.orderNumber)}</strong>
                <span class="cell-sub">${o.itemCount} item${o.itemCount === 1 ? '' : 's'}</span>
            </td>
            <td>
                <strong style="display:block;">${escapeHTML(o.customerName)}</strong>
                ${o.customerId ? `<a class="inline-link" href="${escapeHTML(getOwnerPageUrl('customers.html'))}?customerId=${encodeURIComponent(o.customerId)}" onclick="event.stopPropagation()">View profile</a>` : ''}
            </td>
            <td style="white-space:nowrap;">${escapeHTML(o.phone || '—')}</td>
            <td style="white-space:nowrap; font-size:0.82rem; color:var(--text-muted);">${escapeHTML(formatDateTime(o.createdAt))}</td>
            <td>
                <span class="cat-pill">${o.fulfillmentMethod === 'delivery' ? 'Delivery' : 'Pickup'}</span>
            </td>
            <td style="white-space:nowrap; font-size:0.82rem;">${escapeHTML(o.requestedDate ? formatDateOnly(o.requestedDate) : '—')}</td>
            <td style="font-weight:700; white-space:nowrap;">${escapeHTML(formatINR(o.total))}</td>
            <td><span class="status-pill ${statusBadgeClass(o.status)}">${escapeHTML(o.status)}</span></td>
            <td><span class="status-pill ${paymentBadgeClass(o.paymentStatus)}">${escapeHTML(o.paymentStatus)}</span></td>
            <td style="text-align:right; white-space:nowrap;">
                <button type="button" class="btn-outline btn-xs" data-action="view" data-order-id="${escapeHTML(o.id)}">
                    View
                </button>
            </td>
        </tr>
    `).join('');

    wrap.innerHTML = `
        <table class="data-table">
            <thead>
                <tr>
                    <th>Order #</th>
                    <th>Customer</th>
                    <th>Phone</th>
                    <th>Order Date</th>
                    <th>Fulfillment</th>
                    <th>Preferred Date</th>
                    <th>Total</th>
                    <th>Status</th>
                    <th>Payment</th>
                    <th style="text-align:right;">Actions</th>
                </tr>
            </thead>
            <tbody>${rows}</tbody>
        </table>
    `;

    const p = state.pagination;
    pagBar.style.display = p.totalItems > p.pageSize || p.totalPages > 1 ? 'flex' : 'none';
    pagInfo.textContent = `Showing ${state.orders.length} of ${p.totalItems} order${p.totalItems === 1 ? '' : 's'} (Page ${p.page} of ${p.totalPages})`;
    prevBtn.disabled = p.page <= 1;
    nextBtn.disabled = p.page >= p.totalPages;

    wrap.querySelectorAll('[data-order-id]').forEach(el => {
        el.addEventListener('click', () => {
            openOrderDetail(el.dataset.orderId);
        });
    });
}

async function fetchOrders() {
    const wrap = document.getElementById('ordersTableWrap');
    if (wrap) {
        wrap.innerHTML = '<div class="table-loading"><span class="spinner"></span><span>Loading orders...</span></div>';
    }

    const params = new URLSearchParams({
        page: String(state.page),
        pageSize: String(state.pageSize)
    });
    if (state.search) params.set('search', state.search);
    if (state.status !== 'all') params.set('status', state.status);
    if (state.paymentStatus !== 'all') params.set('paymentStatus', state.paymentStatus);
    if (state.fulfillmentMethod !== 'all') params.set('fulfillmentMethod', state.fulfillmentMethod);
    if (state.dateFrom) params.set('dateFrom', state.dateFrom);
    if (state.dateTo) params.set('dateTo', state.dateTo);

    try {
        const data = await adminFetch(`/api/admin/list-orders?${params.toString()}`);
        state.orders = data.orders || [];
        state.summary = data.summary || null;
        state.pagination = data.pagination || state.pagination;
        renderSummary(state.summary);
        renderOrdersTable();
    } catch (err) {
        if (wrap) {
            wrap.innerHTML = `
                <div class="empty-state">
                    <i class="ph ph-warning-circle"></i>
                    <h3>Unable to load orders</h3>
                    <p>${escapeHTML(err.message || 'Please try again.')}</p>
                    <button type="button" class="btn-outline" id="retryOrdersBtn"><i class="ph ph-arrow-clockwise"></i> Retry</button>
                </div>
            `;
            document.getElementById('retryOrdersBtn')?.addEventListener('click', fetchOrders);
        }
    }
}

function renderOrderDetailModal() {
    const o = state.activeOrder;
    const allowed = state.allowedNextStatuses || [];
    const body = document.getElementById('orderDetailBody');
    document.getElementById('orderDetailTitle').textContent = `Order ${o.orderNumber}`;
    document.getElementById('orderDetailSubtitle').textContent = `Placed ${formatDateTime(o.createdAt)} • Source: ${o.source || 'website_whatsapp'}`;

    const itemsRows = (o.items || []).map(item => {
        const imgUrl = item.image ? resolvePreviewUrl(item.image) : '';
        return `
            <tr>
                <td>
                    <div class="product-cell">
                        ${imgUrl ? `<img class="thumb-img" src="${escapeHTML(imgUrl)}" alt="${escapeHTML(item.name)}" onerror="this.style.visibility='hidden'">` : ''}
                        <div class="product-cell-meta">
                            <strong>${escapeHTML(item.name)}</strong>
                            <span>${escapeHTML(item.variantName || item.categoryName || '')}</span>
                        </div>
                    </div>
                </td>
                <td style="text-align:center;">${escapeHTML(item.qty)}</td>
                <td style="text-align:right;">${escapeHTML(formatINR(item.unitPrice))}</td>
                <td style="text-align:right; font-weight:600;">${escapeHTML(formatINR(item.lineTotal))}</td>
            </tr>
        `;
    }).join('');

    const statusOptionsHTML = allowed.map(st => `<option value="${escapeHTML(st)}">${escapeHTML(st)}</option>`).join('');
    const telHref = `tel:${String(o.phone || '').replace(/[^\d+]/g, '')}`;
    const waHref = buildWhatsAppHref(o.phone, o.orderNumber);

    const historyHTML = [...(o.statusHistory || [])].reverse().map(h => `
        <div class="timeline-entry">
            <div class="timeline-dot"></div>
            <div class="timeline-content">
                <div class="timeline-head">
                    <span class="status-pill ${statusBadgeClass(h.status)}">${escapeHTML(h.status)}</span>
                    <span class="cell-sub">${escapeHTML(formatDateTime(h.changedAt))}</span>
                </div>
                ${h.previousStatus ? `<p class="cell-sub">From <strong>${escapeHTML(h.previousStatus)}</strong></p>` : ''}
                ${h.note ? `<p style="font-size:0.84rem; margin-top:0.2rem;">${escapeHTML(h.note)}</p>` : ''}
                <p class="cell-sub">By: ${escapeHTML(h.changedBy || 'system')}</p>
            </div>
        </div>
    `).join('') || '<p class="cell-sub">No history recorded yet.</p>';

    const payHistoryHTML = [...(o.paymentHistory || [])].reverse().map(p => `
        <div class="pay-history-row">
            <div>
                <strong>${p.type === 'refund' ? 'Refund' : 'Payment'} — ${escapeHTML(formatINR(p.amount))}</strong>
                <span class="cell-sub" style="display:block;">${escapeHTML(p.method)} • ${escapeHTML(formatDateTime(p.paymentDate || p.recordedAt))}${p.note ? ` • ${escapeHTML(p.note)}` : ''}</span>
            </div>
            <span class="status-pill ${p.type === 'refund' ? 'badge-pay-refunded' : 'badge-pay-paid'}">${escapeHTML(p.type)}</span>
        </div>
    `).join('') || '<p class="cell-sub">No payments recorded yet. Opening WhatsApp does not mark an order as paid.</p>';

    body.innerHTML = `
        <div class="detail-grid">
            <div class="detail-card">
                <h4><i class="ph ph-user"></i> Customer &amp; Contact</h4>
                <p><strong>${escapeHTML(o.customerName)}</strong></p>
                <p>${escapeHTML(o.phone || '—')}</p>
                ${o.email ? `<p>${escapeHTML(o.email)}</p>` : ''}
                <div class="detail-actions-row">
                    <a class="btn-outline btn-xs" href="${escapeHTML(telHref)}"><i class="ph ph-phone"></i> Call</a>
                    <a class="btn-outline btn-xs" href="${escapeHTML(waHref)}" target="_blank" rel="noopener noreferrer"><i class="ph ph-whatsapp-logo"></i> WhatsApp</a>
                    ${o.customerId ? `<a class="btn-outline btn-xs" href="${escapeHTML(getOwnerPageUrl('customers.html'))}?customerId=${encodeURIComponent(o.customerId)}"><i class="ph ph-user-circle"></i> Profile</a>` : ''}
                </div>
            </div>

            <div class="detail-card">
                <h4><i class="ph ph-moped"></i> Fulfillment &amp; Schedule</h4>
                <p><strong>Method:</strong> ${o.fulfillmentMethod === 'delivery' ? 'Delivery' : 'Store Pickup'}</p>
                <p><strong>Preferred Date:</strong> ${escapeHTML(o.requestedDate ? formatDateOnly(o.requestedDate) : 'Not specified')}</p>
                <p><strong>Preferred Time:</strong> ${escapeHTML(o.requestedTime || 'Not specified')}</p>
                ${o.fulfillmentMethod === 'delivery' ? `<p><strong>Address:</strong> ${escapeHTML(o.deliveryAddress || '—')}</p>` : ''}
                ${o.customerInstructions ? `<p><strong>Instructions:</strong> ${escapeHTML(o.customerInstructions)}</p>` : ''}
            </div>
        </div>

        <div class="detail-section">
            <h4><i class="ph ph-shopping-bag"></i> Order Items (Snapshot)</h4>
            <div class="table-scroll">
                <table class="data-table compact-table">
                    <thead>
                        <tr><th>Item</th><th style="text-align:center;">Qty</th><th style="text-align:right;">Unit</th><th style="text-align:right;">Subtotal</th></tr>
                    </thead>
                    <tbody>${itemsRows}</tbody>
                    <tfoot>
                        <tr>
                            <td colspan="3" style="text-align:right; font-weight:600;">Subtotal</td>
                            <td style="text-align:right; font-weight:600;">${escapeHTML(formatINR(o.subtotal))}</td>
                        </tr>
                        ${o.discount > 0 ? `<tr><td colspan="3" style="text-align:right; color:#065F46;">Discount${o.appliedPromotion?.code ? ` (${escapeHTML(o.appliedPromotion.code)})` : ''}</td><td style="text-align:right; color:#065F46;">−${escapeHTML(formatINR(o.discount))}</td></tr>` : ''}
                        <tr>
                            <td colspan="3" style="text-align:right; font-weight:700; font-size:0.98rem;">Order Total</td>
                            <td style="text-align:right; font-weight:700; font-size:0.98rem; color:var(--accent-gold);">${escapeHTML(formatINR(o.total))}</td>
                        </tr>
                    </tfoot>
                </table>
            </div>
        </div>

        <div class="detail-grid">
            <div class="detail-card">
                <h4><i class="ph ph-arrows-clockwise"></i> Order Status</h4>
                <div style="margin-bottom:0.75rem;">
                    <span class="status-pill ${statusBadgeClass(o.status)}">${escapeHTML(o.status)}</span>
                    ${o.cancellationReason ? `<p class="cell-sub" style="margin-top:0.35rem;"><strong>Reason:</strong> ${escapeHTML(o.cancellationReason)}</p>` : ''}
                </div>
                ${allowed.length > 0 ? `
                    <div class="form-field-plain" style="margin-bottom:0.55rem;">
                        <label for="nextOrderStatusSelect">Move to Status</label>
                        <select id="nextOrderStatusSelect">${statusOptionsHTML}</select>
                    </div>
                    <div class="form-field-plain" id="cancelReasonWrap" style="display:none; margin-bottom:0.55rem;">
                        <label for="cancelReasonInput">Cancellation Reason *</label>
                        <input type="text" id="cancelReasonInput" maxlength="500" placeholder="Required when cancelling...">
                    </div>
                    <div class="form-field-plain" style="margin-bottom:0.65rem;">
                        <label for="statusNoteInput">Optional Status Note</label>
                        <input type="text" id="statusNoteInput" maxlength="500" placeholder="Optional note for history">
                    </div>
                    <button type="button" class="btn-primary-sm" id="applyStatusBtn">Update Status</button>
                ` : `<p class="cell-sub">This order is in a terminal state (${escapeHTML(o.status)}) and cannot be transitioned further.</p>`}
            </div>

            <div class="detail-card">
                <h4><i class="ph ph-wallet"></i> Payment Tracking</h4>
                <div class="pay-summary-strip">
                    <div><span class="cell-sub">Status</span><div><span class="status-pill ${paymentBadgeClass(o.paymentStatus)}">${escapeHTML(o.paymentStatus)}</span></div></div>
                    <div><span class="cell-sub">Paid</span><div><strong>${escapeHTML(formatINR(o.amountPaid))}</strong></div></div>
                    <div><span class="cell-sub">Balance</span><div><strong>${escapeHTML(formatINR(o.balanceDue))}</strong></div></div>
                </div>

                ${(o.status !== 'Cancelled' && o.balanceDue > 0) || o.amountPaid > 0 ? `
                    <form id="recordPaymentForm" class="payment-form">
                        <div class="form-grid-2" style="gap:0.5rem;">
                            <div class="form-field-plain" style="margin-bottom:0.45rem;">
                                <label for="payType">Type</label>
                                <select id="payType">
                                    ${o.status !== 'Cancelled' && o.balanceDue > 0 ? '<option value="payment">Record Payment</option>' : ''}
                                    ${o.amountPaid > 0 ? '<option value="refund">Record Refund</option>' : ''}
                                </select>
                            </div>
                            <div class="form-field-plain" style="margin-bottom:0.45rem;">
                                <label for="payAmount">Amount (₹)</label>
                                <input type="number" id="payAmount" min="1" step="1" required placeholder="${o.balanceDue > 0 ? o.balanceDue : o.amountPaid}">
                            </div>
                        </div>
                        <div class="form-grid-2" style="gap:0.5rem;">
                            <div class="form-field-plain" style="margin-bottom:0.45rem;">
                                <label for="payMethod">Method</label>
                                <select id="payMethod">${PAYMENT_METHODS.map(m => `<option value="${m}">${m}</option>`).join('')}</select>
                            </div>
                            <div class="form-field-plain" style="margin-bottom:0.45rem;">
                                <label for="payNote">Reference / Note</label>
                                <input type="text" id="payNote" maxlength="200" placeholder="e.g., UPI ref #">
                            </div>
                        </div>
                        <button type="submit" class="btn-primary-sm" id="savePaymentBtn">Save Payment Entry</button>
                    </form>
                ` : ''}

                <div style="margin-top:0.85rem;">
                    <strong style="font-size:0.78rem; text-transform:uppercase; letter-spacing:0.05em; color:var(--text-muted);">Payment History</strong>
                    <div class="pay-history-list">${payHistoryHTML}</div>
                </div>
            </div>
        </div>

        <div class="detail-grid">
            <div class="detail-card">
                <h4><i class="ph ph-note-pencil"></i> Internal Notes</h4>
                <div class="form-field-plain" style="margin-bottom:0.6rem;">
                    <textarea id="orderInternalNotesInput" rows="3" maxlength="2000" placeholder="Private bakery notes (not visible to customer)...">${escapeHTML(o.internalNotes || '')}</textarea>
                </div>
                <button type="button" class="btn-outline btn-xs" id="saveOrderNotesBtn">Save Notes</button>
            </div>

            <div class="detail-card">
                <h4><i class="ph ph-clock-counter-clockwise"></i> Status History</h4>
                <div class="timeline-list">${historyHTML}</div>
            </div>
        </div>

        ${state.actorRole === 'owner' ? `
        <div class="detail-card" style="margin-top:1rem; border-color: rgba(185,28,28,0.35); background:#FEF2F2;">
            <h4 style="color:var(--status-danger);"><i class="ph ph-trash"></i> Danger Zone — Delete Order Permanently</h4>
            <p style="font-size:0.84rem; color:#7F1D1D; margin-bottom:0.65rem;">
                Removes order <strong>${escapeHTML(o.orderNumber)}</strong> completely, including its items, status history, payment history, and revenue contribution. This cannot be undone.
            </p>
            <label class="toggle-label" style="margin-bottom:0.75rem; font-size:0.82rem; color:#7F1D1D;">
                <input type="checkbox" id="deleteOrphanCustomerChk" checked>
                Also remove the customer profile if this is their only order
            </label>
            <div>
                <button type="button" class="btn-danger-sm" id="deleteOrderPermanentBtn">
                    <i class="ph ph-trash"></i> Delete Order Completely
                </button>
            </div>
        </div>
        ` : ''}
    `;

    // Wire status change controls
    const statusSel = document.getElementById('nextOrderStatusSelect');
    const cancelWrap = document.getElementById('cancelReasonWrap');
    statusSel?.addEventListener('change', () => {
        if (cancelWrap) cancelWrap.style.display = statusSel.value === 'Cancelled' ? 'block' : 'none';
    });
    if (statusSel && cancelWrap) {
        cancelWrap.style.display = statusSel.value === 'Cancelled' ? 'block' : 'none';
    }

    document.getElementById('applyStatusBtn')?.addEventListener('click', handleStatusUpdate);
    document.getElementById('recordPaymentForm')?.addEventListener('submit', handleRecordPayment);
    document.getElementById('saveOrderNotesBtn')?.addEventListener('click', handleSaveNotes);
    document.getElementById('deleteOrderPermanentBtn')?.addEventListener('click', handleDeleteOrderPermanent);
}

async function handleDeleteOrderPermanent() {
    const o = state.activeOrder;
    if (!o) return;

    const ok = await showConfirmDialog({
        title: `Permanently Delete ${o.orderNumber}?`,
        message: `This will completely erase order ${o.orderNumber}, all of its status history, payment history, and remove its amount from Today's / Monthly / Total Revenue. Ideal for removing test orders. This action cannot be undone.`,
        confirmLabel: 'Yes, Delete Completely',
        danger: true
    });
    if (!ok) return;

    const deleteOrphanCustomer = document.getElementById('deleteOrphanCustomerChk')?.checked !== false;
    const btn = document.getElementById('deleteOrderPermanentBtn');
    if (btn) btn.disabled = true;

    try {
        const res = await adminFetch('/api/admin/delete-order', {
            method: 'POST',
            body: {
                orderId: o.id,
                confirmOrderNumber: o.orderNumber,
                deleteOrphanCustomer
            }
        });
        showToast(
            res.customerDeleted
                ? `Order ${o.orderNumber} and its test customer profile were deleted completely.`
                : `Order ${o.orderNumber} was deleted completely.`
        );
        closeOrderDetail();
        await fetchOrders();
    } catch (err) {
        showToast(err.message, 'error');
        if (btn) btn.disabled = false;
    }
}

async function handleStatusUpdate() {
    const o = state.activeOrder;
    const statusSel = document.getElementById('nextOrderStatusSelect');
    const reasonInput = document.getElementById('cancelReasonInput');
    const noteInput = document.getElementById('statusNoteInput');
    if (!o || !statusSel) return;

    const nextStatus = statusSel.value;
    const cancellationReason = (reasonInput?.value || '').trim();
    const note = (noteInput?.value || '').trim();

    if (nextStatus === 'Cancelled' && cancellationReason.length < 3) {
        showToast('Please enter a cancellation reason (min 3 characters).', 'error');
        reasonInput?.focus();
        return;
    }

    const confirmed = await showConfirmDialog({
        title: `Update status to "${nextStatus}"?`,
        message: nextStatus === 'Cancelled'
            ? `Order ${o.orderNumber} will be cancelled and kept in history. Cancelled orders cannot be marked Completed.`
            : nextStatus === 'Completed'
                ? `Order ${o.orderNumber} (${formatINR(o.total)}) will be marked Completed and added to customer completed spend.`
                : `Move order ${o.orderNumber} from "${o.status}" to "${nextStatus}"?`,
        confirmLabel: nextStatus === 'Cancelled' ? 'Cancel Order' : 'Confirm Update',
        danger: nextStatus === 'Cancelled'
    });
    if (!confirmed) return;

    const btn = document.getElementById('applyStatusBtn');
    btn.disabled = true;
    try {
        const res = await adminFetch('/api/admin/update-order-status', {
            method: 'POST',
            body: { orderId: o.id, status: nextStatus, cancellationReason, note }
        });
        state.activeOrder = { ...res.order, items: mergeItemImages(o.items, res.order.items) };
        state.allowedNextStatuses = res.allowedNextStatuses || [];
        renderOrderDetailModal();
        showToast(`Order moved to ${nextStatus}.`);
        await fetchOrders();
    } catch (err) {
        showToast(err.message || 'Could not update status.', 'error');
        btn.disabled = false;
    }
}

function mergeItemImages(prevItems = [], nextItems = []) {
    const map = new Map(prevItems.map(i => [i.cartId || i.productId, i.image || '']));
    return nextItems.map(i => ({ ...i, image: i.image || map.get(i.cartId || i.productId) || '' }));
}

async function handleRecordPayment(e) {
    e.preventDefault();
    const o = state.activeOrder;
    if (!o) return;

    const type = document.getElementById('payType').value;
    const amount = Number(document.getElementById('payAmount').value);
    const method = document.getElementById('payMethod').value;
    const note = (document.getElementById('payNote').value || '').trim();

    if (!Number.isFinite(amount) || amount <= 0) {
        showToast('Enter a valid positive amount.', 'error');
        return;
    }

    const confirmed = await showConfirmDialog({
        title: type === 'refund' ? 'Record Refund?' : 'Record Manual Payment?',
        message: `Record ${type} of ${formatINR(amount)} (${method}) on order ${o.orderNumber}?`,
        confirmLabel: 'Save Entry',
        danger: type === 'refund'
    });
    if (!confirmed) return;

    const btn = document.getElementById('savePaymentBtn');
    btn.disabled = true;
    try {
        const res = await adminFetch('/api/admin/update-payment', {
            method: 'POST',
            body: { orderId: o.id, type, amount, method, note }
        });
        state.activeOrder = { ...res.order, items: mergeItemImages(o.items, res.order.items) };
        renderOrderDetailModal();
        showToast(type === 'refund' ? 'Refund recorded.' : 'Payment recorded.');
        await fetchOrders();
    } catch (err) {
        showToast(err.message || 'Could not save payment.', 'error');
        btn.disabled = false;
    }
}

async function handleSaveNotes() {
    const o = state.activeOrder;
    if (!o) return;
    const internalNotes = document.getElementById('orderInternalNotesInput').value.trim();
    const btn = document.getElementById('saveOrderNotesBtn');
    btn.disabled = true;
    try {
        const res = await adminFetch('/api/admin/update-order-notes', {
            method: 'POST',
            body: { orderId: o.id, internalNotes }
        });
        state.activeOrder = { ...res.order, items: mergeItemImages(o.items, res.order.items) };
        showToast('Internal notes saved.');
    } catch (err) {
        showToast(err.message || 'Could not save notes.', 'error');
    } finally {
        btn.disabled = false;
    }
}

async function openOrderDetail(orderId) {
    const backdrop = document.getElementById('orderDetailBackdrop');
    const body = document.getElementById('orderDetailBody');
    backdrop.classList.add('open');
    body.innerHTML = '<div class="table-loading"><span class="spinner"></span><span>Loading order details...</span></div>';

    try {
        const data = await adminFetch(`/api/admin/get-order?id=${encodeURIComponent(orderId)}`);
        state.activeOrder = data.order;
        state.allowedNextStatuses = data.allowedNextStatuses || [];
        renderOrderDetailModal();
    } catch (err) {
        body.innerHTML = `<div class="empty-state"><i class="ph ph-warning-circle"></i><h3>Could not load order</h3><p>${escapeHTML(err.message)}</p></div>`;
    }
}

function closeOrderDetail() {
    document.getElementById('orderDetailBackdrop')?.classList.remove('open');
    state.activeOrder = null;
}

function wireOrdersEvents() {
    document.querySelectorAll('#ordersKpiGrid [data-quick-status]').forEach(card => {
        card.style.cursor = 'pointer';
        card.addEventListener('click', () => {
            state.status = card.dataset.quickStatus;
            state.page = 1;
            document.getElementById('orderStatusFilter').value = state.status;
            fetchOrders();
        });
    });

    document.getElementById('orderSearchInput')?.addEventListener('input', (e) => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
            state.search = e.target.value.trim();
            state.page = 1;
            fetchOrders();
        }, 280);
    });

    document.getElementById('orderStatusFilter')?.addEventListener('change', (e) => {
        state.status = e.target.value;
        state.page = 1;
        fetchOrders();
    });
    document.getElementById('orderPaymentFilter')?.addEventListener('change', (e) => {
        state.paymentStatus = e.target.value;
        state.page = 1;
        fetchOrders();
    });
    document.getElementById('orderFulfillmentFilter')?.addEventListener('change', (e) => {
        state.fulfillmentMethod = e.target.value;
        state.page = 1;
        fetchOrders();
    });
    document.getElementById('orderDateFrom')?.addEventListener('change', (e) => {
        state.dateFrom = e.target.value;
        state.page = 1;
        fetchOrders();
    });
    document.getElementById('orderDateTo')?.addEventListener('change', (e) => {
        state.dateTo = e.target.value;
        state.page = 1;
        fetchOrders();
    });
    document.getElementById('orderPageSize')?.addEventListener('change', (e) => {
        state.pageSize = Number(e.target.value) || 20;
        state.page = 1;
        fetchOrders();
    });

    document.getElementById('clearOrderFiltersBtn')?.addEventListener('click', () => {
        state.search = '';
        state.status = 'all';
        state.paymentStatus = 'all';
        state.fulfillmentMethod = 'all';
        state.dateFrom = '';
        state.dateTo = '';
        state.page = 1;
        document.getElementById('orderSearchInput').value = '';
        document.getElementById('orderStatusFilter').value = 'all';
        document.getElementById('orderPaymentFilter').value = 'all';
        document.getElementById('orderFulfillmentFilter').value = 'all';
        document.getElementById('orderDateFrom').value = '';
        document.getElementById('orderDateTo').value = '';
        fetchOrders();
    });

    document.getElementById('refreshOrdersBtn')?.addEventListener('click', fetchOrders);
    document.getElementById('ordersPrevBtn')?.addEventListener('click', () => {
        if (state.page > 1) { state.page--; fetchOrders(); }
    });
    document.getElementById('ordersNextBtn')?.addEventListener('click', () => {
        if (state.page < state.pagination.totalPages) { state.page++; fetchOrders(); }
    });

    document.getElementById('closeOrderDetailBtn')?.addEventListener('click', closeOrderDetail);
    document.getElementById('orderDetailCloseFooterBtn')?.addEventListener('click', closeOrderDetail);
    document.getElementById('orderDetailBackdrop')?.addEventListener('click', (e) => {
        if (e.target.id === 'orderDetailBackdrop') closeOrderDetail();
    });
    document.getElementById('printOrderSlipBtn')?.addEventListener('click', () => window.print());

    // Open direct order if linked via ?orderId=...
    const params = new URLSearchParams(window.location.search);
    const linkedId = params.get('orderId');
    if (linkedId) {
        openOrderDetail(linkedId);
    }
}

initOwnerPage({
    activePageId: 'orders',
    pageTitle: 'Orders',
    pageSubtitle: 'Track orders, verify payments, update fulfillment status & view history',
    requiredPermission: PERMISSIONS.MANAGE_ORDERS,
    getContentHTML: getOrdersTemplate,
    onReady: async ({ profile }) => {
        state.actorRole = profile?.role || '';
        wireOrdersEvents();
        await fetchOrders();
    }
});
