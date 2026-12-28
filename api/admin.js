// Single Consolidated Admin Serverless Function Router (Vercel Hobby Plan: 1 function for all 30 admin APIs).
// Preserves 100% identical /api/admin/* URLs via vercel.json rewrites.
// Every individual handler continues enforcing requireAdminApiAuth(req, res) & Owner-only guards server-side.

import listOrders from '../server/admin/list-orders.js';
import getOrder from '../server/admin/get-order.js';
import updateOrderStatus from '../server/admin/update-order-status.js';
import updatePayment from '../server/admin/update-payment.js';
import updateOrderNotes from '../server/admin/update-order-notes.js';
import deleteOrder from '../server/admin/delete-order.js';
import listCustomers from '../server/admin/list-customers.js';
import getCustomer from '../server/admin/get-customer.js';
import updateCustomer from '../server/admin/update-customer.js';
import listEnquiries from '../server/admin/list-enquiries.js';
import getEnquiry from '../server/admin/get-enquiry.js';
import updateEnquiry from '../server/admin/update-enquiry.js';
import updateEnquiryStatus from '../server/admin/update-enquiry-status.js';
import deleteEnquiry from '../server/admin/delete-enquiry.js';
import listContent from '../server/admin/list-content.js';
import saveContent from '../server/admin/save-content.js';
import listPromotions from '../server/admin/list-promotions.js';
import savePromotion from '../server/admin/save-promotion.js';
import promotionAction from '../server/admin/promotion-action.js';
import deletePromotion from '../server/admin/delete-promotion.js';
import listReviews from '../server/admin/list-reviews.js';
import saveReview from '../server/admin/save-review.js';
import reviewAction from '../server/admin/review-action.js';
import listMedia from '../server/admin/list-media.js';
import saveMedia from '../server/admin/save-media.js';
import mediaAction from '../server/admin/media-action.js';
import getAnalytics from '../server/admin/get-analytics.js';
import exportReport from '../server/admin/export-report.js';
import revenueSummary from '../server/admin/revenue-summary.js';
import closeDay from '../server/admin/close-day.js';

const ROUTES = Object.freeze({
    'list-orders': listOrders,
    'get-order': getOrder,
    'update-order-status': updateOrderStatus,
    'update-payment': updatePayment,
    'update-order-notes': updateOrderNotes,
    'delete-order': deleteOrder,
    'list-customers': listCustomers,
    'get-customer': getCustomer,
    'update-customer': updateCustomer,
    'list-enquiries': listEnquiries,
    'get-enquiry': getEnquiry,
    'update-enquiry': updateEnquiry,
    'update-enquiry-status': updateEnquiryStatus,
    'delete-enquiry': deleteEnquiry,
    'list-content': listContent,
    'save-content': saveContent,
    'list-promotions': listPromotions,
    'save-promotion': savePromotion,
    'promotion-action': promotionAction,
    'delete-promotion': deletePromotion,
    'list-reviews': listReviews,
    'save-review': saveReview,
    'review-action': reviewAction,
    'list-media': listMedia,
    'save-media': saveMedia,
    'media-action': mediaAction,
    'get-analytics': getAnalytics,
    'export-report': exportReport,
    'revenue-summary': revenueSummary,
    'close-day': closeDay
});

function resolveRoute(req) {
    try {
        const url = new URL(req.url || '/', 'https://owner.thebakeshopgoa.in');
        const qRoute = url.searchParams.get('__route');
        if (qRoute && ROUTES[qRoute]) return qRoute;
        const path = url.pathname.replace(/^\/api\/admin\//, '').replace(/\/+$/, '');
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
        res.end(JSON.stringify({ ok: false, error: { code: 'NOT_FOUND', message: 'Admin API route not found.' } }));
        return;
    }
    return fn(req, res);
}
