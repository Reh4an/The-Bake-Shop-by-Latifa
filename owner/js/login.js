// Owner & Administrator Login Page Controller

import { isFirebaseConfigured } from '/shared/firebase-client.js';
import { loginAdmin, requestPasswordReset, redirectIfAuthenticated } from '/shared/auth.js';
import { getOwnerPageUrl, mapAuthErrorMessage } from '/shared/utilities.js';

const form = document.getElementById('loginForm');
const emailInput = document.getElementById('emailInput');
const passwordInput = document.getElementById('passwordInput');
const togglePwBtn = document.getElementById('togglePasswordBtn');
const submitBtn = document.getElementById('loginSubmitBtn');
const forgotBtn = document.getElementById('forgotPasswordBtn');
const alertBox = document.getElementById('loginAlert');
const alertText = document.getElementById('loginAlertText');
const alertIcon = document.getElementById('loginAlertIcon');

function showAlert(type, message) {
    alertBox.className = `alert show alert-${type}`;
    alertIcon.className = type === 'success'
        ? 'ph ph-check-circle'
        : type === 'warning'
            ? 'ph ph-warning'
            : 'ph ph-warning-circle';
    alertText.textContent = message;
}

function clearAlert() {
    alertBox.className = 'alert';
    alertText.textContent = '';
}

function setLoading(isLoading) {
    submitBtn.disabled = isLoading;
    if (isLoading) {
        submitBtn.innerHTML = '<span class="spinner" aria-hidden="true"></span> Signing in...';
    } else {
        submitBtn.innerHTML = '<i class="ph ph-sign-in"></i> Sign In';
    }
}

// Show redirect reason messages safely
const params = new URLSearchParams(window.location.search);
const reason = params.get('reason');
if (reason === 'disabled') {
    showAlert('error', 'Your account has been disabled. Please contact the bakery owner.');
} else if (reason === 'unauthorized') {
    showAlert('error', 'This account is not authorized to access the owner dashboard.');
} else if (reason === 'error') {
    showAlert('error', 'Unable to verify your session. Please sign in again.');
}

let unsubscribeAutoRedirect = null;
let isSubmittingLogin = false;

// Show setup banner when Firebase placeholders are still present
if (!isFirebaseConfigured()) {
    showAlert(
        'warning',
        'Firebase is not connected yet. Add your project web config to firebase/firebase-config.js (see FIREBASE_SETUP_GUIDE.md) before signing in.'
    );
} else {
    unsubscribeAutoRedirect = redirectIfAuthenticated(() => isSubmittingLogin);
}

if (togglePwBtn && passwordInput) {
    togglePwBtn.addEventListener('click', () => {
        const isHidden = passwordInput.type === 'password';
        passwordInput.type = isHidden ? 'text' : 'password';
        togglePwBtn.setAttribute('aria-label', isHidden ? 'Hide password' : 'Show password');
        togglePwBtn.innerHTML = isHidden ? '<i class="ph ph-eye-slash"></i>' : '<i class="ph ph-eye"></i>';
    });
}

if (form) {
    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        clearAlert();

        const email = emailInput.value.trim();
        const password = passwordInput.value;

        if (!email || !password) {
            showAlert('error', 'Please enter both your email address and password.');
            return;
        }

        if (!isFirebaseConfigured()) {
            showAlert(
                'warning',
                'Firebase configuration is still using placeholder values. Follow FIREBASE_SETUP_GUIDE.md to connect your project.'
            );
            return;
        }

        isSubmittingLogin = true;
        if (typeof unsubscribeAutoRedirect === 'function') {
            unsubscribeAutoRedirect();
            unsubscribeAutoRedirect = null;
        }
        setLoading(true);
        try {
            await loginAdmin(email, password);
            window.location.replace(getOwnerPageUrl('dashboard.html'));
        } catch (err) {
            console.error('[owner-login] Sign-in failed:', err?.code || 'unknown', err?.message || err);
            showAlert('error', mapAuthErrorMessage(err));
            isSubmittingLogin = false;
            setLoading(false);
        }
    });
}

if (forgotBtn) {
    forgotBtn.addEventListener('click', async () => {
        clearAlert();
        const email = emailInput.value.trim();
        if (!email) {
            showAlert('error', 'Enter your email address above first, then click "Forgot password?".');
            emailInput.focus();
            return;
        }
        if (!isFirebaseConfigured()) {
            showAlert('warning', 'Connect Firebase in firebase/firebase-config.js before using password reset.');
            return;
        }
        try {
            await requestPasswordReset(email);
            showAlert('success', 'If an account exists for that email, a password reset link has been sent.');
        } catch (err) {
            showAlert('error', mapAuthErrorMessage(err));
        }
    });
}
