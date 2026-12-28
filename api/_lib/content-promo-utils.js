// Shared server-side helpers for Phase 6: Website Content & Promotions Management.
// Keeps validation, safe URL checks, XSS stripping, default editable sections,
// promotion lifecycle status, and authoritative discount math in ONE place.

import { cleanString } from './validation.js';

export const ALLOWED_CONTENT_GROUPS = Object.freeze(['homepage', 'about', 'general']);
export const ALLOWED_PROMO_TYPES = Object.freeze(['announcement', 'percentage', 'fixed', 'product', 'category']);

// Curated, realistic default content sections matching the actual public website text.
// These act as the template definitions in the Owner Dashboard; nothing is written to Firestore
// unless the Owner/Admin explicitly saves or publishes a section.
export const DEFAULT_CONTENT_SECTIONS = Object.freeze([
    {
        sectionKey: 'home_announcement_bar',
        group: 'homepage',
        sectionName: 'Announcement Bar',
        internalDescription: 'Optional top announcement bar shown on Homepage & Menu when published.',
        displayOrder: 10,
        defaultContent: {
            heading: '',
            body: '',
            ctaLabel: 'Order Now',
            ctaUrl: 'menu.html',
            imageUrl: ''
        }
    },
    {
        sectionKey: 'home_hero',
        group: 'homepage',
        sectionName: 'Homepage Hero',
        internalDescription: 'Main hero heading, intro copy, and primary button on home.html.',
        displayOrder: 20,
        defaultContent: {
            heading: 'Handcrafted. Organic. Rustic.',
            body: 'Experience the warmth of artisanal baking made with love from our oven to your home. Taste the love in every bite.',
            ctaLabel: 'Order Now',
            ctaUrl: 'menu.html',
            imageUrl: ''
        }
    },
    {
        sectionKey: 'home_seasonal_heading',
        group: 'homepage',
        sectionName: 'Homepage Categories Heading',
        internalDescription: 'Section heading above Featured Categories on home.html.',
        displayOrder: 30,
        defaultContent: {
            heading: 'Featured Categories',
            body: 'Discover',
            ctaLabel: '',
            ctaUrl: '',
            imageUrl: ''
        }
    },
    {
        sectionKey: 'home_promo_banner',
        group: 'homepage',
        sectionName: 'Featured Promotional Banner',
        internalDescription: 'Optional spotlight banner rendered on home.html when published with text.',
        displayOrder: 40,
        defaultContent: {
            heading: '',
            body: '',
            ctaLabel: 'Explore Menu',
            ctaUrl: 'menu.html',
            imageUrl: ''
        }
    },
    {
        sectionKey: 'about_hero',
        group: 'about',
        sectionName: 'About Hero Introduction',
        internalDescription: 'Top hero title and subtitle on about.html.',
        displayOrder: 50,
        defaultContent: {
            heading: 'Crafting Sweet Moments, Thoughtfully Baked',
            body: 'From a home kitchen in Goa to hundreds of celebrations, every creation is made with care, creativity, and a commitment to wholesome ingredients.',
            ctaLabel: '',
            ctaUrl: '',
            imageUrl: ''
        }
    },
    {
        sectionKey: 'about_story',
        group: 'about',
        sectionName: 'Brand Story',
        internalDescription: '"A Journey of Passion" story section on about.html.',
        displayOrder: 60,
        defaultContent: {
            heading: 'A Journey of Passion',
            body: 'My journey began in 2016. Looking for the flexibility of working from home while raising my two young sons, I decided to turn a deep-seated passion into something more. It started simply—baking cupcakes and teacakes for family and close friends.\n\nWhat began as a small hobby quickly grew. Word of mouth spread, and soon I was expanding into customized celebration cakes. The joy of being a part of someone\'s special occasion fueled my ambition, turning my personal passion into a growing, heartfelt bakery business right here in Goa.',
            ctaLabel: '',
            ctaUrl: '',
            imageUrl: 'assets/customized cake 4.jpg'
        }
    },
    {
        sectionKey: 'about_philosophy',
        group: 'about',
        sectionName: 'Our Philosophy (Turning Point)',
        internalDescription: 'Quote and wellness mission on about.html.',
        displayOrder: 70,
        defaultContent: {
            heading: 'The Turning Point',
            body: '"I wanted to create treats that bring joy without compromising on wellness."\n\nAs the business grew, so did my vision. A pivotal moment came when I experimented with a wheat flour cake, sweetened entirely with jaggery and enriched with superseeds. My mother, who is diabetic, was able to enjoy this cake comfortably without any health concerns. Seeing her savor a dessert guilt-free inspired a new mission for The Bake Shop: creating premium baked goods that beautifully combine taste, indulgence, and wellness.',
            ctaLabel: '',
            ctaUrl: '',
            imageUrl: ''
        }
    },
    {
        sectionKey: 'about_quality',
        group: 'about',
        sectionName: 'Ingredients & Quality Statement',
        internalDescription: '"The Bake Shop Difference" header on about.html.',
        displayOrder: 80,
        defaultContent: {
            heading: 'The Bake Shop Difference',
            body: 'Why our creations stand out from the rest.',
            ctaLabel: '',
            ctaUrl: '',
            imageUrl: ''
        }
    },
    {
        sectionKey: 'general_footer',
        group: 'general',
        sectionName: 'Footer Description & Tagline',
        internalDescription: 'Short brand tagline description displayed in the shared footer.',
        displayOrder: 90,
        defaultContent: {
            heading: 'Taste The Love In Every Bite',
            body: 'Taste the love in every bite. Handcrafted artisanal bakery.',
            ctaLabel: '',
            ctaUrl: '',
            imageUrl: ''
        }
    },
    {
        sectionKey: 'general_contact',
        group: 'general',
        sectionName: 'Business Contact Info',
        internalDescription: 'Public email and phone shown in the shared website footer.',
        displayOrder: 100,
        defaultContent: {
            heading: 'thebakeshopofficial@gmail.com',
            body: '9689327789',
            ctaLabel: '',
            ctaUrl: '',
            imageUrl: ''
        }
    }
]);

