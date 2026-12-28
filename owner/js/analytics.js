// Phase 7: Business Analytics & Reports Controller
// Displays real-time Firestore analytics computed server-side in Asia/Kolkata timezone.
// Renders clean inline SVG/CSS charts (zero paid/external charting dependencies) and authenticated CSV exports.

import { initOwnerPage, showToast } from './shell.js';
import { adminFetch } from './admin-api.js';
import { ensureFirebase } from '/shared/firebase-client.js';
import { PERMISSIONS } from '/shared/permissions.js';
import { escapeHTML } from '/shared/utilities.js';

const state = {
    preset: 'last30',
    dateFrom: '',
    dateTo: '',
    trendGranularity: 'daily', // daily | weekly | monthly
    trendMetric: 'netRevenue', // orders | grossValue | netRevenue
    data: null
};

function fmtMoney(n) {
    const val = Number(n) || 0;
    return `₹${val.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

function getContentHTML() {
    return `
        <section class="panel" style="margin-bottom:1.25rem;">
            <div class="toolbar">
                <div class="toolbar-filters">
                    <span class="cat-pill"><i class="ph ph-clock" style="margin-right:4px;"></i> Asia/Kolkata (IST)</span>
                    <select id="anPresetSelect" aria-label="Date range preset">
                        <option value="today">Today</option>
                        <option value="last7">Last 7 Days</option>
                        <option value="last30" selected>Last 30 Days</option>
                        <option value="thisMonth">This Month</option>
                        <option value="prevMonth">Previous Month</option>
                        <option value="custom">Custom Range</option>
                    </select>
                    <input type="date" id="anDateFrom" style="display:none;" aria-label="Start date">
                    <input type="date" id="anDateTo" style="display:none;" aria-label="End date">
                    <button type="button" class="btn-primary-sm" id="anApplyBtn"><i class="ph ph-arrows-clockwise"></i> Refresh</button>
                </div>
                <div class="csv-export-group">
                    <button type="button" class="btn-outline btn-xs" data-export="orders"><i class="ph ph-download-simple"></i> Orders CSV</button>
                    <button type="button" class="btn-outline btn-xs" data-export="revenue"><i class="ph ph-download-simple"></i> Revenue CSV</button>
                    <button type="button" class="btn-outline btn-xs" data-export="products"><i class="ph ph-download-simple"></i> Products CSV</button>
                    <button type="button" class="btn-outline btn-xs" data-export="categories"><i class="ph ph-download-simple"></i> Categories CSV</button>
                    <button type="button" class="btn-outline btn-xs" data-export="customers"><i class="ph ph-download-simple"></i> Customers CSV</button>
                </div>
            </div>
            <div class="results-bar" id="anRangeBanner">Loading analytics from Firestore...</div>
        </section>

        <div id="anContentRoot">
            <div class="panel" style="padding:2.5rem;"><div class="table-loading"><span class="spinner"></span><span>Calculating live analytics...</span></div></div>
        </div>
    `;
}

function renderTrendChart(trends) {
    const series = trends[state.trendGranularity] || [];
    if (series.length === 0) {
        return `<div class="empty-state" style="padding:2rem 1rem;"><i class="ph ph-chart-bar"></i><h3>No orders in selected range</h3><p>Charts will populate automatically once real customer orders are recorded.</p></div>`;
    }

    const metric = state.trendMetric;
    const vals = series.map(p => Number(p[metric]) || 0);
    const maxVal = Math.max(...vals, 1);

    const bars = series.map(p => {
        const val = Number(p[metric]) || 0;
        const pct = Math.max(2, Math.round((val / maxVal) * 100));
        const label = metric === 'orders' ? `${val} orders` : fmtMoney(val);
        const shortPeriod = p.period.length === 10 ? p.period.slice(5) : p.period;
        return `
            <div class="svg-bar-col" title="${escapeHTML(p.period)}: ${escapeHTML(label)}">
                <div class="svg-bar-val">${metric === 'orders' ? val : `₹${Math.round(val)}`}</div>
                <div class="svg-bar-track">
                    <div class="svg-bar-fill ${metric === 'netRevenue' ? 'bar-gold' : metric === 'grossValue' ? 'bar-choc' : 'bar-sage'}" style="height:${pct}%;"></div>
                </div>
                <div class="svg-bar-lbl">${escapeHTML(shortPeriod)}</div>
            </div>
        `;
    }).join('');

    return `<div class="bar-chart-scroll"><div class="bar-chart-grid">${bars}</div></div>`;
}

function renderStatusBreakdown(statusBreakdown, totalOrders) {
    const entries = Object.entries(statusBreakdown || {});
    if (entries.length === 0) {
        return `<div class="empty-state" style="padding:1.5rem 1rem;"><p>No order status records in this date range.</p></div>`;
    }
    const denom = Math.max(totalOrders || 1, 1);
    return `<div class="status-bars">` + entries
        .sort((a, b) => b[1] - a[1])
        .map(([status, count]) => {
            const pct = Math.round((count / denom) * 100);
            return `
                <div class="status-bar-row">
                    <div class="status-bar-meta"><span>${escapeHTML(status)}</span><strong>${count} (${pct}%)</strong></div>
                    <div class="status-bar-bg"><div class="status-bar-fill" style="width:${pct}%;"></div></div>
                </div>
            `;
        }).join('') + `</div>`;
}

function renderAnalytics(d) {
    const root = document.getElementById('anContentRoot');
    const banner = document.getElementById('anRangeBanner');
    if (!root || !d) return;

    if (banner) {
        banner.innerHTML = `<span>Active window: <strong>${escapeHTML(d.range.fromDate)}</strong> to <strong>${escapeHTML(d.range.toDate)}</strong> (${escapeHTML(d.range.timezone)})</span><span>Live Firestore Data · Zero Sample Stats</span>`;
    }

    const ov = d.overview;
    const sr = d.selectedRange;
    const cu = d.customers;

    const productRows = (d.products || []).slice(0, 15).map(p => `
        <tr>
            <td><strong>${escapeHTML(p.name)}</strong><div class="cell-sub">${escapeHTML(p.productId || '—')}</div></td>
            <td>${escapeHTML(p.categoryName)}</td>
            <td>${Number(p.qtySold)}</td>
            <td>${Number(p.orderCount)}</td>
            <td><strong>${fmtMoney(p.grossSales)}</strong></td>
        </tr>
    `).join('');

    const categoryRows = (d.categories || []).map(c => `
        <tr>
            <td><strong>${escapeHTML(c.categoryName)}</strong></td>
            <td>${Number(c.qtySold)}</td>
            <td>${Number(c.orderCount)}</td>
            <td><strong>${fmtMoney(c.grossSales)}</strong></td>
        </tr>
    `).join('');

    const customerRows = (cu.topCustomers || []).map(c => `
        <tr>
            <td><strong>${escapeHTML(c.name)}</strong></td>
            <td>${Number(c.totalOrders)}</td>
            <td>${Number(c.completedOrders)}</td>
            <td><strong>${fmtMoney(c.completedSpend)}</strong></td>
        </tr>
    `).join('');

    const fallbackNote = d.assumptions.fallbackPaymentOrders > 0
        ? `<div class="setup-banner" style="margin-top:0.75rem;"><i class="ph ph-warning"></i><div>${d.assumptions.fallbackPaymentOrders} order(s) used legacy <code>amountPaid</code> because <code>paymentHistory</code> was empty.</div></div>`
        : '';

    root.innerHTML = `
        <section class="kpi-grid kpi-grid-orders" style="margin-bottom:1.15rem;">
            <div class="kpi-card kpi-compact"><div class="kpi-label">Orders (All-Time)</div><div class="kpi-value">${ov.totalOrdersAllTime}</div><div class="cell-sub">Today: ${ov.ordersToday} · 7d: ${ov.ordersThisWeek}</div></div>
            <div class="kpi-card kpi-compact"><div class="kpi-label">Orders (This Month)</div><div class="kpi-value">${ov.ordersThisMonth}</div><div class="cell-sub">In Range: ${sr.orders}</div></div>
            <div class="kpi-card kpi-compact"><div class="kpi-label">Collected Rev (All-Time)</div><div class="kpi-value">${fmtMoney(ov.totalRevenueAllTime)}</div><div class="cell-sub">Today: ${fmtMoney(ov.revenueToday)}</div></div>
            <div class="kpi-card kpi-compact"><div class="kpi-label">Collected Rev (Month)</div><div class="kpi-value">${fmtMoney(ov.revenueThisMonth)}</div><div class="cell-sub">7d: ${fmtMoney(ov.revenueThisWeek)}</div></div>
            <div class="kpi-card kpi-compact"><div class="kpi-label">Total Customers</div><div class="kpi-value">${ov.totalCustomers}</div><div class="cell-sub">Repeat: ${ov.repeatCustomers} · New: ${ov.newCustomersInRange}</div></div>
            <div class="kpi-card kpi-compact"><div class="kpi-label">Avg Order Value</div><div class="kpi-value">${fmtMoney(ov.avgOrderValue)}</div><div class="cell-sub">Excl. Cancelled</div></div>
        </section>

        <section class="panel" style="margin-bottom:1.25rem; padding:1.15rem 1.25rem;">
            <h3 style="font-family:var(--font-heading); font-size:1.05rem; margin-bottom:0.85rem;">Selected Range Financial Breakdown (${escapeHTML(d.range.fromDate)} → ${escapeHTML(d.range.toDate)})</h3>
            <div class="finance-strip">
                <div class="finance-box"><span class="cell-sub">Gross Order Value (excl. Cancelled)</span><strong>${fmtMoney(sr.grossOrderValue)}</strong></div>
                <div class="finance-box"><span class="cell-sub">Collected Payments</span><strong>${fmtMoney(sr.collectedPayments)}</strong></div>
                <div class="finance-box"><span class="cell-sub">Refunds</span><strong style="color:var(--status-danger);">${fmtMoney(sr.refunds)}</strong></div>
                <div class="finance-box finance-highlight"><span class="cell-sub">Net Collected Revenue</span><strong>${fmtMoney(sr.netRevenue)}</strong></div>
                <div class="finance-box"><span class="cell-sub">Outstanding Balance</span><strong>${fmtMoney(sr.outstandingBalance)}</strong></div>
                <div class="finance-box"><span class="cell-sub">Completed Order Value</span><strong>${fmtMoney(sr.completedOrderValue)}</strong></div>
                <div class="finance-box"><span class="cell-sub">Cancelled Orders</span><strong>${sr.cancelledOrders}</strong></div>
            </div>
            ${fallbackNote}
        </section>

        <div class="panel-grid" style="margin-bottom:1.25rem;">
            <section class="panel" style="padding:1.15rem 1.25rem;">
                <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:0.5rem; margin-bottom:0.9rem;">
                    <h3 style="font-family:var(--font-heading); font-size:1.05rem;">Orders &amp; Revenue Trend</h3>
                    <div style="display:flex; gap:0.4rem; flex-wrap:wrap;">
                        <select id="anGranularity" class="filter-select" aria-label="Trend granularity">
                            <option value="daily" ${state.trendGranularity === 'daily' ? 'selected' : ''}>Daily</option>
                            <option value="weekly" ${state.trendGranularity === 'weekly' ? 'selected' : ''}>Weekly</option>
                            <option value="monthly" ${state.trendGranularity === 'monthly' ? 'selected' : ''}>Monthly</option>
                        </select>
                        <select id="anMetric" class="filter-select" aria-label="Trend metric">
                            <option value="netRevenue" ${state.trendMetric === 'netRevenue' ? 'selected' : ''}>Net Revenue</option>
                            <option value="grossValue" ${state.trendMetric === 'grossValue' ? 'selected' : ''}>Gross Value</option>
                            <option value="orders" ${state.trendMetric === 'orders' ? 'selected' : ''}>Order Count</option>
                        </select>
                    </div>
                </div>
                <div id="anTrendChartWrap">${renderTrendChart(d.trends)}</div>
            </section>

            <section class="panel" style="padding:1.15rem 1.25rem;">
                <h3 style="font-family:var(--font-heading); font-size:1.05rem; margin-bottom:0.9rem;">Order Status Breakdown</h3>
                ${renderStatusBreakdown(d.statusBreakdown, sr.orders)}
            </section>
        </div>

        <div class="panel-grid" style="margin-bottom:1.25rem;">
            <section class="panel">
                <div class="results-bar"><strong>Top Selling Products</strong><span class="cell-sub">From order snapshots (excl. Cancelled)</span></div>
                <div class="table-scroll">
                    ${productRows ? `<table class="data-table compact-table" style="min-width:480px;"><thead><tr><th>Product</th><th>Category</th><th>Qty</th><th>Lines</th><th>Gross Sales</th></tr></thead><tbody>${productRows}</tbody></table>`
                        : `<div class="empty-state" style="padding:1.75rem 1rem;"><p>No product sales in this range.</p></div>`}
                </div>
            </section>
            <section class="panel">
                <div class="results-bar"><strong>Category Performance</strong><span class="cell-sub">Excl. Cancelled orders</span></div>
                <div class="table-scroll">
                    ${categoryRows ? `<table class="data-table compact-table" style="min-width:420px;"><thead><tr><th>Category</th><th>Qty</th><th>Orders</th><th>Gross Sales</th></tr></thead><tbody>${categoryRows}</tbody></table>`
                        : `<div class="empty-state" style="padding:1.75rem 1rem;"><p>No category sales in this range.</p></div>`}
                </div>
            </section>
        </div>

        <section class="panel" style="margin-bottom:1.25rem;">
            <div class="results-bar">
                <strong>Top Customers (Minimal PII)</strong>
                <span class="cell-sub">Avg orders/customer: ${cu.avgOrdersPerCustomer} · Single-order: ${cu.singleOrder} · Repeat: ${cu.repeat}</span>
            </div>
            <div class="table-scroll">
                ${customerRows ? `<table class="data-table compact-table" style="min-width:440px;"><thead><tr><th>Display Name</th><th>Orders in Range</th><th>Completed Orders</th><th>Completed Spend</th></tr></thead><tbody>${customerRows}</tbody></table>`
                    : `<div class="empty-state" style="padding:1.75rem 1rem;"><p>No customer order activity in this range.</p></div>`}
            </div>
        </section>

        <section class="info-note">
            <i class="ph ph-shield-check"></i>
            <div>
                <strong>Methodology &amp; Assumptions:</strong><br>
                • Timezone: <strong>${escapeHTML(d.assumptions.timezone)}</strong>.<br>
                • ${escapeHTML(d.assumptions.excludedFromGross)}<br>
                • ${escapeHTML(d.assumptions.revenueBasis)}
            </div>
        </section>
    `;

    document.getElementById('anGranularity')?.addEventListener('change', (e) => {
        state.trendGranularity = e.target.value;
        document.getElementById('anTrendChartWrap').innerHTML = renderTrendChart(state.data.trends);
    });
    document.getElementById('anMetric')?.addEventListener('change', (e) => {
        state.trendMetric = e.target.value;
        document.getElementById('anTrendChartWrap').innerHTML = renderTrendChart(state.data.trends);
    });
}

async function loadAnalytics() {
    const params = new URLSearchParams({ preset: state.preset });
    if (state.preset === 'custom' && state.dateFrom && state.dateTo) {
        params.set('dateFrom', state.dateFrom);
        params.set('dateTo', state.dateTo);
    }

    try {
        const res = await adminFetch(`/api/admin/get-analytics?${params.toString()}`);
        state.data = res;
        renderAnalytics(res);
    } catch (err) {
        const root = document.getElementById('anContentRoot');
        if (root) {
            root.innerHTML = `<div class="panel"><div class="empty-state"><i class="ph ph-warning-circle"></i><h3>Unable to load analytics</h3><p>${escapeHTML(err.message)}</p></div></div>`;
        }
    }
}

async function downloadCsv(type) {
    try {
        const { auth } = ensureFirebase();
        const user = auth?.currentUser;
        if (!user) throw new Error('Please sign in again.');
        const token = await user.getIdToken();

        const params = new URLSearchParams({ type, preset: state.preset });
        if (state.preset === 'custom' && state.dateFrom && state.dateTo) {
            params.set('dateFrom', state.dateFrom);
            params.set('dateTo', state.dateTo);
        }

        const resp = await fetch(`/api/admin/export-report?${params.toString()}`, {
            headers: { Authorization: `Bearer ${token}` }
        });
        if (!resp.ok) {
            const errJson = await resp.json().catch(() => null);
            throw new Error(errJson?.error?.message || `Export failed (${resp.status})`);
        }
        const blob = await resp.blob();
        const disp = resp.headers.get('Content-Disposition') || '';
        const match = disp.match(/filename="([^"]+)"/i);
        const filename = match ? match[1] : `bakeshop-${type}.csv`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        showToast(`Downloaded ${filename}`);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function bindEvents() {
    const presetSel = document.getElementById('anPresetSelect');
    const fromEl = document.getElementById('anDateFrom');
    const toEl = document.getElementById('anDateTo');

    presetSel?.addEventListener('change', () => {
        state.preset = presetSel.value;
        const isCustom = state.preset === 'custom';
        fromEl.style.display = isCustom ? '' : 'none';
        toEl.style.display = isCustom ? '' : 'none';
        if (!isCustom) loadAnalytics();
    });
    document.getElementById('anApplyBtn')?.addEventListener('click', () => {
        state.dateFrom = fromEl.value;
        state.dateTo = toEl.value;
        loadAnalytics();
    });
    document.querySelectorAll('[data-export]').forEach(btn => {
        btn.addEventListener('click', () => downloadCsv(btn.dataset.export));
    });
}

initOwnerPage({
    activePageId: 'analytics',
    pageTitle: 'Analytics & Reports',
    pageSubtitle: 'Live Firestore business insights, collected revenue & CSV exports (Asia/Kolkata)',
    requiredPermission: PERMISSIONS.VIEW_ANALYTICS,
    getContentHTML,
    onReady: () => {
        bindEvents();
        loadAnalytics();
    }
});
