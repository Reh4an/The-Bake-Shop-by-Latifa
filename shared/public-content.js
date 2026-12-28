// Public Website Content & Active Promotions Loader (Phase 6)
// Strictly read-only, fetches ONLY published content & currently active valid promotions.
// All text is inserted with textContent / safe escaping (zero arbitrary HTML/JS/CSS injection).
// Safe fallback: if the API fails or nothing is published, original static HTML stays intact.

function safeHref(url) {
    const v = String(url || '').trim();
    if (!v) return '';
    if (/^https?:\/\//i.test(v)) return v;
    if (/^[a-zA-Z0-9_/-]+\.html(\?[^<>"'\s]*)?(#[^<>"'\s]*)?$/.test(v)) return v;
    if (/^#[a-zA-Z0-9_-]+$/.test(v)) return v;
    return '';
}

function safeImgSrc(url) {
    const v = String(url || '').trim();
    if (!v) return '';
    if (/^https?:\/\//i.test(v)) return v;
    if (/^\/?(assets|og cake pics)\/[^\\<>"']+$/i.test(v) && !/\.\.(\/|$)/.test(v)) return v.replace(/^\/+/, '');
    return '';
}

function createEl(tag, className, text = '') {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
}

function renderAnnouncementBar(contentBar, activePromos) {
    if (document.getElementById('liveAnnouncementBar')) return;
    const promoBar = activePromos.find(p => p.showAnnouncementBar);
    let text = '';
    let ctaLabel = '';
    let ctaUrl = '';

    if (promoBar) {
        text = promoBar.heading + (promoBar.code ? ` — Use code ${promoBar.code}` : '');
        ctaLabel = 'Order Now';
        ctaUrl = 'menu.html';
    } else if (contentBar && (contentBar.heading || contentBar.body)) {
        text = contentBar.heading || contentBar.body;
        ctaLabel = contentBar.ctaLabel || '';
        ctaUrl = safeHref(contentBar.ctaUrl);
    }

    if (!text) return;

    const bar = createEl('div', 'site-announcement-bar');
    bar.id = 'liveAnnouncementBar';
    const span = createEl('span', '', text);
    bar.appendChild(span);

    if (ctaLabel && ctaUrl) {
        const link = createEl('a', 'site-announcement-cta', ctaLabel);
        link.href = ctaUrl;
        bar.appendChild(link);
    }

    const navbar = document.getElementById('navbar');
    if (navbar && navbar.parentElement) {
        document.body.insertBefore(bar, document.body.firstChild);
        document.body.classList.add('has-announcement-bar');
    }
}

function renderHomePromoBanner(bannerSection, activePromos) {
    if (document.getElementById('liveHomePromoBanner')) return;
    const homePromo = activePromos.find(p => p.displayOnHomepage);
    const section = homePromo
        ? {
            heading: homePromo.heading,
            body: homePromo.description,
            ctaLabel: homePromo.code ? `Use Code: ${homePromo.code}` : 'Explore Menu',
            ctaUrl: 'menu.html',
            imageUrl: homePromo.bannerUrl || ''
        }
        : (bannerSection && (bannerSection.heading || bannerSection.body) ? bannerSection : null);

    if (!section || (!section.heading && !section.body)) return;

    const categoriesSec = document.getElementById('categories');
    if (!categoriesSec || !categoriesSec.parentElement) return;

    const wrap = createEl('section', 'live-promo-banner-wrap');
    wrap.id = 'liveHomePromoBanner';
    const card = createEl('div', 'live-promo-banner');

    const imgSrc = safeImgSrc(section.imageUrl);
    if (imgSrc) {
        const img = document.createElement('img');
        img.src = imgSrc;
        img.alt = section.heading || 'Promotion';
        img.className = 'live-promo-banner-img';
        card.appendChild(img);
    }

    const copy = createEl('div', 'live-promo-banner-copy');
    if (section.heading) copy.appendChild(createEl('h3', '', section.heading));
    if (section.body) copy.appendChild(createEl('p', '', section.body));
    card.appendChild(copy);

    const href = safeHref(section.ctaUrl);
    if (section.ctaLabel && href) {
        const btn = createEl('a', 'btn-primary live-promo-cta', section.ctaLabel);
        btn.href = href;
        card.appendChild(btn);
    }

    wrap.appendChild(card);
    categoriesSec.parentElement.insertBefore(wrap, categoriesSec);
}

function renderMenuPromoStrip(activePromos) {
    if (document.getElementById('liveMenuPromoStrip')) return;
    const menuPromos = activePromos.filter(p => p.displayOnMenu).slice(0, 2);
    if (menuPromos.length === 0) return;

    const grid = document.getElementById('menuGrid');
    if (!grid || !grid.parentElement) return;

    const strip = createEl('div', 'live-menu-promo-strip');
    strip.id = 'liveMenuPromoStrip';

    for (const p of menuPromos) {
        const chip = createEl('div', 'live-menu-promo-card');
        const info = createEl('div', 'live-menu-promo-info');
        info.appendChild(createEl('strong', '', p.heading));
        if (p.description) info.appendChild(createEl('span', '', p.description));
        chip.appendChild(info);
        if (p.code) {
            const codeBadge = createEl('span', 'live-menu-promo-code', p.code);
            chip.appendChild(codeBadge);
        }
        strip.appendChild(chip);
    }

    grid.parentElement.insertBefore(strip, grid);
}

function applySiteSections(sections) {
    const path = window.location.pathname;

    // Homepage (home.html)
    if (path.includes('home.html')) {
        const hero = sections.home_hero;
        if (hero) {
            const h1 = document.querySelector('#home .hero-content h1');
            const p = document.querySelector('#home .hero-content p');
            const cta = document.querySelector('#home .hero-actions a.btn-primary');
            if (h1 && hero.heading) h1.textContent = hero.heading;
            if (p && hero.body) p.textContent = hero.body;
            if (cta && hero.ctaLabel) {
                cta.textContent = `${hero.ctaLabel} `;
                const icon = document.createElement('i');
                icon.className = 'ph ph-arrow-right';
                cta.appendChild(icon);
                const href = safeHref(hero.ctaUrl);
                if (href) cta.href = href;
            }
        }
        const catHeading = sections.home_seasonal_heading;
        if (catHeading) {
            const h2 = document.querySelector('#categories .section-header h2');
            const accent = document.querySelector('#categories .section-header .accent-text');
            if (h2 && catHeading.heading) h2.textContent = catHeading.heading;
            if (accent && catHeading.body) accent.textContent = catHeading.body;
        }
    }

    // About Page (about.html)
    if (path.includes('about.html')) {
        const ah = sections.about_hero;
        if (ah) {
            const h1 = document.querySelector('.about-hero-content h1');
            const p = document.querySelector('.about-hero-content p');
            if (h1 && ah.heading) h1.textContent = ah.heading;
            if (p && ah.body) p.textContent = ah.body;
        }
        const story = sections.about_story;
        if (story) {
            const h2 = document.querySelector('.story-content h2');
            const img = document.querySelector('.story-image');
            if (h2 && story.heading) h2.textContent = story.heading;
            if (story.body) {
                const container = document.querySelector('.story-content');
                if (container) {
                    container.querySelectorAll('p').forEach(el => el.remove());
                    story.body.split(/\n+/).filter(Boolean).forEach(line => {
                        container.appendChild(createEl('p', '', line));
                    });
                }
            }
            const src = safeImgSrc(story.imageUrl);
            if (img && src) img.src = src;
        }
        const phil = sections.about_philosophy;
        if (phil) {
            const h2 = document.querySelector('.turning-point-content h2');
            const quote = document.querySelector('.turning-point-quote');
            const text = document.querySelector('.turning-point-text');
            if (h2 && phil.heading) h2.textContent = phil.heading;
            if (phil.body) {
                const lines = phil.body.split(/\n+/).filter(Boolean);
                if (quote && lines[0]) quote.textContent = lines[0];
                if (text && lines.length > 1) text.textContent = lines.slice(1).join(' ');
            }
        }
        const qual = sections.about_quality;
        if (qual) {
            const h2 = document.querySelector('.features-section .section-header h2');
            const p = document.querySelector('.features-section .section-header p');
            if (h2 && qual.heading) h2.textContent = qual.heading;
            if (p && qual.body) p.textContent = qual.body;
        }
    }

    // Shared Footer (General)
    const gf = sections.general_footer;
    if (gf && gf.body) {
        const footerP = document.querySelector('.footer-grid .footer-col p');
        if (footerP) footerP.textContent = gf.body;
    }
    const gc = sections.general_contact;
    if (gc) {
        const contactCols = document.querySelectorAll('.footer-grid .footer-col');
        const contactCol = contactCols[contactCols.length - 1];
        if (contactCol) {
            contactCol.querySelectorAll('p').forEach(p => {
                if (p.querySelector('.ph-envelope') && gc.heading) {
                    p.textContent = '';
                    const i = createEl('i', 'ph ph-envelope');
                    p.appendChild(i);
                    p.appendChild(document.createTextNode(` ${gc.heading}`));
                }
                if (p.querySelector('.ph-phone') && gc.body) {
                    p.textContent = '';
                    const i = createEl('i', 'ph ph-phone');
                    p.appendChild(i);
                    p.appendChild(document.createTextNode(` ${gc.body}`));
                }
            });
        }
    }
}

function renderPublicReviews(reviews) {
    if (!Array.isArray(reviews) || reviews.length === 0) return;
    if (document.getElementById('liveReviewsSection')) return;
    const visitSec = document.querySelector('.section-visit-us');
    if (!visitSec || !visitSec.parentElement) return;

    const section = createEl('section', 'live-public-section');
    section.id = 'liveReviewsSection';

    const header = createEl('div', 'section-header');
    header.appendChild(createEl('span', 'accent-text', 'Kind Words'));
    header.appendChild(createEl('h2', '', 'Testimonials & Features'));
    section.appendChild(header);

    const grid = createEl('div', 'live-reviews-grid');
    for (const r of reviews.slice(0, 9)) {
        const card = createEl('article', 'live-review-card');
        if (r.rating) {
            const stars = '★'.repeat(Math.max(1, Math.min(5, Number(r.rating)))) +
                '☆'.repeat(Math.max(0, 5 - Number(r.rating)));
            card.appendChild(createEl('div', 'live-review-stars', stars));
        }
        if (r.title) card.appendChild(createEl('h3', 'live-review-title', r.title));
        if (r.reviewText) card.appendChild(createEl('p', 'live-review-text', `"${r.reviewText}"`));

        const meta = createEl('div', 'live-review-meta');
        const who = createEl('strong', '', r.customerName || r.source || 'Customer');
        meta.appendChild(who);
        const srcLabel = r.isManuallyEntered
            ? (r.source || 'Manual Entry')
            : (r.source || 'External Feature');
        meta.appendChild(createEl('span', 'live-review-source', srcLabel));

        const extHref = safeHref(r.externalUrl);
        if (extHref && /^https?:\/\//i.test(extHref)) {
            const link = createEl('a', 'live-review-link', 'View Source →');
            link.href = extHref;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            meta.appendChild(link);
        }
        card.appendChild(meta);
        grid.appendChild(card);
    }

    section.appendChild(grid);
    visitSec.parentElement.insertBefore(section, visitSec);
}

function renderPublicGallery(mediaItems) {
    if (!Array.isArray(mediaItems) || mediaItems.length === 0) return;
    if (document.getElementById('liveGallerySection')) return;
    const targetAnchor = document.getElementById('liveReviewsSection') || document.querySelector('.section-visit-us');
    if (!targetAnchor || !targetAnchor.parentElement) return;

    const section = createEl('section', 'live-public-section');
    section.id = 'liveGallerySection';

    const header = createEl('div', 'section-header');
    header.appendChild(createEl('span', 'accent-text', 'Gallery'));
    header.appendChild(createEl('h2', '', 'Fresh From Our Oven'));
    section.appendChild(header);

    const grid = createEl('div', 'live-gallery-grid');
    for (const m of mediaItems.slice(0, 12)) {
        const src = safeImgSrc(m.imageUrl);
        if (!src) continue;
        const fig = createEl('figure', 'live-gallery-card');
        const img = document.createElement('img');
        img.src = src;
        img.alt = m.altText || m.title || 'The Bake Shop creation';
        img.loading = 'lazy';
        img.onerror = () => { img.src = 'assets/pro cake photo.jpeg'; };
        fig.appendChild(img);

        if (m.title || m.caption) {
            const cap = createEl('figcaption', 'live-gallery-cap');
            if (m.title) cap.appendChild(createEl('strong', '', m.title));
            if (m.caption) cap.appendChild(createEl('span', '', m.caption));
            fig.appendChild(cap);
        }
        grid.appendChild(fig);
    }

    if (grid.children.length === 0) return;
    section.appendChild(grid);
    targetAnchor.parentElement.insertBefore(section, targetAnchor);
}

async function initPublicContentAndPromos() {
    if (window.location.protocol === 'file:') return;

    try {
        const path = window.location.pathname;
        const isHome = path.includes('home.html');
        const isAbout = path.includes('about.html');

        const [contentRes, promoRes, reviewsRes, galleryRes] = await Promise.all([
            fetch('/api/public/site-content').then(r => (r.ok ? r.json() : null)).catch(() => null),
            fetch('/api/public/promotions').then(r => (r.ok ? r.json() : null)).catch(() => null),
            isHome ? fetch('/api/public/reviews').then(r => (r.ok ? r.json() : null)).catch(() => null) : Promise.resolve(null),
            (isHome || isAbout)
                ? fetch(`/api/public/gallery?placement=${isHome ? 'homepage' : 'about'}`).then(r => (r.ok ? r.json() : null)).catch(() => null)
                : Promise.resolve(null)
        ]);

        const sections = contentRes?.ok ? (contentRes.sections || {}) : {};
        const promotions = promoRes?.ok ? (promoRes.promotions || []) : [];

        applySiteSections(sections);
        renderAnnouncementBar(sections.home_announcement_bar || null, promotions);

        if (isHome) {
            renderHomePromoBanner(sections.home_promo_banner || null, promotions);
            if (reviewsRes?.ok) renderPublicReviews(reviewsRes.reviews || []);
            if (galleryRes?.ok) renderPublicGallery(galleryRes.media || []);
        }
        if (isAbout && galleryRes?.ok) {
            renderPublicGallery(galleryRes.media || []);
        }
        if (path.includes('menu.html')) {
            renderMenuPromoStrip(promotions);
        }
    } catch {
        // Non-fatal: keep original static website intact if content/promo API is unreachable
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(initPublicContentAndPromos, 120));
} else {
    setTimeout(initPublicContentAndPromos, 120);
}