export function sanitizePlainText(value, maxLen = 2000) {
    // Strip HTML tags & control chars so content is strictly safe plain text
    const cleaned = cleanString(String(value ?? ''), maxLen * 2)
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<[^>]+>/g, '');
    return cleaned.trim().slice(0, maxLen);
}

export function isSafeLinkUrl(raw) {
    const val = String(raw || '').trim();
    if (!val) return true;
    if (val.length > 300) return false;
    if (/^https?:\/\//i.test(val)) return true;
    if (/^[a-zA-Z0-9_/-]+\.html(\?[^<>"'\s]*)?(#[^<>"'\s]*)?$/.test(val)) return true;
    if (/^#[a-zA-Z0-9_-]+$/.test(val)) return true;
    return false;
}

export function isSafeAssetOrHttpUrl(raw) {
    const val = String(raw || '').trim();
    if (!val) return true;
    if (val.length > 500) return false;
    if (/^https?:\/\//i.test(val)) return true;
    if (/^\/?assets\/[^\\<>"']+$/.test(val) && !val.includes('../')) return true;
    return false;
}

export function serializeTs(val) {
    if (!val) return null;
    if (typeof val.toDate === 'function') return val.toDate().toISOString();
    if (val instanceof Date) return val.toISOString();
    if (typeof val === 'string') return val;
    return null;
}

export function normalizePromoCode(raw) {
    return String(raw || '')
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '')
        .slice(0, 32);
}

export function computePromotionLifecycle(promo, nowMs = Date.now()) {
    if (promo.archived === true) return 'Archived';
    if (promo.isDraft === true) return 'Draft';
    if (promo.isActive !== true) return 'Inactive';
    const startMs = promo.startAt ? new Date(promo.startAt).getTime() : null;
    const endMs = promo.endAt ? new Date(promo.endAt).getTime() : null;
    if (endMs && nowMs > endMs) return 'Expired';
    if (startMs && nowMs < startMs) return 'Scheduled';
    return 'Active';
}

export function serializePromotionAdmin(docSnap) {
    const d = docSnap.data() || {};
    const startAt = serializeTs(d.startAt);
    const endAt = serializeTs(d.endAt);
    const base = {
        id: docSnap.id,
        name: d.name || d.title || '',
        internalDescription: d.internalDescription || '',
        publicHeading: d.publicHeading || d.title || '',
        publicDescription: d.publicDescription || d.description || '',
        promoType: d.promoType || 'announcement',
        discountType: d.discountType || 'none',
        discountValue: Number(d.discountValue ?? 0),
        code: d.code || '',
        applicableProductIds: Array.isArray(d.applicableProductIds) ? d.applicableProductIds : [],
        applicableCategoryIds: Array.isArray(d.applicableCategoryIds) ? d.applicableCategoryIds : [],
        minOrderAmount: Number(d.minOrderAmount ?? 0),
        maxDiscountAmount: d.maxDiscountAmount !== null && d.maxDiscountAmount !== undefined ? Number(d.maxDiscountAmount) : null,
        usageLimit: d.usageLimit !== null && d.usageLimit !== undefined ? Number(d.usageLimit) : null,
        usageCount: Number(d.usageCount ?? 0),
        firstOrderOnly: d.firstOrderOnly === true,
        perCustomerLimit: d.perCustomerLimit !== null && d.perCustomerLimit !== undefined ? Number(d.perCustomerLimit) : null,
        releaseOnCancel: d.releaseOnCancel !== false,
        startAt,
        endAt,
        isActive: d.isActive === true,
        isDraft: d.isDraft === true,
        archived: d.archived === true,
        displayOnHomepage: d.displayOnHomepage === true,
        displayOnMenu: d.displayOnMenu === true,
        showAnnouncementBar: d.showAnnouncementBar === true,
        bannerUrl: d.bannerUrl || '',
        createdAt: serializeTs(d.createdAt),
        updatedAt: serializeTs(d.updatedAt),
        updatedBy: d.updatedBy || null,
        updatedByEmail: d.updatedByEmail || ''
    };
    base.lifecycleStatus = computePromotionLifecycle(base);
    return base;
}

export function serializePromotionPublic(adminPromo) {
    // Strictly minimal safe public fields — NO internalDescription, usageLimit, usageCount, updatedBy!
    return {
        id: adminPromo.id,
        heading: adminPromo.publicHeading || adminPromo.name,
        description: adminPromo.publicDescription || '',
        promoType: adminPromo.promoType,
        discountType: adminPromo.discountType,
        discountValue: adminPromo.discountValue,
        code: adminPromo.code || null,
        minOrderAmount: adminPromo.minOrderAmount || 0,
        maxDiscountAmount: adminPromo.maxDiscountAmount || null,
        firstOrderOnly: adminPromo.firstOrderOnly === true,
        perCustomerLimit: adminPromo.perCustomerLimit || null,
        bannerUrl: adminPromo.bannerUrl || '',
        displayOnHomepage: adminPromo.displayOnHomepage,
        displayOnMenu: adminPromo.displayOnMenu,
        showAnnouncementBar: adminPromo.showAnnouncementBar,
        endAt: adminPromo.endAt
    };
}

/**
 * Authoritative server-side promotion discount calculation.
 * Works identically inside /api/validate-promo AND /api/create-order transaction!
 */
export function evaluatePromotionForCart(promoData, resolvedItems, subtotal, nowMs = Date.now()) {
    const startMs = promoData.startAt ? new Date(serializeTs(promoData.startAt)).getTime() : null;
    const endMs = promoData.endAt ? new Date(serializeTs(promoData.endAt)).getTime() : null;

    if (promoData.archived === true || promoData.isDraft === true || promoData.isActive !== true) {
        return { valid: false, code: 'PROMO_INACTIVE', message: 'This promo code is not active.' };
    }
    if (promoData.promoType === 'announcement' || promoData.discountType === 'none') {
        return { valid: false, code: 'PROMO_NO_DISCOUNT', message: 'This promotion is informational only and has no checkout discount.' };
    }
    if (startMs && nowMs < startMs) {
        return { valid: false, code: 'PROMO_NOT_STARTED', message: 'This promotion has not started yet.' };
    }
    if (endMs && nowMs > endMs) {
        return { valid: false, code: 'PROMO_EXPIRED', message: 'This promotion has expired.' };
    }

    const usageLimit = promoData.usageLimit !== null && promoData.usageLimit !== undefined
        ? Number(promoData.usageLimit)
        : null;
    const usageCount = Number(promoData.usageCount ?? 0);
    if (usageLimit !== null && usageCount >= usageLimit) {
        return { valid: false, code: 'PROMO_LIMIT_REACHED', message: 'This promo code has reached its usage limit.' };
    }

    const minOrder = Number(promoData.minOrderAmount ?? 0);
    if (subtotal < minOrder) {
        return { valid: false, code: 'PROMO_MIN_ORDER', message: `Minimum order of Rs. ${minOrder} is required for this promo code.` };
    }

    // Determine eligible subtotal based on product/category restrictions
    const prodIds = Array.isArray(promoData.applicableProductIds) ? promoData.applicableProductIds : [];
    const catIds = Array.isArray(promoData.applicableCategoryIds) ? promoData.applicableCategoryIds : [];

    let eligibleSubtotal = subtotal;
    if (promoData.promoType === 'product' || prodIds.length > 0) {
        eligibleSubtotal = resolvedItems
            .filter(i => prodIds.includes(i.productId))
            .reduce((sum, i) => sum + Number(i.lineTotal || 0), 0);
        if (eligibleSubtotal <= 0) {
            return { valid: false, code: 'PROMO_NOT_APPLICABLE', message: 'This promo code does not apply to the items in your cart.' };
        }
    } else if (promoData.promoType === 'category' || catIds.length > 0) {
        eligibleSubtotal = resolvedItems
            .filter(i => catIds.includes(i.categoryId))
            .reduce((sum, i) => sum + Number(i.lineTotal || 0), 0);
        if (eligibleSubtotal <= 0) {
            return { valid: false, code: 'PROMO_NOT_APPLICABLE', message: 'This promo code does not apply to any category in your cart.' };
        }
    }

    const discountValue = Math.max(0, Number(promoData.discountValue ?? 0));
    let rawDiscount = 0;
    if (promoData.discountType === 'percentage') {
        const clampedPct = Math.min(100, discountValue);
        rawDiscount = Math.round((eligibleSubtotal * clampedPct) / 100);
    } else if (promoData.discountType === 'fixed') {
        rawDiscount = Math.round(discountValue);
    }

    const maxCap = promoData.maxDiscountAmount !== null && promoData.maxDiscountAmount !== undefined
        ? Number(promoData.maxDiscountAmount)
        : null;
    if (maxCap !== null && Number.isFinite(maxCap) && maxCap > 0) {
        rawDiscount = Math.min(rawDiscount, maxCap);
    }

    // Never allow discount > eligibleSubtotal or negative final total
    const discountAmount = Math.max(0, Math.min(rawDiscount, eligibleSubtotal, subtotal));
    if (discountAmount <= 0) {
        return { valid: false, code: 'PROMO_NO_DISCOUNT', message: 'No discount applies to this order.' };
    }

    return {
        valid: true,
        discountAmount,
        eligibleSubtotal,
        finalTotal: Math.max(0, subtotal - discountAmount)
    };
}
