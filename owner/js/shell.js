// Shared Authenticated Dashboard Shell for ALL /owner/*.html pages.
// Protects every page, builds role-aware sidebar & topbar (with profile menu),
// provides reusable toast notifications and confirmation dialogs.

import { requireAdminAuth, logoutAdmin } from '/shared/auth.js';
import { PERMISSIONS, formatRoleLabel, hasPermission } from '/shared/permissions.js';
import { escapeHTML, getOwnerPageUrl } from '/shared/utilities.js';

const NAV_ITEMS = [
    { section: 'Operations' },
    { id: 'dashboard', label: 'Overview', icon: 'ph-squares-four', file: 'dashboard.html', permission: PERMISSIONS.VIEW_OVERVIEW, phase: null },
    { id: 'products', label: 'Products', icon: 'ph-cookie', file: 'products.html', permission: PERMISSIONS.MANAGE_PRODUCTS, phase: null },
    { id: 'categories', label: 'Categories', icon: 'ph-folders', file: 'categories.html', permission: PERMISSIONS.MANAGE_CATEGORIES, phase: null },
    { id: 'orders', label: 'Orders', icon: 'ph-shopping-bag', file: 'orders.html', permission: PERMISSIONS.MANAGE_ORDERS, phase: null },
    { id: 'customers', label: 'Customers', icon: 'ph-users', file: 'customers.html', permission: PERMISSIONS.MANAGE_CUSTOMERS, phase: null },
    { id: 'enquiries', label: 'Custom Cake Enquiries', icon: 'ph-cake', file: 'enquiries.html', permission: PERMISSIONS.MANAGE_ENQUIRIES, phase: null },

    { section: 'Programs & Marketing' },
    { id: 'classes', label: 'Baking Classes', icon: 'ph-chalkboard-teacher', file: 'classes.html', permission: PERMISSIONS.MANAGE_CLASSES, phase: 'P7' },
    { id: 'promotions', label: 'Promotions', icon: 'ph-tag', file: 'promotions.html', permission: PERMISSIONS.MANAGE_PROMOTIONS, phase: null },

    { section: 'Storefront & Insights' },
    { id: 'reviews', label: 'Reviews & Testimonials', icon: 'ph-star', file: 'reviews.html', permission: PERMISSIONS.MANAGE_REVIEWS_GALLERY, phase: null },
    { id: 'media', label: 'Media & Gallery', icon: 'ph-images', file: 'media.html', permission: PERMISSIONS.MANAGE_REVIEWS_GALLERY, phase: null },
    { id: 'content', label: 'Website Content', icon: 'ph-layout', file: 'content.html', permission: PERMISSIONS.MANAGE_CONTENT, phase: null },
    { id: 'analytics', label: 'Analytics & Reports', icon: 'ph-chart-line-up', file: 'analytics.html', permission: PERMISSIONS.VIEW_ANALYTICS, phase: null },

    { section: 'System' },
    { id: 'settings', label: 'Settings', icon: 'ph-gear-six', file: 'settings.html', permission: PERMISSIONS.MANAGE_BASIC_SETTINGS, phase: 'P8' }
];

function getInitials(name, email) {
    const src = (name || email || 'A').trim();
    const parts = src.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return src.slice(0, 2).toUpperCase();
}

function buildNavHTML(activePageId, profile) {
    return NAV_ITEMS.map(item => {
        if (item.section) {
            return `<div class="nav-section-label">${escapeHTML(item.section)}</div>`;
        }
        if (item.permission && !hasPermission(profile, item.permission)) {
            return '';
        }
        const activeClass = item.id === activePageId ? ' active' : '';
        const href = getOwnerPageUrl(item.file);
        const pill = item.phase ? `<span class="phase-pill">${escapeHTML(item.phase)}</span>` : '';
        return `
            <a class="sidebar-link${activeClass}" href="${escapeHTML(href)}">
                <i class="ph ${escapeHTML(item.icon)}"></i>
                <span>${escapeHTML(item.label)}</span>
                ${pill}
            </a>
        `;
    }).join('');
}

function ensureToastContainer() {
    let container = document.getElementById('ownerToastContainer');
    if (!container) {
        container = document.createElement('div');
        container.id = 'ownerToastContainer';
        container.className = 'toast-container';
        document.body.appendChild(container);
    }
    return container;
}

export function showToast(message, type = 'success') {
    const container = ensureToastContainer();
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    const icon = type === 'error' ? 'ph-warning-circle' : 'ph-check-circle';
    toast.innerHTML = `<i class="ph ${icon}" aria-hidden="true"></i><span>${escapeHTML(message)}</span>`;
    container.appendChild(toast);

    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(8px)';
        toast.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
        setTimeout(() => toast.remove(), 220);
    }, 3200);
}

