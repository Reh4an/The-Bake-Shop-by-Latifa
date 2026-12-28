// Single Consolidated Public Serverless Function Router (Vercel Hobby Plan: 1 function for all public APIs).
// Preserves 100% identical URLs (/api/create-order, /api/public/track-order, etc.) via vercel.json rewrites.

import createOrder from '../server/create-order.js';
import createEnquiry from '../server/create-enquiry.js';
import registerClass from '../server/register-class.js';
import validatePromo from '../server/validate-promo.js';
import siteContent from '../server/public/site-content.js';
import promotions from '../server/public/promotions.js';
import reviews from '../server/public/reviews.js';
import gallery from '../server/public/gallery.js';
import trackOrder from '../server/public/track-order.js';

const ROUTES = Object.freeze({
    'create-order': createOrder,
    'create-enquiry': createEnquiry,
    'register-class': registerClass,
    'validate-promo': validatePromo,
    'site-content': siteContent,
    'promotions': promotions,
    'reviews': reviews,
    'gallery': gallery,
    'track-order': trackOrder
});

function resolveRoute(req) {
    try {
        const url = new URL(req.url || '/', 'https://www.thebakeshopgoa.in');
        const qRoute = url.searchParams.get('__route');
        if (qRoute && ROUTES[qRoute]) return qRoute;
        const path = url.pathname.replace(/^\/api\/(public\/)?/, '').replace(/\/+$/, '');
        if (ROUTES[path]) return path;
    } catch {
        // Fallback below
    }
    return '';
}

export default async function handler(req, res) {
    const key = resolveRoute(req);
    const fn = ROUTES[key];
    if (!fn) {
        res.statusCode = 404;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ok: false, error: { code: 'NOT_FOUND', message: 'API route not found.' } }));
        return;
    }
    return fn(req, res);
}
