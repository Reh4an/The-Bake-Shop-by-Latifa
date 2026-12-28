// --- The Bake Shop by Latifa — Public Website Script (Phase 4 Firestore Integration) ---
// Products & categories are loaded dynamically from Cloud Firestore via shared/public-catalog.js.
// Zero hardcoded prices, zero Admin credentials. Preserves bakeShopCart, MOQ (12 / 25), and WhatsApp checkout.

// Live Firestore Catalog State
let menuItems = [];
let menuCategories = [];
let catalogLoaded = false;
let catalogError = null;
let catalogLoading = false;
let pendingMenuRender = null;

// --- Security / Escaping Helpers ---
function escapeHTML(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function escapeJSArg(value) {
    return String(value ?? '')
        .replace(/\\/g, '\\\\')
        .replace(/'/g, "\\'")
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function sameId(a, b) {
    return String(a) === String(b);
}

// --- Load GSAP ---
const gsapScript = document.createElement('script');
gsapScript.src = "https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.2/gsap.min.js";
document.head.appendChild(gsapScript);

// --- Shared HTML Components ---
const navbarHTML = `
    <!-- Navbar -->
    <nav class="navbar" id="navbar">
        <a href="index.html" class="nav-logo">
            <span class="nav-logo-text"><span class="accent-text">The</span> Bake Shop</span>
            <img src="assets/mobile-logo.png" class="nav-logo-mobile" alt="The Bake Shop Logo">
        </a>
        
        <div class="nav-links" id="navLinks">
            <a href="home.html" data-page="home">Home</a>
            <a href="menu.html" data-page="menu">Menu</a>
            <a href="custom-cakes.html" data-page="custom-cakes">Custom Cakes</a>
            <a href="track-order.html" data-page="track-order">Track Order</a>
            <a href="about.html" data-page="about">About</a>
        </div>
        
        <div class="nav-icons">
            <button id="themeToggle" title="Toggle Theme">
                <i class="ph ph-moon"></i>
            </button>
            <button id="cartBtn" title="Cart">
                <i class="ph ph-shopping-cart"></i>
                <span class="cart-count" id="cartCount">0</span>
            </button>
            <a href="https://instagram.com/thebakeshopbylatifa" target="_blank" title="Instagram">
                <i class="ph ph-instagram-logo"></i>
            </a>
            <button class="hamburger" id="hamburger">
                <span></span>
                <span></span>
                <span></span>
            </button>
        </div>
    </nav>
`;

const footerHTML = `
    <!-- Floating Support Button -->
    <div class="floating-support-btn">
        <a href="https://wa.me/919689327789" target="_blank" class="support-icon">
            <i class="ph ph-whatsapp-logo"></i>
        </a>
    </div>

    <!-- Footer / Contact -->
    <footer id="contact" class="footer">
        <div class="footer-grid">
            <div class="footer-col">
                <div class="nav-logo" style="color:#FDFBF7; margin-bottom: 1rem;">
                    <span class="accent-text" style="color:var(--accent-gold);">The</span> Bake Shop
                </div>
                <p>Taste the love in every bite. Handcrafted artisanal bakery.</p>
                <div class="social-links">
                    <a href="https://instagram.com/thebakeshopbylatifa" target="_blank"><i class="ph ph-instagram-logo"></i></a>
                    <a href="https://wa.me/919689327789" target="_blank"><i class="ph ph-whatsapp-logo"></i></a>
                    <a href="#"><i class="ph ph-facebook-logo"></i></a>
                </div>
            </div>
            <div class="footer-col">
                <h3>Quick Links</h3>
                <a href="home.html">Home</a>
                <a href="menu.html">Our Menu</a>
                <a href="custom-cakes.html">Custom Cakes</a>
                <a href="track-order.html">Track Order</a>
                <a href="about.html">About</a>
            </div>
            <div class="footer-col">
                <h3>Contact Us</h3>
                <p><i class="ph ph-user"></i> Latifa Shaikh</p>
                <p><i class="ph ph-phone"></i> 9689327789</p>
                <p><i class="ph ph-envelope"></i> order@thebakeshop.com</p>
            </div>
        </div>
        
        <!-- Luxury Branding Footer Statement -->
        <div class="luxury-footer-statement" style="text-align: center; margin-top: 3rem; padding-top: 2rem; border-top: 1px solid rgba(212,175,55,0.2);">
            <p style="font-family: var(--font-heading); font-size: 1.5rem; color: var(--accent-gold); font-style: italic; animation: fadeIn 2s forwards 0.5s;">
                "Every cake is handcrafted uniquely for your celebration."
            </p>
        </div>
        <div class="footer-bottom" style="margin-top: 1.5rem;">
            &copy; 2026 The Bake Shop by Latifa. All rights reserved.
        </div>
    </footer>
`;

const floatingWaHTML = `
    <!-- Floating WhatsApp -->
    <a href="https://wa.me/919689327789" class="floating-wa" target="_blank" title="Order on WhatsApp">
        <i class="ph ph-whatsapp-logo"></i>
    </a>
`;

const optionsModalHTML = `
    <!-- Options Modal -->
    <div class="modal-overlay" id="optionsModalOverlay" style="z-index: 1001; display: none;"></div>
    <div class="cart-modal" id="optionsModal" style="z-index: 1002; display: none; top: 50%; left: 50%; transform: translate(-50%, -50%); position: fixed; width: 90%; max-width: 400px; height: auto;">
        <div class="cart-header">
            <div>
                <h2 id="optionsProductName" style="margin: 0 0 0.2rem 0; font-size: 1.2rem; color: var(--accent-gold);"></h2>
                <h3 style="font-size: 0.95rem; font-weight: normal; margin: 0; color: var(--text-muted);">Select Quantity</h3>
            </div>
            <button class="close-cart" id="closeOptionsBtn" onclick="closeOptionsModal()"><i class="ph ph-x"></i></button>
        </div>
        <div class="cart-items" id="optionsContainer" style="padding: 1.5rem; display: flex; flex-direction: column; gap: 1rem;">
            <!-- Options will be injected here -->
        </div>
        <div id="customDecorNote" style="display: none; padding: 0 1.5rem 1.5rem; font-size: 0.85rem; color: var(--text-muted); font-style: italic; text-align: center;">
            *Heavy/extreme cake decor or custom designs will be at additional cost.
        </div>
    </div>
`;

const cartModalHTML = `
    <!-- Cart Modal -->
    <div class="modal-overlay" id="modalOverlay"></div>
    <div class="cart-modal" id="cartModal">
        <div class="cart-header">
            <h3><i class="ph ph-shopping-bag"></i> Your Order</h3>
            <button class="close-cart" id="closeCartBtn"><i class="ph ph-x"></i></button>
        </div>
        <div class="cart-items" id="cartItemsContainer">
            <p style="text-align:center; color:var(--text-muted); margin-top: 2rem;">Your cart is empty.</p>
        </div>
        <div class="cart-footer">
            <div class="cart-moq-warning" id="cartMoqWarning" role="alert" style="display: none;"></div>
            <div class="cart-total">
                <span>Total:</span>
                <span id="cartTotalValue">Rs. 0</span>
            </div>
            <button class="btn-primary" id="checkoutBtn" style="justify-content: center;">
                <i class="ph ph-whatsapp-logo"></i> Order via WhatsApp
            </button>
        </div>
    </div>
`;

const cupcakeQtyModalHTML = `
    <!-- Cupcake Quantity Selector Modal -->
    <div class="moq-overlay" id="cupcakeQtyOverlay" style="z-index: 1003;" onclick="closeCupcakeQtyModal()"></div>
    <div class="moq-modal cupcake-qty-modal" id="cupcakeQtyModal" role="dialog" aria-modal="true" aria-labelledby="cupcakeQtyProductName" style="z-index: 1004;">
        <div class="cart-header">
            <div>
                <h2 id="cupcakeQtyProductName" style="margin: 0 0 0.2rem 0; font-size: 1.2rem; color: var(--accent-gold);"></h2>
                <h3 id="cupcakeQtySubtitle" style="font-size: 0.9rem; font-weight: normal; margin: 0; color: var(--text-muted);">Select Quantity (Min. 12 pcs standalone)</h3>
            </div>
            <button class="close-cart" id="closeCupcakeQtyBtn" onclick="closeCupcakeQtyModal()" aria-label="Close"><i class="ph ph-x"></i></button>
        </div>
        <div class="cupcake-qty-body">
            <div class="cupcake-qty-presets" id="cupcakeQtyPresets">
                <button type="button" class="cupcake-preset-btn" onclick="setCupcakeQtyInput(6)">6 pcs</button>
                <button type="button" class="cupcake-preset-btn" onclick="setCupcakeQtyInput(12)">12 pcs</button>
                <button type="button" class="cupcake-preset-btn" onclick="setCupcakeQtyInput(24)">24 pcs</button>
                <button type="button" class="cupcake-preset-btn" onclick="setCupcakeQtyInput(36)">36 pcs</button>
            </div>
            <div class="cupcake-qty-stepper">
                <button type="button" class="qty-btn" onclick="stepCupcakeQtyInput(-1)" aria-label="Decrease quantity">-</button>
                <input type="number" id="cupcakeQtyInput" min="1" step="1" value="12" aria-label="Cupcake quantity" oninput="updateCupcakeQtySubtotal()">
                <button type="button" class="qty-btn" onclick="stepCupcakeQtyInput(1)" aria-label="Increase quantity">+</button>
            </div>
            <div class="cupcake-qty-meta">
                <span id="cupcakeQtyPriceNote"></span>
                <span id="cupcakeQtySubtotal" class="cupcake-qty-subtotal"></span>
            </div>
            <div class="cupcake-qty-hint" id="cupcakeQtyHint"></div>
            <button type="button" class="btn-primary cupcake-qty-confirm" id="confirmCupcakeQtyBtn" onclick="confirmAddCupcakeQty()">
                Add to Cart
            </button>
        </div>
    </div>
`;

const moqModalHTML = `
    <!-- Cupcake MOQ Notice Popup -->
    <div class="moq-overlay" id="moqOverlay" style="z-index: 1005;" onclick="closeMOQModal()"></div>
    <div class="moq-modal" id="moqModal" role="alertdialog" aria-modal="true" aria-labelledby="moqModalTitle" aria-describedby="moqModalBody" style="z-index: 1006;">
        <div class="moq-modal-icon" aria-hidden="true">
            <i class="ph ph-heart"></i>
        </div>
        <h2 class="moq-modal-title" id="moqModalTitle">A Little Note From Us ❤️</h2>
        <div class="moq-modal-body" id="moqModalBody">
            <p>Our cupcakes are freshly prepared with love!</p>
            <p>For standalone cupcake orders, we require a minimum order of 12 pieces.</p>
            <p>Ordering a cake too? You can add fewer cupcakes to your order!</p>
            <p class="moq-modal-thanks">Thank you for understanding.</p>
        </div>
        <button type="button" class="btn-primary moq-modal-btn" id="moqGotItBtn" onclick="closeMOQModal()">
            Got It
        </button>
    </div>
`;

const checkoutModalHTML = `
    <!-- Customer Checkout Details Modal (Phase 4 -> /api/create-order -> WhatsApp) -->
    <div class="moq-overlay" id="checkoutDetailsOverlay" style="z-index: 1007;" onclick="closeCheckoutDetailsModal()"></div>
    <div class="moq-modal checkout-details-modal" id="checkoutDetailsModal" role="dialog" aria-modal="true" aria-labelledby="checkoutDetailsTitle" style="z-index: 1008;">
        <div class="cart-header">
            <div>
                <h2 id="checkoutDetailsTitle" style="margin: 0 0 0.2rem 0; font-size: 1.2rem; color: var(--accent-gold);">Complete Your Order</h2>
                <h3 style="font-size: 0.85rem; font-weight: normal; margin: 0; color: var(--text-muted);">Saved with status: Awaiting Confirmation</h3>
            </div>
            <button type="button" class="close-cart" onclick="closeCheckoutDetailsModal()" aria-label="Close"><i class="ph ph-x"></i></button>
        </div>
        <div class="checkout-details-body" id="checkoutFormView">
            <div class="checkout-summary-strip">
                <span id="checkoutSummaryCount">0 items</span>
                <strong id="checkoutSummaryTotal">Rs. 0</strong>
            </div>
            <div class="checkout-error-box" id="checkoutErrorBox" role="alert" style="display: none;"></div>
            <form id="checkoutDetailsForm" novalidate>
                <div class="checkout-field">
                    <label for="coName">Full Name *</label>
                    <input type="text" id="coName" placeholder="Your full name" maxlength="120" required>
                </div>
                <div class="checkout-field">
                    <label for="coPhone">Phone / WhatsApp Number *</label>
                    <input type="tel" id="coPhone" placeholder="e.g. 9876543210" maxlength="18" required>
                </div>
                <div class="checkout-field">
                    <label>Fulfillment Method *</label>
                    <div class="checkout-fulfillment-toggle">
                        <label class="checkout-radio-pill">
                            <input type="radio" name="coFulfillment" value="pickup" checked>
                            <span><i class="ph ph-storefront"></i> Store Pickup</span>
                        </label>
                        <label class="checkout-radio-pill">
                            <input type="radio" name="coFulfillment" value="delivery">
                            <span><i class="ph ph-moped"></i> Delivery</span>
                        </label>
                    </div>
                </div>
                <div class="checkout-field" id="coAddressGroup" style="display: none;">
                    <label for="coAddress">Delivery Address *</label>
                    <textarea id="coAddress" rows="2" placeholder="House/Flat no., Street, Area, Landmark, Goa" maxlength="400"></textarea>
                </div>
                <div class="checkout-row-2">
                    <div class="checkout-field">
                        <label for="coDate">Preferred Date</label>
                        <input type="date" id="coDate">
                    </div>
                    <div class="checkout-field">
                        <label for="coTime">Preferred Time</label>
                        <input type="time" id="coTime">
                    </div>
                </div>
                <div class="checkout-field">
                    <label for="coInstructions">Additional Instructions</label>
                    <textarea id="coInstructions" rows="2" placeholder="Message on cake, allergies, or pickup notes (optional)" maxlength="500"></textarea>
                </div>
                <div class="checkout-field">
                    <label for="coPromoCode">Promo Code (optional)</label>
                    <div class="checkout-promo-row">
                        <input type="text" id="coPromoCode" maxlength="32" placeholder="Enter promo code" style="text-transform:uppercase;">
                        <button type="button" class="checkout-promo-btn" id="coApplyPromoBtn" onclick="applyCheckoutPromo()">Apply</button>
                    </div>
                    <div id="coPromoFeedback" class="checkout-promo-feedback" style="display:none;"></div>
                </div>
                <p class="checkout-disclosure">
                    Prices &amp; availability are verified on our server before saving your order. Opening WhatsApp does not automatically confirm the order — Latifa will confirm details with you directly.
                </p>
                <button type="submit" class="btn-primary checkout-submit-btn" id="checkoutSubmitBtn">
                    <i class="ph ph-whatsapp-logo"></i> Save Order &amp; Continue to WhatsApp
                </button>
            </form>
        </div>
        <div class="checkout-details-body" id="checkoutSuccessView" style="display: none; text-align: center;">
            <div class="checkout-success-icon"><i class="ph ph-check-circle"></i></div>
            <h3 class="checkout-success-title">Order Request Saved</h3>
            <p class="checkout-success-ref">Order Ref: <strong id="coSuccessOrderNumber"></strong></p>
            <p class="checkout-success-status">Status: <span>Awaiting Confirmation</span></p>
            <p class="checkout-success-total">Server-Verified Total: <strong id="coSuccessTotal">Rs. 0</strong></p>
            <p class="checkout-disclosure" style="margin-top:0.5rem;">
                Please send the pre-filled WhatsApp message so Latifa can review and confirm payment details. Your order remains <strong>Awaiting Confirmation</strong> until confirmed.
            </p>
            <a href="#" target="_blank" rel="noopener noreferrer" class="btn-primary checkout-wa-link" id="coSuccessWaLink">
                <i class="ph ph-whatsapp-logo"></i> Open WhatsApp Message
            </a>
            <button type="button" class="checkout-done-btn" onclick="closeCheckoutDetailsModal()">Close</button>
        </div>
    </div>
`;

// --- Cupcake MOQ Constants & Helpers (EXACT preserved rules: 12 regular / 25 mini) ---
const CUPCAKE_CATEGORY = 'Cupcakes';
const CUPCAKE_MIN_QTY = 12;
const MINI_CUPCAKE_ID = 100;
const MINI_CUPCAKE_MIN_QTY = 25;
let activeCupcakeItemId = null;

function getAuthoritativeMenuItem(itemOrId) {
    if (itemOrId && typeof itemOrId === 'object') {
        const docId = itemOrId.firestoreId ? String(itemOrId.firestoreId) : null;
        if (docId) {
            const byDoc = menuItems.find(m => m.firestoreId === docId);
            if (byDoc) return byDoc;
        }
        return menuItems.find(m => sameId(m.id, itemOrId.id)) || null;
    }
    return menuItems.find(m => sameId(m.id, itemOrId) || m.firestoreId === String(itemOrId)) || null;
}

function getItemCategory(cartItem) {
    const menuItem = getAuthoritativeMenuItem(cartItem);
    if (menuItem && menuItem.category) return menuItem.category;
    return cartItem ? cartItem.category : null;
}

function isMiniCupcakeItem(itemOrCartItem) {
    if (typeof itemOrCartItem === 'object' && itemOrCartItem !== null) {
        if (itemOrCartItem.moqGroup === 'mini_cupcakes') return true;
        if (String(itemOrCartItem.firestoreId || '') === 'prod_100') return true;
        if (Number(itemOrCartItem.id) === MINI_CUPCAKE_ID) return true;
        const menuItem = getAuthoritativeMenuItem(itemOrCartItem);
        if (menuItem) {
            if (menuItem.moqGroup === 'mini_cupcakes') return true;
            if (menuItem.firestoreId === 'prod_100') return true;
            if (Number(menuItem.id) === MINI_CUPCAKE_ID) return true;
        }
        return false;
    }
    const str = String(itemOrCartItem);
    if (str === 'prod_100' || Number(itemOrCartItem) === MINI_CUPCAKE_ID) return true;
    const menuItem = getAuthoritativeMenuItem(itemOrCartItem);
    return Boolean(menuItem && (menuItem.moqGroup === 'mini_cupcakes' || menuItem.firestoreId === 'prod_100' || Number(menuItem.id) === MINI_CUPCAKE_ID));
}

function isCupcakeItem(itemOrCartItem) {
    return getItemCategory(itemOrCartItem) === CUPCAKE_CATEGORY;
}

function sanitizeQty(rawQty) {
    const parsed = Math.floor(Number(rawQty));
    if (!Number.isFinite(parsed) || parsed < 0) return 0;
    return parsed;
}

function parseOptionIndexFromEntry(entry) {
    if (Number.isInteger(entry.optionIndex) && entry.optionIndex >= 0) {
        return entry.optionIndex;
    }
    if (entry.cartId && typeof entry.cartId === 'string' && entry.cartId.includes('_')) {
        const parts = entry.cartId.split('_');
        const idx = Number(parts[parts.length - 1]);
        if (Number.isInteger(idx) && idx >= 0) return idx;
    }
    return null;
}

function normalizeCart(rawCart) {
    if (!Array.isArray(rawCart)) return [];

    // Before Firestore catalog arrives, preserve existing bakeShopCart entries safely without wiping them
    if (!catalogLoaded) {
        return rawCart
            .filter(entry => entry && typeof entry === 'object' && sanitizeQty(entry.qty) > 0)
            .map(entry => ({ ...entry, qty: sanitizeQty(entry.qty) }));
    }

    const normalized = [];
    rawCart.forEach(entry => {
        if (!entry || typeof entry !== 'object') return;
        const qty = sanitizeQty(entry.qty);
        if (qty <= 0) return;

        const menuItem = getAuthoritativeMenuItem(entry);
        if (!menuItem) {
            // Product was archived, deleted, or belongs to a hidden category -> reject silently only if unknown ID;
            // keep visible as unavailable if it was previously a valid local cart item so the customer notices
            if (entry.id !== undefined && entry.name) {
                normalized.push({
                    ...entry,
                    qty,
                    unavailable: true
                });
            }
            return;
        }

        let price = menuItem.price;
        let name = menuItem.name;
        let cartId = undefined;
        let optionIndex = undefined;
        let unavailable = menuItem.isAvailable !== true;

        if (menuItem.hasOptions) {
            const parsedIdx = parseOptionIndexFromEntry(entry);
            if (parsedIdx !== null && menuItem.options && menuItem.options[parsedIdx]) {
                const option = menuItem.options[parsedIdx];
                optionIndex = Number.isInteger(option.optionIndex) ? option.optionIndex : parsedIdx;
                cartId = `${menuItem.id}_${optionIndex}`;
                name = `${menuItem.name} (${option.name})`;
                price = option.price;
            } else {
                unavailable = true;
            }
        }

        const cleanEntry = {
            id: menuItem.id,
            firestoreId: menuItem.firestoreId,
            name,
            category: menuItem.category,
            price,
            image: menuItem.image,
            qty
        };
        if (menuItem.moqGroup) cleanEntry.moqGroup = menuItem.moqGroup;
        if (cartId !== undefined) cleanEntry.cartId = cartId;
        if (optionIndex !== undefined) cleanEntry.optionIndex = optionIndex;
        if (unavailable) cleanEntry.unavailable = true;

        const existingKey = String(cleanEntry.cartId || cleanEntry.id);
        const existing = normalized.find(c => String(c.cartId || c.id) === existingKey);
        if (existing) {
            existing.qty += qty;
        } else {
            normalized.push(cleanEntry);
        }
    });
    return normalized;
}

function getCupcakeMOQStatus(targetCart = cart) {
    let regularQty = 0;
    let miniQty = 0;
    let hasOtherProduct = false;
    let hasUnavailable = false;

    targetCart.forEach(item => {
        const qty = sanitizeQty(item.qty);
        if (qty <= 0) return;
        if (item.unavailable) {
            hasUnavailable = true;
            return; // Do not let unavailable items satisfy the mixed-cart exception
        }
        if (isMiniCupcakeItem(item)) {
            miniQty += qty;
        } else if (isCupcakeItem(item)) {
            regularQty += qty;
        } else {
            hasOtherProduct = true;
        }
    });

    const regularInvalid = !hasOtherProduct && regularQty > 0 && regularQty < CUPCAKE_MIN_QTY;
    const miniInvalid = !hasOtherProduct && miniQty > 0 && miniQty < MINI_CUPCAKE_MIN_QTY;
    const valid = !regularInvalid && !miniInvalid && !hasUnavailable;

    let violationType = null;
    if (regularInvalid && miniInvalid) {
        violationType = 'both';
    } else if (miniInvalid) {
        violationType = 'mini';
    } else if (regularInvalid) {
        violationType = 'regular';
    }

    return {
        cupcakeQty: regularQty,
        regularQty,
        miniQty,
        totalCupcakeQty: regularQty + miniQty,
        hasOtherProduct,
        hasUnavailable,
        needsMOQ: (regularQty > 0 || miniQty > 0) && !hasOtherProduct,
        regularInvalid,
        miniInvalid,
        regularRemaining: regularInvalid ? CUPCAKE_MIN_QTY - regularQty : 0,
        miniRemaining: miniInvalid ? MINI_CUPCAKE_MIN_QTY - miniQty : 0,
        remaining: miniInvalid ? MINI_CUPCAKE_MIN_QTY - miniQty : (regularInvalid ? CUPCAKE_MIN_QTY - regularQty : 0),
        violationType,
        valid
    };
}

function canAddCupcakeQty(itemId, addQty) {
    const qtyToAdd = sanitizeQty(addQty);
    if (qtyToAdd <= 0) return { allowed: false, reason: 'invalid_qty' };

    const status = getCupcakeMOQStatus(cart);
    if (status.hasOtherProduct) return { allowed: true };

    if (isMiniCupcakeItem(itemId)) {
        const projectedMiniQty = status.miniQty + qtyToAdd;
        if (projectedMiniQty < MINI_CUPCAKE_MIN_QTY) {
            return { allowed: false, reason: 'moq', mode: 'mini', projectedQty: projectedMiniQty };
        }
        return { allowed: true, projectedQty: projectedMiniQty };
    }

    const projectedRegularQty = status.regularQty + qtyToAdd;
    if (projectedRegularQty < CUPCAKE_MIN_QTY) {
        return { allowed: false, reason: 'moq', mode: 'regular', projectedQty: projectedRegularQty };
    }
    return { allowed: true, projectedQty: projectedRegularQty };
}

window.showMOQModal = function(mode = 'regular') {
    const overlay = document.getElementById('moqOverlay');
    const modal = document.getElementById('moqModal');
    const bodyEl = document.getElementById('moqModalBody');
    if (!overlay || !modal) return;

    if (bodyEl) {
        if (mode === 'mini') {
            bodyEl.innerHTML = `
                <p>Our mini cupcakes are freshly prepared with love!</p>
                <p>For standalone mini cupcake orders, we require a minimum order of 25 pieces.</p>
                <p>Ordering a cake too? You can add fewer mini cupcakes to your order!</p>
                <p class="moq-modal-thanks">Thank you for understanding.</p>
            `;
        } else if (mode === 'both') {
            bodyEl.innerHTML = `
                <p>Our cupcakes are freshly prepared with love!</p>
                <p>For standalone orders, we require a minimum of 12 regular cupcakes (combined) and 25 mini cupcakes.</p>
                <p>Ordering a cake too? You can add fewer cupcakes to your order!</p>
                <p class="moq-modal-thanks">Thank you for understanding.</p>
            `;
        } else {
            bodyEl.innerHTML = `
                <p>Our cupcakes are freshly prepared with love!</p>
                <p>For standalone cupcake orders, we require a minimum order of 12 pieces.</p>
                <p>Ordering a cake too? You can add fewer cupcakes to your order!</p>
                <p class="moq-modal-thanks">Thank you for understanding.</p>
            `;
        }
    }

    overlay.classList.add('active');
    modal.classList.add('active');
    const gotItBtn = document.getElementById('moqGotItBtn');
    if (gotItBtn) {
        setTimeout(() => gotItBtn.focus(), 50);
    }
};

window.closeMOQModal = function() {
    const overlay = document.getElementById('moqOverlay');
    const modal = document.getElementById('moqModal');
    if (overlay) overlay.classList.remove('active');
    if (modal) modal.classList.remove('active');
};

window.showCupcakeQtyModal = function(item) {
    const overlay = document.getElementById('cupcakeQtyOverlay');
    const modal = document.getElementById('cupcakeQtyModal');
    const nameEl = document.getElementById('cupcakeQtyProductName');
    const subtitleEl = document.getElementById('cupcakeQtySubtitle');
    const presetsEl = document.getElementById('cupcakeQtyPresets');
    const input = document.getElementById('cupcakeQtyInput');
    const priceNote = document.getElementById('cupcakeQtyPriceNote');
    const hintEl = document.getElementById('cupcakeQtyHint');
    if (!overlay || !modal || !input) return;

    const isMini = isMiniCupcakeItem(item);
    const minQty = isMini ? MINI_CUPCAKE_MIN_QTY : CUPCAKE_MIN_QTY;
    const status = getCupcakeMOQStatus(cart);
    const currentCategoryQty = isMini ? status.miniQty : status.regularQty;

    activeCupcakeItemId = item.id;
    nameEl.innerText = item.name;
    if (subtitleEl) {
        subtitleEl.innerText = `Select Quantity (Min. ${minQty} pcs standalone)`;
    }
    if (presetsEl) {
        const presetValues = isMini ? [12, 25, 36, 50] : [6, 12, 24, 36];
        presetsEl.innerHTML = presetValues
            .map(val => `<button type="button" class="cupcake-preset-btn" onclick="setCupcakeQtyInput(${val})">${val} pcs</button>`)
            .join('');
    }

    const defaultQty = status.hasOtherProduct ? 1 : Math.max(1, minQty - currentCategoryQty);
    input.value = defaultQty;

    if (priceNote) {
        priceNote.innerText = `Rs. ${item.price} per piece`;
    }
    if (hintEl) {
        if (isMini) {
            if (currentCategoryQty > 0 && !status.hasOtherProduct) {
                hintEl.innerText = `You currently have ${currentCategoryQty} mini cupcake${currentCategoryQty === 1 ? '' : 's'} in your cart. Standalone minimum is ${MINI_CUPCAKE_MIN_QTY} pcs.`;
            } else {
                hintEl.innerText = `Minimum ${MINI_CUPCAKE_MIN_QTY} mini cupcakes for standalone orders — or add a cake for any quantity.`;
            }
        } else {
            if (currentCategoryQty > 0 && !status.hasOtherProduct) {
                hintEl.innerText = `You currently have ${currentCategoryQty} cupcake${currentCategoryQty === 1 ? '' : 's'} in your cart. Combined minimum is ${CUPCAKE_MIN_QTY} pcs.`;
            } else {
                hintEl.innerText = `Minimum ${CUPCAKE_MIN_QTY} cupcakes combined for standalone orders — or add a cake for any quantity.`;
            }
        }
    }

    updateCupcakeQtySubtotal();
    overlay.classList.add('active');
    modal.classList.add('active');
};

window.closeCupcakeQtyModal = function() {
    const overlay = document.getElementById('cupcakeQtyOverlay');
    const modal = document.getElementById('cupcakeQtyModal');
    if (overlay) overlay.classList.remove('active');
    if (modal) modal.classList.remove('active');
    activeCupcakeItemId = null;
};

window.setCupcakeQtyInput = function(value) {
    const input = document.getElementById('cupcakeQtyInput');
    if (!input) return;
    input.value = Math.max(1, sanitizeQty(value) || 1);
    updateCupcakeQtySubtotal();
};

window.stepCupcakeQtyInput = function(delta) {
    const input = document.getElementById('cupcakeQtyInput');
    if (!input) return;
    const current = sanitizeQty(input.value) || 1;
    input.value = Math.max(1, current + delta);
    updateCupcakeQtySubtotal();
};

window.updateCupcakeQtySubtotal = function() {
    const input = document.getElementById('cupcakeQtyInput');
    const subtotalEl = document.getElementById('cupcakeQtySubtotal');
    const presets = document.querySelectorAll('.cupcake-preset-btn');
    if (!input || activeCupcakeItemId === null) return;

    const item = getAuthoritativeMenuItem(activeCupcakeItemId);
    const qty = Math.max(1, sanitizeQty(input.value) || 0);
    if (subtotalEl && item) {
        subtotalEl.innerText = qty > 0 ? `Subtotal: Rs. ${item.price * qty}` : '';
    }
    presets.forEach(btn => {
        const val = parseInt(btn.textContent, 10);
        btn.classList.toggle('active', val === sanitizeQty(input.value));
    });
};

window.confirmAddCupcakeQty = function() {
    if (activeCupcakeItemId === null) return;
    const input = document.getElementById('cupcakeQtyInput');
    const item = getAuthoritativeMenuItem(activeCupcakeItemId);
    if (!item || !input || item.isAvailable !== true) return;

    const qty = sanitizeQty(input.value);
    if (qty <= 0) {
        input.value = 1;
        updateCupcakeQtySubtotal();
        return;
    }

    const check = canAddCupcakeQty(item, qty);
    if (!check.allowed) {
        showMOQModal(check.mode || 'regular');
        return;
    }

    const existing = cart.find(c => !c.cartId && sameId(c.id, item.id));
    if (existing) {
        existing.qty += qty;
    } else {
        cart.push({
            id: item.id,
            firestoreId: item.firestoreId,
            name: item.name,
            category: item.category,
            moqGroup: item.moqGroup || undefined,
            price: item.price,
            image: item.image,
            qty: qty
        });
    }

    syncMenuCardFooter(item.id);
    saveCart();
    updateCartUI();
    closeCupcakeQtyModal();
    animateCartIcon();
    showCartFeedback(`+${qty}`);
};

function syncMenuCardFooter(itemId) {
    const actionsContainer = document.getElementById(`footer-actions-${itemId}`);
    if (!actionsContainer) return;

    const item = getAuthoritativeMenuItem(itemId);
    if (!item || item.hasOptions) return;

    if (item.isAvailable !== true) {
        actionsContainer.outerHTML = `
            <div id="footer-actions-${escapeHTML(item.id)}" style="width:100%">
                <button class="btn-add btn-unavailable" disabled aria-disabled="true">Unavailable</button>
            </div>
        `;
        return;
    }

    const existing = cart.find(c => !c.cartId && sameId(c.id, item.id));
    const qty = existing ? existing.qty : 0;
    const safeArg = escapeJSArg(item.id);

    if (qty > 0) {
        actionsContainer.outerHTML = `
            <div class="qty-selector-morphed" id="footer-actions-${escapeHTML(item.id)}">
                <button class="qty-btn" onclick="updateQty('${safeArg}', -1)">-</button>
                <input type="text" class="qty-input" id="qty-${escapeHTML(item.id)}" value="${qty}" readonly>
                <button class="qty-btn" onclick="updateQty('${safeArg}', 1)">+</button>
            </div>
        `;
    } else {
        actionsContainer.outerHTML = `
            <div id="footer-actions-${escapeHTML(item.id)}" style="width:100%">
                <button class="btn-add" onclick="triggerAddToCart('${safeArg}', event)">ADD</button>
            </div>
        `;
    }
}

// --- Inject Components ---
function injectComponents() {
    document.body.insertAdjacentHTML('afterbegin', navbarHTML);
    document.body.insertAdjacentHTML(
        'beforeend',
        footerHTML + floatingWaHTML + optionsModalHTML + cartModalHTML + cupcakeQtyModalHTML + moqModalHTML + checkoutModalHTML
    );
}

// Global Variables
let cart = [];
let themeToggle, navbar, hamburger, navLinks, menuGrid, menuFiltersEl, filterBtns, searchInput;
let cartBtn, closeCartBtn, cartModal, modalOverlay, cartItemsContainer, cartTotalValue, cartCount, checkoutBtn;
let activePage = 'index';

// --- Dynamic Catalog Loading (Firestore) ---
function showMenuSkeletons() {
    if (!menuGrid) return;
    menuGrid.innerHTML = '';
    for (let i = 0; i < 6; i++) {
        menuGrid.innerHTML += `
            <div class="skeleton-card">
                <div class="skeleton-img"></div>
                <div class="skeleton-text title"></div>
                <div class="skeleton-text desc-1"></div>
                <div class="skeleton-text desc-2"></div>
                <div class="skeleton-footer"></div>
            </div>
        `;
    }
}

function showMenuError(message) {
    if (!menuGrid) return;
    menuGrid.innerHTML = `
        <div class="menu-error-state">
            <i class="ph ph-warning-circle"></i>
            <h3>Unable to load menu right now</h3>
            <p>${escapeHTML(message || 'Please check your internet connection and try again.')}</p>
            <button type="button" class="btn-primary" onclick="retryLoadCatalog()">
                <i class="ph ph-arrow-clockwise"></i> Retry
            </button>
        </div>
    `;
}

function renderDynamicCategoryFilters(categories, activeCategory = 'All') {
    if (!menuFiltersEl || !Array.isArray(categories) || categories.length === 0) return;

    const buttons = [
        `<button class="filter-btn${activeCategory === 'All' ? ' active' : ''}" data-filter="All">All</button>`,
        ...categories.map(cat => {
            const isActive = activeCategory === cat.name ? ' active' : '';
            return `<button class="filter-btn${isActive}" data-filter="${escapeHTML(cat.name)}">${escapeHTML(cat.name)}</button>`;
        })
    ];
    menuFiltersEl.innerHTML = buttons.join('');
    filterBtns = document.querySelectorAll('.filter-btn');
    filterBtns.forEach(btn => {
        btn.addEventListener('click', (e) => {
            window.filterMenu(e.currentTarget.dataset.filter);
        });
    });
}

function enhanceHomepageSeasonalSlider() {
    const slider = document.getElementById('seasonalSlider');
    const nameOverlay = document.getElementById('seasonalSliderName');
    if (!slider || !catalogLoaded || menuItems.length === 0) return;

    // Pick live published & available Seasonal items (prefer Creamy Cakes / cakes) or fallback to Featured
    let picks = menuItems.filter(p => p.isAvailable && p.tags.some(t => t.toLowerCase() === 'seasonal') && p.category === 'Creamy Cakes');
    if (picks.length === 0) {
        picks = menuItems.filter(p => p.isAvailable && p.tags.some(t => t.toLowerCase() === 'seasonal'));
    }
    if (picks.length < 3) {
        const extras = menuItems.filter(p => p.isAvailable && p.category === 'Creamy Cakes' && !picks.some(x => x.firestoreId === p.firestoreId));
        picks = [...picks, ...extras].slice(0, 3);
    }
    if (picks.length === 0) return;

    const slidesHTML = picks.map((p, idx) => `
        <img src="${escapeHTML(p.image)}" class="slide${idx === 0 ? ' active' : ''}" alt="${escapeHTML(p.name)}" data-name="${escapeHTML(p.name)}" data-cat="${escapeHTML(p.category)}" data-id="${escapeHTML(p.id)}">
    `).join('');

    slider.innerHTML = `
        ${slidesHTML}
        <div class="image-overlay">
            <span id="seasonalSliderName">${escapeHTML(picks[0].name)}</span>
        </div>
        <button class="slider-btn prev-btn" onclick="nextSlide('seasonalSlider', -1)">&#10094;</button>
        <button class="slider-btn next-btn" onclick="nextSlide('seasonalSlider', 1)">&#10095;</button>
    `;
    if (nameOverlay) {
        // Already recreated inside innerHTML
    }
}

async function ensureCatalogModule() {
    if (window.BakeShopCatalog) return window.BakeShopCatalog;

    // Wait briefly if <script type="module" src="shared/public-catalog.js"> is still executing
    const waited = await new Promise(resolve => {
        if (window.BakeShopCatalog) return resolve(window.BakeShopCatalog);
        const timer = setTimeout(() => resolve(null), 4000);
        window.addEventListener('bakeshop:catalog-module-ready', () => {
            clearTimeout(timer);
            resolve(window.BakeShopCatalog || null);
        }, { once: true });
    });
    if (waited) return waited;

    // Fallback dynamic ESM import if page didn't include the module script tag
    const mod = await import('/shared/public-catalog.js?v=1');
    return mod;
}

async function loadPublicCatalog({ forceRefresh = false } = {}) {
    if (catalogLoading) return;
    catalogLoading = true;
    catalogError = null;

    if (activePage === 'menu' && menuGrid) {
        showMenuSkeletons();
    }

    if (window.location.protocol === 'file:') {
        catalogLoading = false;
        if (activePage === 'menu' && menuGrid) {
            showMenuError('This page cannot load Firestore when opened directly from a folder (file://). Please open http://127.0.0.1:3000/menu.html while the local server is running.');
        }
        return;
    }

    try {
        const loader = await ensureCatalogModule();
        const result = await loader.loadCatalog({ forceRefresh });
        menuCategories = result.categories || [];
        menuItems = result.products || [];
        catalogLoaded = true;
        catalogError = null;

        // Re-validate cart against authoritative Firestore catalog now that it is loaded
        cart = normalizeCart(cart);
        saveCart();
        updateCartUI();

        if (activePage === 'menu' && menuGrid) {
            const urlParams = new URLSearchParams(window.location.search);
            const requestedCat = pendingMenuRender || urlParams.get('category') || 'All';
            pendingMenuRender = null;

            const validCat = requestedCat === 'All' || menuCategories.some(c => c.name === requestedCat)
                ? requestedCat
                : 'All';
            renderDynamicCategoryFilters(menuCategories, validCat);
            window.filterMenu(validCat, { skipSkeleton: true });

            if (window.location.hash) {
                setTimeout(() => {
                    const targetEl = document.querySelector(window.location.hash);
                    if (targetEl) {
                        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }
                }, 400);
            }
        }

        if (activePage === 'home' || document.getElementById('seasonalSlider')) {
            enhanceHomepageSeasonalSlider();
        }
    } catch (err) {
        catalogError = err;
        console.error('[catalog] Failed to load live Firestore menu:', err?.code || err?.message);
        if (activePage === 'menu' && menuGrid) {
            showMenuError('We could not fetch the latest menu from our server. Please check your connection and retry.');
        }
    } finally {
        catalogLoading = false;
    }
}

window.retryLoadCatalog = function() {
    loadPublicCatalog({ forceRefresh: true });
};

// --- Initialization ---
function initApp() {
    injectComponents();

    themeToggle = document.getElementById('themeToggle');
    navbar = document.getElementById('navbar');
    hamburger = document.getElementById('hamburger');
    navLinks = document.getElementById('navLinks');

    menuGrid = document.getElementById('menuGrid');
    menuFiltersEl = document.getElementById('menuFilters');
    filterBtns = document.querySelectorAll('.filter-btn');
    searchInput = document.getElementById('searchInput');

    cartBtn = document.getElementById('cartBtn');
    closeCartBtn = document.getElementById('closeCartBtn');
    cartModal = document.getElementById('cartModal');
    modalOverlay = document.getElementById('modalOverlay');
    cartItemsContainer = document.getElementById('cartItemsContainer');
    cartTotalValue = document.getElementById('cartTotalValue');
    cartCount = document.getElementById('cartCount');
    checkoutBtn = document.getElementById('checkoutBtn');

    initTheme();
    initSliders();
    setupEventListeners();
    loadCart();

    const path = window.location.pathname;
    activePage = 'index';
    if (path.includes('home.html')) activePage = 'home';
    if (path.includes('menu.html')) activePage = 'menu';
    if (path.includes('custom-cakes.html')) activePage = 'custom-cakes';
    if (path.includes('gallery.html')) activePage = 'gallery';
    if (path.includes('about.html')) activePage = 'about';

    const activeLink = document.querySelector(`.nav-links a[data-page="${activePage}"]`);
    if (activeLink) {
        document.querySelectorAll('.nav-links a').forEach(l => l.classList.remove('active'));
        activeLink.classList.add('active');
    }

    // Load live Firestore catalog across public pages so menu & cart stay in sync
    loadPublicCatalog();

    if (activePage === 'custom-cakes') {
        const form = document.getElementById('customCakeForm');
        if (form) {
            form.addEventListener('submit', (e) => {
                e.preventDefault();
                alert("Thank you! Your custom cake request has been received. We will contact you on WhatsApp shortly to discuss details.");
                e.target.reset();
            });
        }
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
} else {
    initApp();
}

// --- Slider Logic ---
function initSliders() {
    const sliders = document.querySelectorAll('.auto-slider');
    sliders.forEach(slider => {
        const slides = slider.querySelectorAll('.slide');
        if (slides.length <= 1) return;
        let currentSlide = 0;
        setInterval(() => {
            slides[currentSlide].classList.remove('active');
            currentSlide = (currentSlide + 1) % slides.length;
            slides[currentSlide].classList.add('active');
        }, 3000);
    });
}

window.nextSlide = function(sliderId, direction) {
    const slider = document.getElementById(sliderId);
    if (!slider) return;
    const slides = slider.querySelectorAll('.slide');
    if (slides.length <= 1) return;
    const nameOverlay = slider.querySelector(`#${sliderId}Name`);
    let activeIndex = Array.from(slides).findIndex(s => s.classList.contains('active'));
    if (activeIndex === -1) activeIndex = 0;
    slides[activeIndex].classList.remove('active');
    activeIndex = (activeIndex + direction + slides.length) % slides.length;
    slides[activeIndex].classList.add('active');
    if (nameOverlay) {
        nameOverlay.innerText = slides[activeIndex].getAttribute('data-name') || '';
    }
};

// --- Theme Management ---
function initTheme() {
    const currentTheme = localStorage.getItem('theme');
    if (currentTheme) {
        document.documentElement.setAttribute('data-theme', currentTheme);
        updateThemeIcon(currentTheme);
    }
}

function updateThemeIcon(theme) {
    if (!themeToggle) return;
    const icon = themeToggle.querySelector('i');
    if (theme === 'dark') {
        icon.className = 'ph ph-sun';
    } else {
        icon.className = 'ph ph-moon';
    }
}

// --- Event Listeners ---
function setupEventListeners() {
    themeToggle.addEventListener('click', () => {
        let theme = document.documentElement.getAttribute('data-theme');
        if (theme === 'dark') {
            document.documentElement.setAttribute('data-theme', 'light');
            localStorage.setItem('theme', 'light');
            updateThemeIcon('light');
        } else {
            document.documentElement.setAttribute('data-theme', 'dark');
            localStorage.setItem('theme', 'dark');
            updateThemeIcon('dark');
        }
    });

    window.addEventListener('scroll', () => {
        if (window.scrollY > 50) {
            navbar.classList.add('scrolled');
        } else {
            navbar.classList.remove('scrolled');
        }
    });

    hamburger.addEventListener('click', () => {
        navLinks.classList.toggle('active');
    });

    cartBtn.addEventListener('click', openCart);
    closeCartBtn.addEventListener('click', closeCart);
    modalOverlay.addEventListener('click', closeCart);
    checkoutBtn.addEventListener('click', handleCheckout);

    // Checkout Details modal wiring
    const coForm = document.getElementById('checkoutDetailsForm');
    if (coForm) {
        coForm.addEventListener('submit', submitOrderToServer);
    }
    document.querySelectorAll('input[name="coFulfillment"]').forEach(radio => {
        radio.addEventListener('change', () => {
            const addrGroup = document.getElementById('coAddressGroup');
            const addrInput = document.getElementById('coAddress');
            const isDelivery = radio.value === 'delivery' && radio.checked;
            if (addrGroup) addrGroup.style.display = isDelivery ? 'block' : 'none';
            if (addrInput) addrInput.required = isDelivery;
        });
    });

    // Keyboard Escape closes open modals; Enter confirms cupcake qty
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            const coModal = document.getElementById('checkoutDetailsModal');
            const moqModal = document.getElementById('moqModal');
            const cupcakeModal = document.getElementById('cupcakeQtyModal');
            if (coModal && coModal.classList.contains('active')) {
                closeCheckoutDetailsModal();
            } else if (moqModal && moqModal.classList.contains('active')) {
                closeMOQModal();
            } else if (cupcakeModal && cupcakeModal.classList.contains('active')) {
                closeCupcakeQtyModal();
            } else if (cartModal && cartModal.classList.contains('active')) {
                closeCart();
            }
        } else if (e.key === 'Enter' && e.target && e.target.id === 'cupcakeQtyInput') {
            e.preventDefault();
            confirmAddCupcakeQty();
        }
    });

    // Keep cart synced & re-validated across browser tabs
    window.addEventListener('storage', (e) => {
        if (e.key === 'bakeShopCart') {
            loadCart();
            if (menuGrid && catalogLoaded) {
                menuItems.filter(m => !m.hasOptions).forEach(m => syncMenuCardFooter(m.id));
            }
        }
    });

    if (filterBtns.length > 0) {
        filterBtns.forEach(btn => {
            btn.addEventListener('click', (e) => {
                window.filterMenu(e.currentTarget.dataset.filter);
            });
        });
    }

    if (searchInput) {
        searchInput.addEventListener('input', () => {
            const activeCategoryBtn = document.querySelector('.filter-btn.active');
            const activeCategory = activeCategoryBtn ? activeCategoryBtn.dataset.filter : 'All';
            window.filterMenu(activeCategory);
        });
    }
}

// --- Menu Rendering & Filtering ---
function paintMenuItems(items) {
    menuGrid.innerHTML = '';
    if (items.length === 0) {
        menuGrid.innerHTML = `
            <div class="menu-empty-state">
                <i class="ph ph-magnifying-glass"></i>
                <p>No items found matching your selection.</p>
            </div>
        `;
        return;
    }

    items.forEach((item, index) => {
        const cartItem = cart.find(c => !c.cartId && sameId(c.id, item.id));
        const qty = cartItem ? cartItem.qty : 0;
        const safeArg = escapeJSArg(item.id);
        const safeId = escapeHTML(item.id);
        const isUnavailable = item.isAvailable !== true;

        const itemEl = document.createElement('div');
        itemEl.className = `menu-item${isUnavailable ? ' is-unavailable' : ''}`;
        itemEl.style.opacity = '0';
        itemEl.style.transform = 'translateY(20px)';

        let footerHTML = '';
        if (isUnavailable) {
            footerHTML = `
                <div id="footer-actions-${safeId}" style="width:100%">
                    <button class="btn-add btn-unavailable" disabled aria-disabled="true">Unavailable</button>
                </div>
            `;
        } else if (qty > 0 && !item.hasOptions) {
            footerHTML = `
                <div class="qty-selector-morphed" id="footer-actions-${safeId}">
                    <button class="qty-btn" onclick="updateQty('${safeArg}', -1)">-</button>
                    <input type="text" class="qty-input" id="qty-${safeId}" value="${qty}" readonly>
                    <button class="qty-btn" onclick="updateQty('${safeArg}', 1)">+</button>
                </div>
            `;
        } else {
            footerHTML = `
                <div id="footer-actions-${safeId}" style="width:100%">
                    <button class="btn-add" onclick="triggerAddToCart('${safeArg}', event)">ADD</button>
                </div>
            `;
        }

        const tagsHTML = item.tags && item.tags.length > 0
            ? `<div class="menu-item-tags">
                ${item.tags.map(tag => `<span class="menu-tag tag-${escapeHTML(tag.replace(/\s+/g, '-').toLowerCase())}">${escapeHTML(tag)}</span>`).join('')}
               </div>`
            : '';

        const unavailableBadge = isUnavailable
            ? `<span class="unavailable-overlay-badge">Currently Unavailable</span>`
            : '';

        itemEl.innerHTML = `
            <div class="menu-item-image">
                <img src="${escapeHTML(item.image)}" alt="${escapeHTML(item.name)}" id="img-${safeId}" loading="lazy">
                ${tagsHTML}
                ${unavailableBadge}
            </div>
            <div class="menu-item-header">
                <div class="menu-item-title">${escapeHTML(item.name)}</div>
            </div>
            <div class="menu-item-desc">${escapeHTML(item.desc)}</div>
            <div class="menu-item-info">
                <span class="info-weight">${escapeHTML(item.weight)}</span>
                <span class="info-price">Rs. ${escapeHTML(item.price)}</span>
            </div>
            <div class="menu-item-footer">
                ${footerHTML}
            </div>
        `;
        menuGrid.appendChild(itemEl);

        if (window.gsap) {
            gsap.to(itemEl, {
                opacity: 1,
                y: 0,
                duration: 0.45,
                delay: Math.min(index, 12) * 0.04,
                ease: "power2.out"
            });
        } else {
            itemEl.style.opacity = '1';
            itemEl.style.transform = 'none';
        }
    });
}

function renderMenu(items, { skipSkeleton = false } = {}) {
    if (!menuGrid) return;
    if (skipSkeleton) {
        paintMenuItems(items);
        return;
    }
    showMenuSkeletons();
    setTimeout(() => paintMenuItems(items), 180);
}

window.filterMenu = function(category, options = {}) {
    if (!menuGrid) return;

    if (!catalogLoaded) {
        pendingMenuRender = category;
        return;
    }

    if (filterBtns) {
        filterBtns.forEach(b => {
            b.classList.remove('active');
            if (b.dataset.filter === category) {
                b.classList.add('active');
            }
        });
    }

    let filtered = menuItems;
    if (category !== 'All') {
        filtered = menuItems.filter(item => item.category === category);
    }

    if (searchInput) {
        const searchTerm = searchInput.value.trim().toLowerCase();
        if (searchTerm) {
            filtered = filtered.filter(item =>
                item.name.toLowerCase().includes(searchTerm) ||
                item.desc.toLowerCase().includes(searchTerm) ||
                (item.tags || []).some(t => t.toLowerCase().includes(searchTerm))
            );
        }
    }

    renderMenu(filtered, options);
};

// --- Premium Cart Logic ---
window.showOptionsModal = function(item) {
    if (!item || item.isAvailable !== true) return;
    const overlay = document.getElementById('optionsModalOverlay');
    const modal = document.getElementById('optionsModal');
    const container = document.getElementById('optionsContainer');

    document.getElementById('optionsProductName').innerText = item.name;

    const noteEl = document.getElementById('customDecorNote');
    if (noteEl) {
        noteEl.style.display = item.customDecorNote ? 'block' : 'none';
    }

    overlay.style.display = 'block';
    modal.style.display = 'block';

    const safeArg = escapeJSArg(item.id);
    container.innerHTML = item.options.map((opt, index) => `
        <div style="display: flex; justify-content: space-between; align-items: center; padding: 10px; border: 1px solid rgba(212,175,55,0.3); border-radius: 8px;">
            <div>
                <div style="font-weight: 600; color: var(--text-main); font-size: 0.95rem;">${escapeHTML(opt.name)}</div>
                <div style="color: var(--accent-gold); font-size: 0.85rem; margin-top: 4px;">Rs. ${escapeHTML(opt.price)}</div>
            </div>
            <button class="btn-add" style="padding: 5px 15px; width: auto; font-size: 0.8rem;" onclick="addOptionToCart('${safeArg}', ${index})">Add</button>
        </div>
    `).join('');

    overlay.onclick = closeOptionsModal;
};

window.closeOptionsModal = function() {
    document.getElementById('optionsModalOverlay').style.display = 'none';
    document.getElementById('optionsModal').style.display = 'none';
};

window.addOptionToCart = function(itemId, optionIndex) {
    const item = getAuthoritativeMenuItem(itemId);
    if (!item || item.isAvailable !== true || !item.options || !item.options[optionIndex]) return;
    const option = item.options[optionIndex];
    const resolvedIdx = Number.isInteger(option.optionIndex) ? option.optionIndex : optionIndex;

    const cartId = `${item.id}_${resolvedIdx}`;
    const existing = cart.find(c => String(c.cartId) === String(cartId));

    if (existing) {
        existing.qty += 1;
    } else {
        cart.push({
            id: item.id,
            firestoreId: item.firestoreId,
            cartId,
            optionIndex: resolvedIdx,
            name: `${item.name} (${option.name})`,
            category: item.category,
            price: option.price,
            image: item.image,
            qty: 1
        });
    }

    saveCart();
    updateCartUI();
    closeOptionsModal();
    animateCartIcon();
    showCartFeedback();
};

function loadCart() {
    const savedCart = localStorage.getItem('bakeShopCart');
    if (savedCart) {
        try {
            cart = normalizeCart(JSON.parse(savedCart));
        } catch {
            cart = [];
        }
    } else {
        cart = [];
    }
    if (catalogLoaded) {
        saveCart();
    }
    updateCartUI();
}

function saveCart() {
    localStorage.setItem('bakeShopCart', JSON.stringify(cart));
}

window.triggerAddToCart = function(id, event) {
    const item = getAuthoritativeMenuItem(id);
    if (!item || item.isAvailable !== true) return;
    if (item.hasOptions) {
        showOptionsModal(item);
        return;
    }

    if (isCupcakeItem(item)) {
        const moqStatus = getCupcakeMOQStatus(cart);
        if (!moqStatus.hasOtherProduct) {
            const isMini = isMiniCupcakeItem(item);
            if ((isMini && moqStatus.miniQty < MINI_CUPCAKE_MIN_QTY) || (!isMini && moqStatus.regularQty < CUPCAKE_MIN_QTY)) {
                showCupcakeQtyModal(item);
                return;
            }
        }
    }

    const safeArg = escapeJSArg(item.id);
    const safeId = escapeHTML(item.id);
    const actionsContainer = document.getElementById(`footer-actions-${item.id}`);
    if (actionsContainer) {
        actionsContainer.outerHTML = `
            <div class="qty-selector-morphed" id="footer-actions-${safeId}" style="opacity: 0; transform: scale(0.9);">
                <button class="qty-btn" onclick="updateQty('${safeArg}', -1)">-</button>
                <input type="text" class="qty-input" id="qty-${safeId}" value="1" readonly>
                <button class="qty-btn" onclick="updateQty('${safeArg}', 1)">+</button>
            </div>
        `;
        const newSelector = document.getElementById(`footer-actions-${item.id}`);
        if (window.gsap) {
            gsap.to(newSelector, { opacity: 1, scale: 1, duration: 0.4, ease: "back.out(1.5)" });
        } else {
            newSelector.style.opacity = '1';
            newSelector.style.transform = 'scale(1)';
        }
    }

    const existing = cart.find(c => !c.cartId && sameId(c.id, item.id));
    if (existing) {
        existing.qty += 1;
    } else {
        cart.push({
            id: item.id,
            firestoreId: item.firestoreId,
            name: item.name,
            category: item.category,
            moqGroup: item.moqGroup || undefined,
            price: item.price,
            image: item.image,
            qty: 1
        });
    }
    saveCart();
    updateCartUI();

    if (event && window.gsap) {
        createFlyingItem(item.id, event);
    } else {
        animateCartIcon();
    }
};

window.updateQty = function(id, change) {
    const existing = cart.find(c => !c.cartId && sameId(c.id, id));
    if (!existing) return;

    existing.qty = sanitizeQty(existing.qty) + change;

    if (existing.qty <= 0) {
        cart = cart.filter(c => !(!c.cartId && sameId(c.id, id)));
        syncMenuCardFooter(id);
    } else {
        const input = document.getElementById(`qty-${id}`);
        if (input) {
            input.value = existing.qty;
            if (window.gsap && change > 0) {
                gsap.fromTo(input, { scale: 1.5, color: 'var(--accent-gold)' }, { scale: 1, color: 'var(--text-main)', duration: 0.3, ease: "back.out(2)" });
            }
        }
    }

    saveCart();
    updateCartUI();

    if (change > 0 && window.gsap) {
        animateCartIcon();
    }
};

window.updateCartItemQty = function(cartKey, change) {
    const existing = cart.find(c => String(c.cartId || c.id) === String(cartKey));
    if (!existing) return;

    existing.qty = sanitizeQty(existing.qty) + change;
    if (existing.qty <= 0) {
        cart = cart.filter(c => String(c.cartId || c.id) !== String(cartKey));
    }

    saveCart();
    updateCartUI();
    if (!existing.cartId) {
        syncMenuCardFooter(existing.id);
    }

    if (change > 0 && window.gsap) {
        animateCartIcon();
    }
};

function createFlyingItem(id) {
    if (!cartBtn) return;
    const sourceImg = document.getElementById(`img-${id}`);
    if (!sourceImg) return;

    const sourceRect = sourceImg.getBoundingClientRect();
    const cartRect = cartBtn.getBoundingClientRect();

    const flyingImg = document.createElement('img');
    flyingImg.src = sourceImg.src;
    flyingImg.className = 'flying-thumbnail';
    document.body.appendChild(flyingImg);

    gsap.set(flyingImg, {
        x: sourceRect.left,
        y: sourceRect.top,
        width: sourceRect.width,
        height: sourceRect.height,
        borderRadius: "8px"
    });

    const targetX = cartRect.left + cartRect.width / 2 - 20;
    const targetY = cartRect.top + cartRect.height / 2 - 20;

    const tl = gsap.timeline({
        onComplete: () => {
            flyingImg.remove();
            animateCartIcon();
            showCartFeedback();
        }
    });

    tl.to(flyingImg, { x: targetX, duration: 0.65, ease: "power2.inOut" }, 0)
        .to(flyingImg, { y: targetY, duration: 0.65, ease: "back.in(1.2)" }, 0)
        .to(flyingImg, { width: 40, height: 40, opacity: 0.2, duration: 0.65, ease: "power2.inOut" }, 0);
}

function animateCartIcon() {
    if (!cartBtn) return;
    if (window.gsap) {
        cartBtn.classList.add('cart-icon-glow');
        gsap.fromTo(cartBtn,
            { scale: 1.3 },
            { scale: 1, duration: 0.5, ease: "elastic.out(1, 0.5)", onComplete: () => cartBtn.classList.remove('cart-icon-glow') }
        );
        if (cartCount) {
            gsap.fromTo(cartCount, { scale: 1.5 }, { scale: 1, duration: 0.4, ease: "back.out(2)" });
        }
    }
}

function showCartFeedback(text = "+1") {
    if (!cartBtn) return;
    let feedback = document.querySelector('.cart-feedback-float');
    if (!feedback) {
        feedback = document.createElement('div');
        feedback.className = 'cart-feedback-float';
        cartBtn.parentElement.appendChild(feedback);
    }

    feedback.innerText = text;
    if (!window.gsap) return;

    gsap.killTweensOf(feedback);
    gsap.fromTo(feedback, { y: 0, opacity: 0 }, { y: -30, opacity: 1, duration: 0.4, ease: "back.out(2)" });
    gsap.to(feedback, { y: -40, opacity: 0, duration: 0.3, delay: 0.8 });
}

window.removeFromCart = function(cartId) {
    const removed = cart.find(c => String(c.cartId || c.id) === String(cartId));
    cart = cart.filter(c => String(c.cartId || c.id) !== String(cartId));
    saveCart();
    updateCartUI();
    if (removed && !removed.cartId) {
        syncMenuCardFooter(removed.id);
    }
};

function updateCartMOQState() {
    const warningEl = document.getElementById('cartMoqWarning');
    const status = getCupcakeMOQStatus(cart);

    if (warningEl) {
        if (!status.valid) {
            const lines = [];
            if (status.hasUnavailable) {
                lines.push(`<div><strong>Some items are no longer available.</strong> Please remove unavailable items before checking out.</div>`);
            }
            if (status.regularInvalid) {
                lines.push(`<div><strong>Minimum 12 cupcakes required</strong> for standalone orders (${status.regularQty}/${CUPCAKE_MIN_QTY} in cart). Add ${status.regularRemaining} more cupcake${status.regularRemaining === 1 ? '' : 's'}, or add a cake or any other product.</div>`);
            }
            if (status.miniInvalid) {
                lines.push(`<div><strong>Minimum 25 mini cupcakes required</strong> for standalone orders (${status.miniQty}/${MINI_CUPCAKE_MIN_QTY} in cart). Add ${status.miniRemaining} more mini cupcake${status.miniRemaining === 1 ? '' : 's'}, or add a cake or any other product.</div>`);
            }
            warningEl.style.display = 'flex';
            warningEl.innerHTML = `
                <i class="ph ph-warning-circle" aria-hidden="true"></i>
                <div style="display:flex; flex-direction:column; gap:0.4rem;">${lines.join('')}</div>
            `;
        } else {
            warningEl.style.display = 'none';
            warningEl.innerHTML = '';
        }
    }

    if (checkoutBtn) {
        const shouldDisable = cart.length === 0 || !status.valid;
        checkoutBtn.disabled = shouldDisable;
        checkoutBtn.setAttribute('aria-disabled', shouldDisable ? 'true' : 'false');
        checkoutBtn.classList.toggle('btn-disabled', shouldDisable);
    }
}

function updateCartUI() {
    if (!cartCount || !cartItemsContainer || !cartTotalValue) return;

    cartCount.innerText = cart.reduce((sum, item) => sum + sanitizeQty(item.qty), 0);

    if (cart.length === 0) {
        cartItemsContainer.innerHTML = `
            <div style="text-align:center; padding: 3rem 1rem;">
                <i class="ph ph-shopping-bag" style="font-size: 3rem; color: var(--border-color); margin-bottom: 1rem;"></i>
                <p style="color:var(--text-muted); font-size: 1.1rem;">Your cart feels light.</p>
                <p style="color:var(--text-muted); font-size: 0.9rem;">Add some delicious treats!</p>
            </div>
        `;
        cartTotalValue.innerText = 'Rs. 0';
        updateCartMOQState();
        return;
    }

    cartItemsContainer.innerHTML = '';
    let total = 0;

    cart.forEach((item, index) => {
        const itemKey = String(item.cartId || item.id);
        const safeKeyArg = escapeJSArg(itemKey);
        const itemTotal = (Number(item.price) || 0) * item.qty;
        if (!item.unavailable) total += itemTotal;

        const el = document.createElement('div');
        el.className = `cart-item${item.unavailable ? ' cart-item-unavailable' : ''}`;
        el.innerHTML = `
            <img src="${escapeHTML(item.image)}" alt="${escapeHTML(item.name)}" style="width: 60px; height: 60px; object-fit: cover; border-radius: var(--radius-sm);">
            <div class="cart-item-info">
                <div class="cart-item-title">${escapeHTML(item.name)}</div>
                ${item.unavailable
                    ? `<div class="cart-unavailable-label">Unavailable — please remove</div>`
                    : `<div class="cart-item-price">Rs. ${escapeHTML(item.price)} x ${item.qty}</div>
                       <div class="cart-item-qty">
                           <button type="button" class="cart-qty-btn" onclick="updateCartItemQty('${safeKeyArg}', -1)" aria-label="Decrease quantity">-</button>
                           <span class="cart-qty-value">${item.qty}</span>
                           <button type="button" class="cart-qty-btn" onclick="updateCartItemQty('${safeKeyArg}', 1)" aria-label="Increase quantity">+</button>
                       </div>`
                }
            </div>
            <div style="display:flex; flex-direction:column; align-items:flex-end; gap:0.5rem;">
                <div style="font-weight:700; color:var(--accent-gold)">Rs. ${itemTotal}</div>
                <button class="cart-item-remove" onclick="removeFromCart('${safeKeyArg}')" aria-label="Remove ${escapeHTML(item.name)}">
                    <i class="ph ph-trash"></i>
                </button>
            </div>
        `;
        cartItemsContainer.appendChild(el);

        if (window.gsap && cartModal.classList.contains('active')) {
            gsap.fromTo(el, { x: 20, opacity: 0 }, { x: 0, opacity: 1, duration: 0.4, delay: index * 0.05, ease: "power2.out" });
        }
    });

    cartTotalValue.innerText = `Rs. ${total}`;
    updateCartMOQState();
}

function openCart() {
    if (cartModal && modalOverlay) {
        updateCartMOQState();
        cartModal.classList.add('active');
        modalOverlay.classList.add('active');
    }
}

function closeCart() {
    if (cartModal && modalOverlay) {
        cartModal.classList.remove('active');
        modalOverlay.classList.remove('active');
    }
}

// --- Checkout Details Modal & Secure Server-Side Order Creation ---
function showCheckoutError(msg) {
    const box = document.getElementById('checkoutErrorBox');
    if (!box) return;
    box.textContent = msg;
    box.style.display = 'block';
}

function clearCheckoutError() {
    const box = document.getElementById('checkoutErrorBox');
    if (!box) return;
    box.textContent = '';
    box.style.display = 'none';
}

function openCheckoutDetailsModal() {
    const overlay = document.getElementById('checkoutDetailsOverlay');
    const modal = document.getElementById('checkoutDetailsModal');
    const formView = document.getElementById('checkoutFormView');
    const successView = document.getElementById('checkoutSuccessView');
    const countEl = document.getElementById('checkoutSummaryCount');
    const totalEl = document.getElementById('checkoutSummaryTotal');
    const dateEl = document.getElementById('coDate');
    if (!overlay || !modal) return;

    const totalQty = cart.reduce((sum, i) => sum + sanitizeQty(i.qty), 0);
    const totalAmt = cart.reduce((sum, i) => sum + (Number(i.price) || 0) * sanitizeQty(i.qty), 0);
    if (countEl) countEl.textContent = `${totalQty} item${totalQty === 1 ? '' : 's'}`;
    if (totalEl) totalEl.textContent = `Rs. ${totalAmt}`;
    if (dateEl && !dateEl.min) {
        dateEl.min = new Date().toISOString().split('T')[0];
    }

    clearCheckoutError();
    if (formView) formView.style.display = 'block';
    if (successView) successView.style.display = 'none';

    closeCart();
    overlay.classList.add('active');
    modal.classList.add('active');
}

window.closeCheckoutDetailsModal = function() {
    const overlay = document.getElementById('checkoutDetailsOverlay');
    const modal = document.getElementById('checkoutDetailsModal');
    if (overlay) overlay.classList.remove('active');
    if (modal) modal.classList.remove('active');
};

async function handleCheckout() {
    // Re-sync against live Firestore catalog if loaded
    if (!catalogLoaded) {
        await loadPublicCatalog({ forceRefresh: true });
        if (!catalogLoaded) {
            alert('Unable to verify live menu prices right now. Please check your connection and try again.');
            return;
        }
    }

    cart = normalizeCart(cart);
    saveCart();
    updateCartUI();

    if (cart.length === 0) return;

    const moqStatus = getCupcakeMOQStatus(cart);
    if (moqStatus.hasUnavailable) {
        openCart();
        return;
    }
    if (!moqStatus.valid) {
        showMOQModal(moqStatus.violationType || 'regular');
        return;
    }

    openCheckoutDetailsModal();
}

async function submitOrderToServer(e) {
    e.preventDefault();
    clearCheckoutError();

    const submitBtn = document.getElementById('checkoutSubmitBtn');
    const name = (document.getElementById('coName')?.value || '').trim();
    const phone = (document.getElementById('coPhone')?.value || '').trim();
    const fulfillmentMethod = document.querySelector('input[name="coFulfillment"]:checked')?.value === 'delivery'
        ? 'delivery'
        : 'pickup';
    const deliveryAddress = (document.getElementById('coAddress')?.value || '').trim();
    const requestedDate = (document.getElementById('coDate')?.value || '').trim();
    const requestedTime = (document.getElementById('coTime')?.value || '').trim();
    const instructions = (document.getElementById('coInstructions')?.value || '').trim();

    if (name.length < 2) {
        showCheckoutError('Please enter your full name.');
        return;
    }
    if (phone.replace(/\D/g, '').length < 10) {
        showCheckoutError('Please enter a valid 10-digit phone / WhatsApp number.');
        return;
    }
    if (fulfillmentMethod === 'delivery' && deliveryAddress.length < 8) {
        showCheckoutError('Please enter your complete delivery address.');
        return;
    }

    // Re-check MOQ before sending
    cart = normalizeCart(cart);
    const moqStatus = getCupcakeMOQStatus(cart);
    if (cart.length === 0 || !moqStatus.valid) {
        showCheckoutError('Your cart needs attention (check availability or cupcake minimum quantities).');
        return;
    }

    // SECURITY: Send product IDs, optionIndex, quantities & optional promoCode ONLY —
    // server independently calculates authoritative prices & discounts inside a transaction!
    const promoCodeVal = (document.getElementById('coPromoCode')?.value || '').trim().toUpperCase();
    const payload = {
        customerName: name,
        phone,
        fulfillmentMethod,
        deliveryAddress,
        requestedDate,
        requestedTime,
        instructions,
        ...(promoCodeVal ? { promoCode: promoCodeVal } : {}),
        items: cart.map(item => {
            const optIdx = parseOptionIndexFromEntry(item);
            const entry = {
                id: item.firestoreId || item.id,
                qty: sanitizeQty(item.qty)
            };
            if (item.cartId) entry.cartId = item.cartId;
            if (optIdx !== null) entry.optionIndex = optIdx;
            return entry;
        })
    };

    const originalHTML = submitBtn.innerHTML;
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<i class="ph ph-spinner ph-spin"></i> Saving order...';

    try {
        const res = await fetch('/api/create-order', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        let data = null;
        try {
            data = await res.json();
        } catch {
            data = null;
        }

        if (!res.ok || !data || data.ok !== true) {
            const errMsg = data?.error?.message || 'Could not save your order right now. Please try again.';
            showCheckoutError(errMsg);
            return;
        }

        const waUrl = `https://wa.me/919689327789?text=${encodeURIComponent(data.whatsappMessage)}`;

        // Show honest Awaiting Confirmation summary + fallback link
        document.getElementById('coSuccessOrderNumber').textContent = data.orderNumber;
        document.getElementById('coSuccessTotal').textContent = `Rs. ${data.total}`;
        document.getElementById('coSuccessWaLink').href = waUrl;
        document.getElementById('checkoutFormView').style.display = 'none';
        document.getElementById('checkoutSuccessView').style.display = 'block';

        // Clear cart ONLY after server confirms order saved
        cart = [];
        saveCart();
        updateCartUI();
        if (menuGrid && catalogLoaded) {
            menuItems.filter(m => !m.hasOptions).forEach(m => syncMenuCardFooter(m.id));
        }

        // Reset form for future orders
        e.target.reset();
        const addrGroup = document.getElementById('coAddressGroup');
        if (addrGroup) addrGroup.style.display = 'none';
        const promoFb = document.getElementById('coPromoFeedback');
        if (promoFb) { promoFb.style.display = 'none'; promoFb.textContent = ''; }

        // Open WhatsApp with server-generated order summary
        window.open(waUrl, '_blank', 'noopener,noreferrer');
    } catch {
        showCheckoutError('Network error: we could not reach the order server. Your cart has been preserved — please retry.');
    } finally {
        submitBtn.disabled = false;
        submitBtn.innerHTML = originalHTML;
    }
}

// Server-validated Promo Code preview (read-only; /api/create-order re-validates atomically)
window.applyCheckoutPromo = async function() {
    const input = document.getElementById('coPromoCode');
    const fb = document.getElementById('coPromoFeedback');
    const btn = document.getElementById('coApplyPromoBtn');
    const totalEl = document.getElementById('checkoutSummaryTotal');
    if (!input || !fb) return;

    const code = input.value.trim().toUpperCase();
    const rawTotal = cart.reduce((sum, i) => sum + (Number(i.price) || 0) * sanitizeQty(i.qty), 0);
    if (!code) {
        fb.style.display = 'none';
        if (totalEl) totalEl.textContent = `Rs. ${rawTotal}`;
        return;
    }

    btn.disabled = true;
    fb.style.display = 'block';
    fb.className = 'checkout-promo-feedback';
    fb.textContent = 'Checking code...';

    try {
        const res = await fetch('/api/validate-promo', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                promoCode: code,
                phone: (document.getElementById('coPhone')?.value || '').trim(),
                items: cart.map(item => {
                    const optIdx = parseOptionIndexFromEntry(item);
                    const entry = { id: item.firestoreId || item.id, qty: sanitizeQty(item.qty) };
                    if (item.cartId) entry.cartId = item.cartId;
                    if (optIdx !== null) entry.optionIndex = optIdx;
                    return entry;
                })
            })
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || data.ok !== true) {
            fb.className = 'checkout-promo-feedback is-error';
            fb.textContent = data?.error?.message || 'Promo code is not valid for this cart.';
            if (totalEl) totalEl.textContent = `Rs. ${rawTotal}`;
            return;
        }
        fb.className = 'checkout-promo-feedback is-valid';
        fb.textContent = `Applied ${data.promo.code}: -Rs. ${data.discount} (New total: Rs. ${data.total})`;
        if (totalEl) totalEl.textContent = `Rs. ${data.total}`;
    } catch {
        fb.className = 'checkout-promo-feedback is-error';
        fb.textContent = 'Could not verify promo code right now.';
    } finally {
        btn.disabled = false;
    }
};

// Expose navigateToMenu logic globally for hero/category links
window.navigateToMenu = function(category, hash = null) {
    let url = `menu.html?category=${encodeURIComponent(category)}`;
    if (hash) url += `#${hash}`;
    window.location.href = url;
};