export function showConfirmDialog({
    title = 'Please confirm',
    message = 'Are you sure you want to continue?',
    confirmLabel = 'Confirm',
    cancelLabel = 'Cancel',
    danger = false
} = {}) {
    return new Promise(resolve => {
        const backdrop = document.createElement('div');
        backdrop.className = 'modal-backdrop';
        backdrop.setAttribute('role', 'alertdialog');
        backdrop.setAttribute('aria-modal', 'true');
        backdrop.innerHTML = `
            <div class="modal-dialog modal-sm">
                <div class="modal-header">
                    <h2>${escapeHTML(title)}</h2>
                    <button type="button" class="btn-icon" data-action="cancel" aria-label="Close"><i class="ph ph-x"></i></button>
                </div>
                <div class="modal-body" style="color:var(--text-secondary); font-size:0.9rem; line-height:1.55;">
                    ${escapeHTML(message)}
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn-outline" data-action="cancel">${escapeHTML(cancelLabel)}</button>
                    <button type="button" class="${danger ? 'btn-danger-sm' : 'btn-primary-sm'}" data-action="confirm">${escapeHTML(confirmLabel)}</button>
                </div>
            </div>
        `;
        document.body.appendChild(backdrop);

        const cleanup = (result) => {
            backdrop.classList.remove('open');
            setTimeout(() => backdrop.remove(), 200);
            document.removeEventListener('keydown', onKey);
            resolve(result);
        };

        const onKey = (e) => {
            if (e.key === 'Escape') cleanup(false);
        };
        document.addEventListener('keydown', onKey);

        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) cleanup(false);
        });
        backdrop.querySelectorAll('[data-action="cancel"]').forEach(btn =>
            btn.addEventListener('click', () => cleanup(false))
        );
        backdrop.querySelector('[data-action="confirm"]')?.addEventListener('click', () => cleanup(true));

        requestAnimationFrame(() => backdrop.classList.add('open'));
    });
}

function renderShell({ activePageId, pageTitle, pageSubtitle, profile, contentHTML }) {
    const roleLabel = formatRoleLabel(profile.role);
    const initials = getInitials(profile.displayName, profile.email);
    const appRoot = document.getElementById('ownerApp');
    if (!appRoot) return;

    appRoot.innerHTML = `
        <div class="dashboard-layout">
            <div class="sidebar-overlay" id="sidebarOverlay"></div>
            <aside class="sidebar" id="ownerSidebar" aria-label="Dashboard navigation">
                <div class="sidebar-header">
                    <div class="sidebar-brand">
                        <div class="sidebar-brand-icon"><i class="ph ph-oven"></i></div>
                        <div class="sidebar-brand-text">
                            <strong>The Bake Shop</strong>
                            <span>Owner Portal</span>
                        </div>
                    </div>
                    <button class="sidebar-close" id="sidebarCloseBtn" aria-label="Close menu">
                        <i class="ph ph-x"></i>
                    </button>
                </div>
                <nav class="sidebar-nav">
                    ${buildNavHTML(activePageId, profile)}
                </nav>
                <div class="sidebar-footer">
                    <div class="sidebar-user">
                        <div class="sidebar-avatar">${escapeHTML(initials)}</div>
                        <div class="sidebar-user-meta">
                            <strong>${escapeHTML(profile.displayName)}</strong>
                            <span>${escapeHTML(roleLabel)}</span>
                        </div>
                    </div>
                    <button type="button" class="btn-logout" id="logoutBtn">
                        <i class="ph ph-sign-out"></i> Logout
                    </button>
                </div>
            </aside>

            <div class="main-area">
                <header class="topbar">
                    <div class="topbar-left">
                        <button type="button" class="menu-toggle" id="menuToggleBtn" aria-label="Open menu">
                            <i class="ph ph-list"></i>
                        </button>
                        <div class="topbar-title">
                            <h1>${escapeHTML(pageTitle)}</h1>
                            <p>${escapeHTML(pageSubtitle)}</p>
                        </div>
                    </div>
                    <div class="topbar-right">
                        <span class="role-badge">
                            <i class="ph ${profile.role === 'owner' ? 'ph-crown' : 'ph-shield-check'}"></i>
                            <span>${escapeHTML(roleLabel)}</span>
                        </span>
                        <div class="profile-menu-wrap">
                            <button type="button" class="profile-trigger" id="profileMenuBtn" aria-expanded="false" aria-haspopup="true">
                                <span class="profile-trigger-avatar">${escapeHTML(initials)}</span>
                                <span class="profile-trigger-name">${escapeHTML(profile.displayName)}</span>
                                <i class="ph ph-caret-down" style="font-size:0.8rem; color:var(--text-muted);"></i>
                            </button>
                            <div class="profile-dropdown" id="profileDropdown" role="menu">
                                <div class="profile-dropdown-header">
                                    <strong>${escapeHTML(profile.displayName)}</strong>
                                    <span>${escapeHTML(profile.email)}</span>
                                </div>
                                <a class="profile-dropdown-item" href="${escapeHTML(getOwnerPageUrl('settings.html'))}" role="menuitem">
                                    <i class="ph ph-gear-six"></i> Account &amp; Settings
                                </a>
                                <button type="button" class="profile-dropdown-item danger" id="topbarLogoutBtn" role="menuitem">
                                    <i class="ph ph-sign-out"></i> Sign Out
                                </button>
                            </div>
                        </div>
                    </div>
                </header>

                <main class="content-wrap" id="ownerMainContent">
                    ${contentHTML}
                </main>
            </div>
        </div>
    `;

    // Sidebar mobile drawer
    const sidebar = document.getElementById('ownerSidebar');
    const overlay = document.getElementById('sidebarOverlay');
    const openBtn = document.getElementById('menuToggleBtn');
    const closeBtn = document.getElementById('sidebarCloseBtn');

    function closeSidebar() {
        sidebar?.classList.remove('open');
        overlay?.classList.remove('active');
    }
    openBtn?.addEventListener('click', () => {
        sidebar?.classList.add('open');
        overlay?.classList.add('active');
    });
    closeBtn?.addEventListener('click', closeSidebar);
    overlay?.addEventListener('click', closeSidebar);

    // Profile dropdown menu
    const profileBtn = document.getElementById('profileMenuBtn');
    const profileDropdown = document.getElementById('profileDropdown');
    profileBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = profileDropdown.classList.toggle('open');
        profileBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    });
    document.addEventListener('click', (e) => {
        if (profileDropdown && !profileDropdown.contains(e.target) && e.target !== profileBtn) {
            profileDropdown.classList.remove('open');
            profileBtn?.setAttribute('aria-expanded', 'false');
        }
    });

    // Logout handlers
    const handleLogout = async (btn) => {
        if (btn) btn.disabled = true;
        await logoutAdmin();
    };
    const logoutBtn = document.getElementById('logoutBtn');
    const topbarLogoutBtn = document.getElementById('topbarLogoutBtn');
    logoutBtn?.addEventListener('click', () => handleLogout(logoutBtn));
    topbarLogoutBtn?.addEventListener('click', () => handleLogout(topbarLogoutBtn));
}

