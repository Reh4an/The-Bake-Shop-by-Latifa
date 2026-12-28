// Customers Management Controller (Phase 5)
// ALL reads & updates execute through authenticated /api/admin/* endpoints using Firebase Admin SDK.

import { initOwnerPage, showToast } from '/owner/js/shell.js';
import { adminFetch } from '/owner/js/admin-api.js';
import { PERMISSIONS } from '/shared/permissions.js';
import { escapeHTML, formatINR, formatDateTime, getOwnerPageUrl } from '/shared/utilities.js';

const state = {
    search: '',
    segment: 'all',
    sort: 'recent',
    page: 1,
    pageSize: 20,
    customers: [],
    summary: null,
    pagination: { page: 1, pageSize: 20, totalItems: 0, totalPages: 1 },
    activeCustomer: null,
    activeOrders: []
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

function getCustomersTemplate() {
    return `
        <div class="kpi-grid">
            <div class="kpi-card">
                <div class="kpi-top"><span class="kpi-label">Total Customers</span><div class="kpi-icon"><i class="ph ph-users"></i></div></div>
                <div class="kpi-value" id="kpiCustTotal">—</div>
                <div class="kpi-meta">Unique phone records</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-top"><span class="kpi-label">New Customers</span><div class="kpi-icon"><i class="ph ph-user-plus"></i></div></div>
                <div class="kpi-value" id="kpiCustNew">—</div>
                <div class="kpi-meta">1 order placed</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-top"><span class="kpi-label">Returning Customers</span><div class="kpi-icon"><i class="ph ph-repeat"></i></div></div>
                <div class="kpi-value" id="kpiCustReturning">—</div>
                <div class="kpi-meta">2+ orders placed</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-top"><span class="kpi-label">Total Orders</span><div class="kpi-icon"><i class="ph ph-shopping-bag"></i></div></div>
                <div class="kpi-value" id="kpiCustOrders">—</div>
                <div class="kpi-meta">Across all customers</div>
            </div>
        </div>

        <section class="panel-card">
            <div class="toolbar">
                <div class="toolbar-search">
                    <i class="ph ph-magnifying-glass"></i>
                    <input type="search" id="custSearchInput" placeholder="Search by name, phone or email...">
                </div>
                <div class="toolbar-filters">
                    <select id="custSegmentFilter" aria-label="Filter by customer segment">
                        <option value="all">All Customers</option>
                        <option value="new">New (1 order)</option>
                        <option value="returning">Returning (2+ orders)</option>
                    </select>
                    <select id="custSortSelect" aria-label="Sort customers">
                        <option value="recent">Recent Activity</option>
                        <option value="spending">Highest Completed Spend</option>
                        <option value="orders">Most Orders</option>
                        <option value="name">Name A–Z</option>
                    </select>
                    <select id="custPageSize" aria-label="Rows per page">
                        <option value="10">10 / page</option>
                        <option value="20" selected>20 / page</option>
                        <option value="50">50 / page</option>
                    </select>
                    <button type="button" class="btn-outline" id="clearCustFiltersBtn">Clear</button>
                    <button type="button" class="btn-icon" id="refreshCustBtn" title="Refresh customers"><i class="ph ph-arrow-clockwise"></i></button>
                </div>
            </div>

            <div class="table-scroll" id="customersTableWrap">
                <div class="table-loading"><span class="spinner"></span><span>Loading customers...</span></div>
            </div>

            <div class="pagination-bar" id="customersPagination" style="display:none;">
                <span id="customersPaginationInfo">Page 1 of 1</span>
                <div class="pagination-controls">
                    <button type="button" class="btn-outline" id="custPrevBtn">Previous</button>
                    <button type="button" class="btn-outline" id="custNextBtn">Next</button>
                </div>
            </div>
        </section>

        <!-- Customer Profile Modal -->
        <div class="modal-backdrop" id="custDetailBackdrop" role="dialog" aria-modal="true" aria-labelledby="custDetailTitle">
            <div class="modal-dialog modal-lg">
                <div class="modal-header">
                    <div>
                        <h2 id="custDetailTitle">Customer Profile</h2>
                        <span class="field-hint" id="custDetailSubtitle"></span>
                    </div>
                    <button type="button" class="btn-icon" id="closeCustDetailBtn" aria-label="Close"><i class="ph ph-x"></i></button>
                </div>
                <div class="modal-body" id="custDetailBody">
                    <div class="table-loading"><span class="spinner"></span><span>Loading profile...</span></div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn-outline" id="custDetailCloseFooterBtn">Close</button>
                </div>
            </div>
        </div>
    `;
}

function renderSummary(summary) {
    if (!summary) return;
    document.getElementById('kpiCustTotal').textContent = String(summary.totalCustomers ?? 0);
    document.getElementById('kpiCustNew').textContent = String(summary.newCustomers ?? 0);
    document.getElementById('kpiCustReturning').textContent = String(summary.returningCustomers ?? 0);
    document.getElementById('kpiCustOrders').textContent = String(summary.totalOrders ?? 0);
}

function renderCustomersTable() {
    const wrap = document.getElementById('customersTableWrap');
    const pagBar = document.getElementById('customersPagination');
    const pagInfo = document.getElementById('customersPaginationInfo');
    const prevBtn = document.getElementById('custPrevBtn');
    const nextBtn = document.getElementById('custNextBtn');
    if (!wrap) return;

    if (state.customers.length === 0) {
        const hasFilters = state.search || state.segment !== 'all';
        wrap.innerHTML = `
            <div class="empty-state">
                <i class="ph ph-users"></i>
                <h3>${hasFilters ? 'No matching customers found.' : 'No customers yet.'}</h3>
                <p>${hasFilters ? 'Try clearing your search or filters.' : 'Customer profiles are created automatically and deduplicated by phone number when orders are placed.'}</p>
            </div>
        `;
        pagBar.style.display = 'none';
        return;
    }

    const rows = state.customers.map(c => `
        <tr class="clickable-row" data-cust-id="${escapeHTML(c.id)}">
            <td>
                <strong style="display:block;">${escapeHTML(c.name)}</strong>
                <span class="cell-sub">${c.totalOrders >= 2 ? 'Returning' : 'New'}</span>
            </td>
            <td style="white-space:nowrap;">${escapeHTML(c.phone || '—')}</td>
            <td>${escapeHTML(c.email || '—')}</td>
            <td><strong>${escapeHTML(c.totalOrders)}</strong> <span class="cell-sub">(${escapeHTML(c.completedOrders)} done)</span></td>
            <td style="font-weight:700;">${escapeHTML(formatINR(c.totalCompletedSpend))}</td>
            <td style="font-size:0.8rem; color:var(--text-muted); white-space:nowrap;">${escapeHTML(formatDateTime(c.firstOrderAt))}</td>
            <td style="font-size:0.8rem; color:var(--text-muted); white-space:nowrap;">${escapeHTML(formatDateTime(c.lastOrderAt))}</td>
            <td style="text-align:right;">
                <button type="button" class="btn-outline btn-xs" data-cust-id="${escapeHTML(c.id)}">View</button>
            </td>
        </tr>
    `).join('');

    wrap.innerHTML = `
        <table class="data-table">
            <thead>
                <tr>
                    <th>Customer</th>
                    <th>Phone</th>
                    <th>Email</th>
                    <th>Orders</th>
                    <th>Completed Spend</th>
                    <th>First Order</th>
                    <th>Last Order</th>
                    <th style="text-align:right;">Actions</th>
                </tr>
            </thead>
            <tbody>${rows}</tbody>
        </table>
    `;

    const p = state.pagination;
    pagBar.style.display = p.totalItems > p.pageSize || p.totalPages > 1 ? 'flex' : 'none';
    pagInfo.textContent = `Showing ${state.customers.length} of ${p.totalItems} customer${p.totalItems === 1 ? '' : 's'} (Page ${p.page} of ${p.totalPages})`;
    prevBtn.disabled = p.page <= 1;
    nextBtn.disabled = p.page >= p.totalPages;

    wrap.querySelectorAll('[data-cust-id]').forEach(el => {
        el.addEventListener('click', () => openCustomerDetail(el.dataset.custId));
    });
}

async function fetchCustomers() {
    const wrap = document.getElementById('customersTableWrap');
    if (wrap) {
        wrap.innerHTML = '<div class="table-loading"><span class="spinner"></span><span>Loading customers...</span></div>';
    }

    const params = new URLSearchParams({
        page: String(state.page),
        pageSize: String(state.pageSize),
        sort: state.sort
    });
    if (state.search) params.set('search', state.search);
    if (state.segment !== 'all') params.set('segment', state.segment);

    try {
        const data = await adminFetch(`/api/admin/list-customers?${params.toString()}`);
        state.customers = data.customers || [];
        state.summary = data.summary || null;
        state.pagination = data.pagination || state.pagination;
        renderSummary(state.summary);
        renderCustomersTable();
    } catch (err) {
        if (wrap) {
            wrap.innerHTML = `
                <div class="empty-state">
                    <i class="ph ph-warning-circle"></i>
                    <h3>Unable to load customers</h3>
                    <p>${escapeHTML(err.message || 'Please try again.')}</p>
                    <button type="button" class="btn-outline" id="retryCustBtn"><i class="ph ph-arrow-clockwise"></i> Retry</button>
                </div>
            `;
            document.getElementById('retryCustBtn')?.addEventListener('click', fetchCustomers);
        }
    }
}

function renderCustomerDetailModal() {
    const c = state.activeCustomer;
    const orders = state.activeOrders || [];
    const body = document.getElementById('custDetailBody');
    document.getElementById('custDetailTitle').textContent = c.name || 'Customer Profile';
    document.getElementById('custDetailSubtitle').textContent = `${c.phone || ''} • ${c.totalOrders >= 2 ? 'Returning Customer' : 'New Customer'}`;

    const waDigits = String(c.phone || '').replace(/\D/g, '');
    const telHref = `tel:${String(c.phone || '').replace(/[^\d+]/g, '')}`;

    const orderRows = orders.map(o => `
        <tr class="clickable-row" onclick="window.location.href='${escapeHTML(getOwnerPageUrl('orders.html'))}?orderId=${encodeURIComponent(o.id)}'">
            <td><strong>${escapeHTML(o.orderNumber)}</strong></td>
            <td style="white-space:nowrap; font-size:0.8rem; color:var(--text-muted);">${escapeHTML(formatDateTime(o.createdAt))}</td>
            <td>${escapeHTML((o.items || []).map(i => `${i.name} ×${i.qty}`).join(', '))}</td>
            <td style="font-weight:700; white-space:nowrap;">${escapeHTML(formatINR(o.total))}</td>
            <td><span class="status-pill ${statusBadgeClass(o.status)}">${escapeHTML(o.status)}</span></td>
            <td><span class="cell-sub">${escapeHTML(o.paymentStatus)}</span></td>
        </tr>
    `).join('');

    body.innerHTML = `
        <div class="kpi-grid" style="margin-bottom:1.15rem;">
            <div class="kpi-card kpi-compact">
                <span class="kpi-label">Total Orders</span>
                <div class="kpi-value">${escapeHTML(c.totalOrders)}</div>
            </div>
            <div class="kpi-card kpi-compact">
                <span class="kpi-label">Completed</span>
                <div class="kpi-value">${escapeHTML(c.completedOrders)}</div>
            </div>
            <div class="kpi-card kpi-compact">
                <span class="kpi-label">Cancelled</span>
                <div class="kpi-value">${escapeHTML(c.cancelledOrders ?? 0)}</div>
            </div>
            <div class="kpi-card kpi-compact">
                <span class="kpi-label">Completed Spend</span>
                <div class="kpi-value" style="font-size:1.3rem;">${escapeHTML(formatINR(c.totalCompletedSpend))}</div>
            </div>
        </div>

        <div class="detail-grid">
            <div class="detail-card">
                <h4><i class="ph ph-identification-card"></i> Edit Customer Details</h4>
                <form id="editCustomerForm" novalidate>
                    <div class="form-field-plain">
                        <label for="editCustName">Full Name *</label>
                        <input type="text" id="editCustName" maxlength="120" required value="${escapeHTML(c.name)}">
                    </div>
                    <div class="form-field-plain">
                        <label>Phone Number (Unique Key)</label>
                        <input type="text" value="${escapeHTML(c.phone || '')}" disabled style="opacity:0.7;">
                        <span class="field-hint">Phone number is read-only to prevent duplicate customer records.</span>
                    </div>
                    <div class="form-field-plain">
                        <label for="editCustEmail">Email</label>
                        <input type="text" id="editCustEmail" maxlength="150" value="${escapeHTML(c.email || '')}" placeholder="Optional">
                    </div>
                    <div class="form-field-plain">
                        <label for="editCustAddress">Saved Address</label>
                        <textarea id="editCustAddress" rows="2" maxlength="400">${escapeHTML(c.address || '')}</textarea>
                    </div>
                    <div class="form-field-plain">
                        <label for="editCustNotes">Internal Notes</label>
                        <textarea id="editCustNotes" rows="2" maxlength="2000" placeholder="Allergies, preferences, VIP notes...">${escapeHTML(c.notes || '')}</textarea>
                    </div>
                    <div style="display:flex; gap:0.5rem; flex-wrap:wrap; align-items:center;">
                        <button type="submit" class="btn-primary-sm" id="saveCustomerBtn">Save Changes</button>
                        <a class="btn-outline btn-xs" href="${escapeHTML(telHref)}"><i class="ph ph-phone"></i> Call</a>
                        ${waDigits ? `<a class="btn-outline btn-xs" href="https://wa.me/${escapeHTML(waDigits)}" target="_blank" rel="noopener noreferrer"><i class="ph ph-whatsapp-logo"></i> WhatsApp</a>` : ''}
                    </div>
                </form>
            </div>

            <div class="detail-card">
                <h4><i class="ph ph-calendar-blank"></i> Activity Summary</h4>
                <p><strong>First Order:</strong> ${escapeHTML(formatDateTime(c.firstOrderAt))}</p>
                <p><strong>Most Recent Order:</strong> ${escapeHTML(formatDateTime(c.lastOrderAt))}</p>
                <p><strong>Active Orders Value:</strong> ${escapeHTML(formatINR(c.activeOrdersValue ?? 0))}</p>
                <p class="cell-sub" style="margin-top:0.65rem;">
                    Revenue totals include <strong>Completed</strong> orders only. Cancelled orders are excluded from completed spend and remain in history for transparency.
                </p>
            </div>
        </div>

        <div class="detail-section">
            <h4><i class="ph ph-clock-counter-clockwise"></i> Order History (${orders.length})</h4>
            ${orders.length === 0
                ? '<p class="cell-sub">No orders linked to this customer yet.</p>'
                : `<div class="table-scroll">
                       <table class="data-table compact-table">
                           <thead>
                               <tr><th>Order #</th><th>Date</th><th>Items</th><th>Total</th><th>Status</th><th>Payment</th></tr>
                           </thead>
                           <tbody>${orderRows}</tbody>
                       </table>
                   </div>`
            }
        </div>
    `;

    document.getElementById('editCustomerForm')?.addEventListener('submit', handleSaveCustomer);
}

async function handleSaveCustomer(e) {
    e.preventDefault();
    const c = state.activeCustomer;
    if (!c) return;

    const btn = document.getElementById('saveCustomerBtn');
    btn.disabled = true;
    try {
        const res = await adminFetch('/api/admin/update-customer', {
            method: 'POST',
            body: {
                customerId: c.id,
                name: document.getElementById('editCustName').value.trim(),
                email: document.getElementById('editCustEmail').value.trim(),
                address: document.getElementById('editCustAddress').value.trim(),
                notes: document.getElementById('editCustNotes').value.trim()
            }
        });
        state.activeCustomer = { ...c, ...res.customer };
        renderCustomerDetailModal();
        showToast('Customer profile updated.');
        await fetchCustomers();
    } catch (err) {
        showToast(err.message || 'Could not update customer.', 'error');
        btn.disabled = false;
    }
}

async function openCustomerDetail(customerId) {
    const backdrop = document.getElementById('custDetailBackdrop');
    const body = document.getElementById('custDetailBody');
    backdrop.classList.add('open');
    body.innerHTML = '<div class="table-loading"><span class="spinner"></span><span>Loading customer profile...</span></div>';

    try {
        const data = await adminFetch(`/api/admin/get-customer?id=${encodeURIComponent(customerId)}`);
        state.activeCustomer = data.customer;
        state.activeOrders = data.orders || [];
        renderCustomerDetailModal();
    } catch (err) {
        body.innerHTML = `<div class="empty-state"><i class="ph ph-warning-circle"></i><h3>Could not load customer</h3><p>${escapeHTML(err.message)}</p></div>`;
    }
}

function closeCustomerDetail() {
    document.getElementById('custDetailBackdrop')?.classList.remove('open');
    state.activeCustomer = null;
}

function wireCustomerEvents() {
    document.getElementById('custSearchInput')?.addEventListener('input', (e) => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
            state.search = e.target.value.trim();
            state.page = 1;
            fetchCustomers();
        }, 280);
    });

    document.getElementById('custSegmentFilter')?.addEventListener('change', (e) => {
        state.segment = e.target.value;
        state.page = 1;
        fetchCustomers();
    });
    document.getElementById('custSortSelect')?.addEventListener('change', (e) => {
        state.sort = e.target.value;
        state.page = 1;
        fetchCustomers();
    });
    document.getElementById('custPageSize')?.addEventListener('change', (e) => {
        state.pageSize = Number(e.target.value) || 20;
        state.page = 1;
        fetchCustomers();
    });
    document.getElementById('clearCustFiltersBtn')?.addEventListener('click', () => {
        state.search = '';
        state.segment = 'all';
        state.sort = 'recent';
        state.page = 1;
        document.getElementById('custSearchInput').value = '';
        document.getElementById('custSegmentFilter').value = 'all';
        document.getElementById('custSortSelect').value = 'recent';
        fetchCustomers();
    });
    document.getElementById('refreshCustBtn')?.addEventListener('click', fetchCustomers);
    document.getElementById('custPrevBtn')?.addEventListener('click', () => {
        if (state.page > 1) { state.page--; fetchCustomers(); }
    });
    document.getElementById('custNextBtn')?.addEventListener('click', () => {
        if (state.page < state.pagination.totalPages) { state.page++; fetchCustomers(); }
    });

    document.getElementById('closeCustDetailBtn')?.addEventListener('click', closeCustomerDetail);
    document.getElementById('custDetailCloseFooterBtn')?.addEventListener('click', closeCustomerDetail);
    document.getElementById('custDetailBackdrop')?.addEventListener('click', (e) => {
        if (e.target.id === 'custDetailBackdrop') closeCustomerDetail();
    });

    const params = new URLSearchParams(window.location.search);
    const linkedId = params.get('customerId');
    if (linkedId) {
        openCustomerDetail(linkedId);
    }
}

initOwnerPage({
    activePageId: 'customers',
    pageTitle: 'Customers',
    pageSubtitle: 'Private deduplicated customer directory & order history',
    requiredPermission: PERMISSIONS.MANAGE_CUSTOMERS,
    getContentHTML: getCustomersTemplate,
    onReady: async () => {
        wireCustomerEvents();
        await fetchCustomers();
    }
});
