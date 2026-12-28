// Overview Dashboard Controller — 100% real Firestore data.
// Features: Today's Revenue (with Close Day reset button), This Month's Revenue (auto-resets 1st of each month IST),
// Total Revenue, Orders & Custom Cake Enquiries (positioned above Recent Product Updates),
// and tabbed Order History, Daily / Closed-Day Revenue History, and Monthly Revenue History.

import {
    collection,
    query,
    getCountFromServer,
    getDocs,
    orderBy,
    limit
} from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js';
import { ensureFirebase } from '/shared/firebase-client.js';
import { initOwnerPage, showToast, showConfirmDialog } from '/owner/js/shell.js';
import { adminFetch } from '/owner/js/admin-api.js';
import { escapeHTML, formatINR, formatDateTime, getOwnerPageUrl } from '/shared/utilities.js';
import { resolvePreviewUrl } from '/owner/js/image-adapter.js';
import { hasPermission, PERMISSIONS } from '/shared/permissions.js';

let latestRevenue = null;
let latestOrders = [];
let activeHistoryTab = 'orders';

function fmtIstTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
    });
}

function getOverviewTemplate(profile) {
    const canAudit = hasPermission(profile, PERMISSIONS.VIEW_AUDIT_LOGS);
    return `
        <div class="kpi-grid" style="grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); margin-bottom: 1rem;">
            <div class="kpi-card" style="border-color: rgba(198,155,43,0.45); background: linear-gradient(135deg, #FFFDF8 0%, #FBF5E8 100%);">
                <div class="kpi-top">
                    <span class="kpi-label">Today's Revenue</span>
                    <div class="kpi-icon"><i class="ph ph-currency-inr"></i></div>
                </div>
                <div class="kpi-value" id="kpiTodayRevenue">—</div>
                <div class="kpi-meta" id="kpiTodayRevenueMeta">Collected today (IST)</div>
                <div style="margin-top: 0.75rem;">
                    <button type="button" class="btn-outline btn-xs" id="closeDayBtn" style="border-color: rgba(198,155,43,0.55); color:#6E5109;">
                        <i class="ph ph-lock-key"></i> Close Day &amp; Reset
                    </button>
                </div>
            </div>
            <div class="kpi-card" style="border-color: rgba(198,155,43,0.35);">
                <div class="kpi-top">
                    <span class="kpi-label">This Month's Revenue</span>
                    <div class="kpi-icon"><i class="ph ph-calendar-blank"></i></div>
                </div>
                <div class="kpi-value" id="kpiMonthRevenue">—</div>
                <div class="kpi-meta" id="kpiMonthRevenueMeta">Auto-resets every 1st (IST)</div>
            </div>
            <div class="kpi-card" style="border-color: rgba(198,155,43,0.35);">
                <div class="kpi-top">
                    <span class="kpi-label">Total Revenue</span>
                    <div class="kpi-icon"><i class="ph ph-wallet"></i></div>
                </div>
                <div class="kpi-value" id="kpiTotalRevenue">—</div>
                <div class="kpi-meta" id="kpiTotalRevenueMeta">All-time net collected</div>
            </div>
        </div>

        <div class="kpi-grid">
            <div class="kpi-card">
                <div class="kpi-top">
                    <span class="kpi-label">Total Products</span>
                    <div class="kpi-icon"><i class="ph ph-cookie"></i></div>
                </div>
                <div class="kpi-value" id="kpiTotalProducts">—</div>
                <div class="kpi-meta" id="kpiTotalProductsMeta">Loading catalog...</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-top">
                    <span class="kpi-label">Total Categories</span>
                    <div class="kpi-icon"><i class="ph ph-folders"></i></div>
                </div>
                <div class="kpi-value" id="kpiTotalCategories">—</div>
                <div class="kpi-meta" id="kpiTotalCategoriesMeta">Loading categories...</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-top">
                    <span class="kpi-label">Active Products</span>
                    <div class="kpi-icon"><i class="ph ph-check-circle"></i></div>
                </div>
                <div class="kpi-value" id="kpiActiveProducts">—</div>
                <div class="kpi-meta" id="kpiActiveProductsMeta">Published &amp; available</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-top">
                    <span class="kpi-label">Unavailable Products</span>
                    <div class="kpi-icon"><i class="ph ph-eye-slash"></i></div>
                </div>
                <div class="kpi-value" id="kpiUnavailableProducts">—</div>
                <div class="kpi-meta" id="kpiUnavailableProductsMeta">Paused or archived</div>
            </div>
        </div>

        <section class="panel-card" style="margin-bottom: 1.5rem;">
            <div class="panel-header">
                <h2>Quick Actions</h2>
            </div>
            <div class="panel-body">
                <div class="quick-actions">
                    <a class="quick-action-card" href="${escapeHTML(getOwnerPageUrl('orders.html'))}"><i class="ph ph-shopping-bag"></i> Manage Orders</a>
                    <a class="quick-action-card" href="${escapeHTML(getOwnerPageUrl('enquiries.html'))}"><i class="ph ph-cake"></i> Cake Enquiries</a>
                    <a class="quick-action-card" href="${escapeHTML(getOwnerPageUrl('customers.html'))}"><i class="ph ph-users"></i> Customers</a>
                    <a class="quick-action-card" href="${escapeHTML(getOwnerPageUrl('products.html'))}?action=new"><i class="ph ph-plus-circle"></i> Add Product</a>
                    <a class="quick-action-card" href="${escapeHTML(getOwnerPageUrl('analytics.html'))}"><i class="ph ph-chart-line-up"></i> Analytics &amp; Reports</a>
                </div>
            </div>
        </section>

        <div class="panel-grid" style="margin-bottom: 1.5rem;">
            <section class="panel-card">
                <div class="panel-header">
                    <h2>Orders</h2>
                    <a href="${escapeHTML(getOwnerPageUrl('orders.html'))}" class="btn-outline">View Orders</a>
                </div>
                <div class="panel-body" id="recentOrdersBody">
                    <div class="empty-state">
                        <i class="ph ph-shopping-bag"></i>
                        <h3>No orders yet.</h3>
                        <p>Live orders will appear here as soon as customers submit an order through checkout.</p>
                    </div>
                </div>
            </section>

            <section class="panel-card">
                <div class="panel-header">
                    <h2>Custom Cake Enquiries</h2>
                    <a href="${escapeHTML(getOwnerPageUrl('enquiries.html'))}" class="btn-outline">View Enquiries</a>
                </div>
                <div class="panel-body" id="recentEnquiriesBody">
                    <div class="empty-state">
                        <i class="ph ph-cake"></i>
                        <h3>No enquiries yet.</h3>
                        <p>Bespoke cake requests from the Custom Cake Designer will appear here automatically.</p>
                    </div>
                </div>
            </section>
        </div>

        <section class="panel-card" style="margin-bottom: 1.5rem;">
            <div class="tab-bar">
                <button type="button" class="tab-btn active" data-hist-tab="orders"><i class="ph ph-clock-counter-clockwise"></i> Order History</button>
                <button type="button" class="tab-btn" data-hist-tab="daily"><i class="ph ph-sun"></i> Today's Revenue History</button>
                <button type="button" class="tab-btn" data-hist-tab="monthly"><i class="ph ph-calendar"></i> Monthly Revenue History</button>
            </div>
            <div id="historyTabBody" class="table-scroll">
                <div class="table-loading"><span class="spinner"></span><span>Loading history...</span></div>
            </div>
        </section>

        <section class="panel-card" style="margin-bottom: 1.5rem;">
            <div class="panel-header">
                <h2>Recent Product Updates</h2>
                <a href="${escapeHTML(getOwnerPageUrl('products.html'))}" class="btn-outline">Manage Products</a>
            </div>
            <div class="table-scroll" id="recentProductsBody">
                <div class="table-loading">
                    <span class="spinner"></span>
                    <span>Loading recent updates from Firestore...</span>
                </div>
            </div>
        </section>

        ${canAudit ? `
        <section class="panel-card">
            <div class="panel-header">
                <h2>Owner Access Summary</h2>
                <span class="role-badge"><i class="ph ph-crown"></i><span>Owner Only</span></span>
            </div>
            <div class="panel-body" style="color:var(--text-secondary); font-size:0.9rem;">
                You are signed in with full <strong>Owner</strong> privileges. Closing a day archives a permanent snapshot in <code>dailyCloses</code> and logs the action in <code>auditLogs</code> without deleting any orders.
            </div>
        </section>` : ''}
    `;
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

function renderRevenueKPIs(rev) {
    const set = (id, metaId, val, meta) => {
        const el = document.getElementById(id);
        const m = document.getElementById(metaId);
        if (el) el.textContent = rev ? formatINR(val) : '—';
        if (m) m.textContent = meta;
    };

    if (!rev) {
        set('kpiTodayRevenue', 'kpiTodayRevenueMeta', 0, 'Unable to load revenue');
        set('kpiMonthRevenue', 'kpiMonthRevenueMeta', 0, 'Unable to load revenue');
        set('kpiTotalRevenue', 'kpiTotalRevenueMeta', 0, 'Unable to load revenue');
        return;
    }

    const sinceTxt = rev.isAfterManualClose
        ? `Reset at ${fmtIstTime(rev.openedAt)}`
        : 'Since 12:00 AM IST';
    set(
        'kpiTodayRevenue',
        'kpiTodayRevenueMeta',
        rev.today.netRevenue,
        `${rev.today.ordersCount} order${rev.today.ordersCount === 1 ? '' : 's'} • ${sinceTxt}`
    );
    set(
        'kpiMonthRevenue',
        'kpiMonthRevenueMeta',
        rev.thisMonth.netRevenue,
        `${rev.currentMonthLabel} • Auto-resets ${rev.nextMonthResetLabel}`
    );
    set(
        'kpiTotalRevenue',
        'kpiTotalRevenueMeta',
        rev.total.netRevenue,
        `${rev.total.ordersCount} total order${rev.total.ordersCount === 1 ? '' : 's'} • Net collected`
    );
}

function renderHistoryTab() {
    const body = document.getElementById('historyTabBody');
    if (!body) return;

    if (activeHistoryTab === 'orders') {
        if (latestOrders.length === 0) {
            body.innerHTML = `<div class="empty-state"><i class="ph ph-shopping-bag"></i><h3>No order history yet.</h3><p>Every order placed from the menu appears here with its latest status and payment.</p></div>`;
            return;
        }
        const rows = latestOrders.map(o => `
            <tr class="clickable-row" onclick="window.location.href='${escapeHTML(getOwnerPageUrl('orders.html'))}?orderId=${encodeURIComponent(o.id)}'">
                <td><strong>${escapeHTML(o.orderNumber || o.id)}</strong></td>
                <td>${escapeHTML(o.customerName || 'Customer')}</td>
                <td><span class="cat-pill">${escapeHTML(o.status || 'Awaiting Confirmation')}</span></td>
                <td><span class="cat-pill">${escapeHTML(o.paymentStatus || 'Pending')}</span></td>
                <td style="font-weight:600;">${escapeHTML(formatINR(o.total))}</td>
                <td style="color:var(--text-muted); font-size:0.82rem; white-space:nowrap;">${escapeHTML(formatDateTime(o.createdAt))}</td>
            </tr>
        `).join('');
        body.innerHTML = `
            <table class="data-table">
                <thead>
                    <tr>
                        <th>Order #</th>
                        <th>Customer</th>
                        <th>Order Status</th>
                        <th>Payment</th>
                        <th>Total</th>
                        <th>Placed At</th>
                    </tr>
                </thead>
                <tbody>${rows}</tbody>
            </table>
        `;
        return;
    }

    if (activeHistoryTab === 'daily') {
        const closed = latestRevenue?.closedDays || [];
        const daily = latestRevenue?.dailyHistory || [];

        const closedRows = closed.map(c => `
            <tr>
                <td><strong>${escapeHTML(c.dateKey)}</strong></td>
                <td style="font-size:0.82rem; color:var(--text-muted);">${escapeHTML(fmtIstTime(c.openedAt))} → ${escapeHTML(fmtIstTime(c.closedAt))}</td>
                <td>${c.ordersCount}</td>
                <td>${escapeHTML(formatINR(c.collectedPayments))}</td>
                <td>${escapeHTML(formatINR(c.refunds))}</td>
                <td style="font-weight:700; color:var(--accent-gold);">${escapeHTML(formatINR(c.netRevenue))}</td>
                <td style="font-size:0.8rem; color:var(--text-muted);">${escapeHTML(c.closedByEmail || '—')}</td>
            </tr>
        `).join('');

        const dailyRows = daily.map(d => `
            <tr>
                <td><strong>${escapeHTML(d.dateKey)}</strong> ${d.dateKey === latestRevenue?.todayKey ? '<span class="moq-mini-pill" style="margin:0 0 0 6px;">Today</span>' : ''}</td>
                <td>${d.ordersCount}</td>
                <td>${escapeHTML(formatINR(d.collectedPayments))}</td>
                <td>${escapeHTML(formatINR(d.refunds))}</td>
                <td style="font-weight:700;">${escapeHTML(formatINR(d.netRevenue))}</td>
            </tr>
        `).join('');

        body.innerHTML = `
            <div style="padding: 1rem 1.25rem 0.4rem;">
                <h3 style="font-family:var(--font-heading); font-size:0.98rem; margin-bottom:0.5rem;">Closed Day Snapshots</h3>
            </div>
            ${closedRows ? `
                <table class="data-table">
                    <thead><tr><th>Date (IST)</th><th>Shift Window</th><th>Orders</th><th>Collected</th><th>Refunds</th><th>Net Revenue</th><th>Closed By</th></tr></thead>
                    <tbody>${closedRows}</tbody>
                </table>
            ` : `<div class="empty-state" style="padding:1.25rem;"><p>No closed days yet. Click <strong>Close Day &amp; Reset</strong> on Today's Revenue at the end of a shift to save a snapshot.</p></div>`}

            <div style="padding: 1.15rem 1.25rem 0.4rem; border-top:1px solid var(--border-subtle);">
                <h3 style="font-family:var(--font-heading); font-size:0.98rem; margin-bottom:0.5rem;">Daily Revenue Totals (IST)</h3>
            </div>
            ${dailyRows ? `
                <table class="data-table">
                    <thead><tr><th>Date (IST)</th><th>Orders</th><th>Collected Payments</th><th>Refunds</th><th>Net Revenue</th></tr></thead>
                    <tbody>${dailyRows}</tbody>
                </table>
            ` : `<div class="empty-state" style="padding:1.25rem;"><p>No daily revenue records yet.</p></div>`}
        `;
        return;
    }

    if (activeHistoryTab === 'monthly') {
        const months = latestRevenue?.monthlyHistory || [];
        if (months.length === 0) {
            body.innerHTML = `<div class="empty-state"><i class="ph ph-calendar"></i><h3>No monthly revenue history yet.</h3></div>`;
            return;
        }
        const rows = months.map(m => `
            <tr>
                <td>
                    <strong>${escapeHTML(m.label)}</strong>
                    <span class="cell-sub" style="margin-left:6px;">${escapeHTML(m.monthKey)}</span>
                </td>
                <td>
                    ${m.isCurrentMonth
                        ? '<span class="status-pill status-available">Active (Auto-resets 1st)</span>'
                        : '<span class="status-pill status-archived">Archived</span>'}
                </td>
                <td>${m.ordersCount}</td>
                <td>${escapeHTML(formatINR(m.collectedPayments))}</td>
                <td>${escapeHTML(formatINR(m.refunds))}</td>
                <td style="font-weight:700; color:${m.isCurrentMonth ? 'var(--accent-gold)' : 'var(--text-primary)'};">${escapeHTML(formatINR(m.netRevenue))}</td>
            </tr>
        `).join('');
        body.innerHTML = `
            <div class="results-bar">
                <span>Monthly revenue automatically resets to ₹0 at 12:00 AM IST on the 1st of every new month.</span>
                <span>Next reset: <strong>${escapeHTML(latestRevenue?.nextMonthResetLabel || '')}</strong></span>
            </div>
            <table class="data-table">
                <thead>
                    <tr>
                        <th>Month</th>
                        <th>Status</th>
                        <th>Orders</th>
                        <th>Collected Payments</th>
                        <th>Refunds</th>
                        <th>Net Revenue</th>
                    </tr>
                </thead>
                <tbody>${rows}</tbody>
            </table>
        `;
    }
}

async function refreshRevenueSummary() {
    try {
        latestRevenue = await adminFetch('/api/admin/revenue-summary');
    } catch {
        latestRevenue = null;
    }
    renderRevenueKPIs(latestRevenue);
    if (activeHistoryTab === 'daily' || activeHistoryTab === 'monthly') {
        renderHistoryTab();
    }
}

async function handleCloseDay() {
    const todayNet = latestRevenue?.today?.netRevenue ?? 0;
    const todayOrders = latestRevenue?.today?.ordersCount ?? 0;
    const ok = await showConfirmDialog({
        title: 'Close Day & Reset Today\'s Revenue',
        message: `Save a permanent snapshot for today (${formatINR(todayNet)} net collected across ${todayOrders} order${todayOrders === 1 ? '' : 's'}) and reset Today's Revenue to ₹0? Your orders, This Month's Revenue, and Total Revenue will NOT be deleted or reduced.`,
        confirmLabel: 'Close Day Now',
        danger: false
    });
    if (!ok) return;

    const btn = document.getElementById('closeDayBtn');
    if (btn) btn.disabled = true;
    try {
        await adminFetch('/api/admin/close-day', { method: 'POST', body: {} });
        showToast('Day closed! Snapshot saved to Today\'s Revenue History.');
        await refreshRevenueSummary();
        activeHistoryTab = 'daily';
        document.querySelectorAll('[data-hist-tab]').forEach(b => b.classList.toggle('active', b.dataset.histTab === 'daily'));
        renderHistoryTab();
    } catch (err) {
        showToast(err.message, 'error');
    } finally {
        if (btn) btn.disabled = false;
    }
}

function bindOverviewEvents() {
    document.querySelectorAll('[data-hist-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
            activeHistoryTab = btn.dataset.histTab;
            document.querySelectorAll('[data-hist-tab]').forEach(b => b.classList.toggle('active', b === btn));
            renderHistoryTab();
        });
    });
    document.getElementById('closeDayBtn')?.addEventListener('click', handleCloseDay);
}

async function loadRealOverviewData() {
    bindOverviewEvents();
    const { db } = ensureFirebase();
    if (!db) return;

    try {
        const [productsSnap, categoriesSnap, ordersCount, enquiriesCount] = await Promise.all([
            getDocs(collection(db, 'products')),
            getDocs(collection(db, 'categories')),
            getCountFromServer(collection(db, 'orders')),
            getCountFromServer(collection(db, 'customCakeEnquiries')),
            refreshRevenueSummary()
        ]);

        const products = productsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
        const categories = categoriesSnap.docs.map(d => ({ id: d.id, ...d.data() }));
        const activeCategories = categories.filter(c => c.isActive === true).length;

        const activeProducts = products.filter(p => p.isPublished === true && p.isAvailable === true).length;
        const unavailableProducts = products.length - activeProducts;
        const archivedCount = products.filter(p => p.isPublished === false).length;

        document.getElementById('kpiTotalProducts').textContent = String(products.length);
        document.getElementById('kpiTotalProductsMeta').textContent =
            products.length === 0 ? 'No products yet' : 'Stored in Firestore';

        document.getElementById('kpiTotalCategories').textContent = String(categories.length);
        document.getElementById('kpiTotalCategoriesMeta').textContent =
            `${activeCategories} active, ${categories.length - activeCategories} hidden`;

        document.getElementById('kpiActiveProducts').textContent = String(activeProducts);
        document.getElementById('kpiActiveProductsMeta').textContent = 'Published & available';

        document.getElementById('kpiUnavailableProducts').textContent = String(unavailableProducts);
        document.getElementById('kpiUnavailableProductsMeta').textContent =
            archivedCount > 0 ? `${archivedCount} archived / hidden` : 'None paused or archived';

        // Recent orders (for both Orders card and Order History tab)
        if (ordersCount.data().count > 0) {
            const ordersSnap = await getDocs(query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(25)));
            latestOrders = ordersSnap.docs.map(d => ({ id: d.id, ...d.data() }));

            document.getElementById('recentOrdersBody').innerHTML = latestOrders.slice(0, 5).map(o => `
                <a href="${escapeHTML(getOwnerPageUrl('orders.html'))}?orderId=${encodeURIComponent(o.id)}" style="display:flex; justify-content:space-between; align-items:center; padding:0.7rem 0; border-bottom:1px solid var(--border-subtle); text-decoration:none; color:inherit;">
                    <div>
                        <strong style="display:block; font-size:0.9rem;">${escapeHTML(o.orderNumber || o.id)}</strong>
                        <span style="font-size:0.78rem; color:var(--text-muted);">${escapeHTML(o.customerName || 'Customer')} • ${escapeHTML(o.status || 'Awaiting Confirmation')}</span>
                    </div>
                    <strong style="color:var(--accent-gold);">${escapeHTML(formatINR(o.total))}</strong>
                </a>
            `).join('');
        } else {
            latestOrders = [];
        }

        // Render active history tab
        renderHistoryTab();

        if (enquiriesCount.data().count > 0) {
            const enqSnap = await getDocs(query(collection(db, 'customCakeEnquiries'), orderBy('createdAt', 'desc'), limit(5)));
            document.getElementById('recentEnquiriesBody').innerHTML = enqSnap.docs.map(d => {
                const e = d.data();
                return `
                    <a href="${escapeHTML(getOwnerPageUrl('enquiries.html'))}?enquiryId=${encodeURIComponent(d.id)}" style="display:flex; justify-content:space-between; align-items:center; padding:0.7rem 0; border-bottom:1px solid var(--border-subtle); text-decoration:none; color:inherit;">
                        <div>
                            <strong style="display:block; font-size:0.9rem;">${escapeHTML(e.customerName || 'Enquiry')}</strong>
                            <span style="font-size:0.78rem; color:var(--text-muted);">${escapeHTML(e.enquiryNumber || '')}${e.occasion ? ` • ${escapeHTML(e.occasion)}` : ''}</span>
                        </div>
                        <span class="cat-pill">${escapeHTML(e.status || 'New')}</span>
                    </a>
                `;
            }).join('');
        }

        // Sort products by updatedAt descending (moved below Orders & Enquiries)
        const recent = [...products]
            .sort((a, b) => {
                const ta = a.updatedAt?.toMillis ? a.updatedAt.toMillis() : 0;
                const tb = b.updatedAt?.toMillis ? b.updatedAt.toMillis() : 0;
                return tb - ta;
            })
            .slice(0, 8);

        const recentEl = document.getElementById('recentProductsBody');
        if (recent.length === 0) {
            recentEl.innerHTML = `
                <div class="empty-state">
                    <i class="ph ph-cookie"></i>
                    <h3>No products yet.</h3>
                    <p>Add your first bakery product to see recent updates here.</p>
                </div>
            `;
        } else {
            const rows = recent.map(p => {
                const imgUrl = resolvePreviewUrl(p.image || p.imageUrl || '');
                const priceLabel = p.hasOptions && Array.isArray(p.options) && p.options.length > 0
                    ? `From ${formatINR(Math.min(...p.options.map(o => Number(o.price) || 0)))}`
                    : formatINR(p.price ?? p.basePrice);
                return `
                    <tr>
                        <td>
                            <div class="product-cell">
                                <img class="thumb-img" src="${escapeHTML(imgUrl)}" alt="${escapeHTML(p.name)}" onerror="this.style.visibility='hidden'">
                                <div class="product-cell-meta">
                                    <strong>${escapeHTML(p.name)}</strong>
                                    <span>${escapeHTML(p.id)}</span>
                                </div>
                            </div>
                        </td>
                        <td><span class="cat-pill">${escapeHTML(p.categoryName || p.categoryId)}</span></td>
                        <td style="font-weight:600;">${escapeHTML(priceLabel)}</td>
                        <td>${getStatusPill(p)}</td>
                        <td style="color:var(--text-muted); font-size:0.82rem; white-space:nowrap;">${escapeHTML(formatDateTime(p.updatedAt))}</td>
                    </tr>
                `;
            }).join('');

            recentEl.innerHTML = `
                <table class="data-table">
                    <thead>
                        <tr>
                            <th>Product</th>
                            <th>Category</th>
                            <th>Price</th>
                            <th>Status</th>
                            <th>Last Updated</th>
                        </tr>
                    </thead>
                    <tbody>${rows}</tbody>
                </table>
            `;
        }
    } catch (err) {
        const body = document.getElementById('recentProductsBody');
        if (body) {
            body.innerHTML = `
                <div class="empty-state">
                    <i class="ph ph-warning-circle"></i>
                    <h3>Unable to load Firestore data</h3>
                    <p>${escapeHTML(err?.message || 'Please check your connection and permissions.')}</p>
                </div>
            `;
        }
    }
}

initOwnerPage({
    activePageId: 'dashboard',
    pageTitle: 'Overview',
    pageSubtitle: 'Live catalog, revenue shifts & operations summary for The Bake Shop by Latifa',
    getContentHTML: getOverviewTemplate,
    onReady: loadRealOverviewData
});