function renderUnconfiguredNotice() {
    const appRoot = document.getElementById('ownerApp');
    if (!appRoot) return;
    appRoot.innerHTML = `
        <div class="login-page">
            <div class="login-shell">
                <div class="login-card">
                    <div class="module-placeholder-icon"><i class="ph ph-plugs"></i></div>
                    <h2 style="text-align:center; font-family:var(--font-heading); margin-bottom:0.65rem;">Firebase Setup Required</h2>
                    <p style="text-align:center; color:var(--text-secondary); font-size:0.9rem; margin-bottom:1.35rem;">
                        This dashboard is protected and requires your Firebase project configuration before access can be verified.
                    </p>
                    <a href="${escapeHTML(getOwnerPageUrl('login.html'))}" class="btn-solid">
                        <i class="ph ph-arrow-left"></i> Go to Sign In
                    </a>
                </div>
            </div>
        </div>
    `;
}

export function initOwnerPage({
    activePageId,
    pageTitle,
    pageSubtitle = 'The Bake Shop by Latifa — Private Administration',
    requiredPermission = null,
    getContentHTML,
    onReady
}) {
    requireAdminAuth({
        requiredPermission,
        onUnconfigured: renderUnconfiguredNotice,
        onAuthenticated: ({ user, profile }) => {
            const contentHTML = typeof getContentHTML === 'function' ? getContentHTML(profile) : '';
            renderShell({ activePageId, pageTitle, pageSubtitle, profile, contentHTML });

            if (typeof onReady === 'function') {
                onReady({ user, profile });
            }
        }
    });
}

export function initPlaceholderModule(config) {
    initOwnerPage({
        activePageId: config.id,
        pageTitle: config.title,
        pageSubtitle: config.subtitle,
        requiredPermission: config.permission || null,
        getContentHTML: () => `
            <div class="module-placeholder">
                <div class="module-placeholder-icon"><i class="ph ${escapeHTML(config.icon)}"></i></div>
                <div class="phase-badge"><i class="ph ph-clock"></i> Scheduled for ${escapeHTML(config.phase)}</div>
                <h2>${escapeHTML(config.title)}</h2>
                <p>${escapeHTML(config.description)}</p>
                <a href="${escapeHTML(getOwnerPageUrl('dashboard.html'))}" class="btn-outline">
                    <i class="ph ph-arrow-left"></i> Back to Overview
                </a>
            </div>
        `
    });
}
