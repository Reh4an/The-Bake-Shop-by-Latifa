// Public Firebase Web SDK configuration for The Bake Shop by Latifa.
// Real config retrieved from Firebase project: the-bake-shop-by-latifa (Spark free plan).
// Web SDK config is intentionally public for browser apps — access is enforced by
// Firebase Authentication + Cloud Firestore Security Rules.
// Never put Firebase Admin SDK / service account private keys in this file.

export const firebaseConfig = {
    apiKey: "AIzaSyD3zXXsV5fsoYe0L__chwq4-l5bT6MYPeo",
    authDomain: "the-bake-shop-by-latifa.firebaseapp.com",
    projectId: "the-bake-shop-by-latifa",
    storageBucket: "the-bake-shop-by-latifa.firebasestorage.app",
    messagingSenderId: "113397216837",
    appId: "1:113397216837:web:6ae901ed28fab0c8dc152c",
    measurementId: "G-GCD89ND5WV"
};

export const FIREBASE_CONFIG_IS_PLACEHOLDER =
    !firebaseConfig.apiKey ||
    firebaseConfig.apiKey.startsWith("YOUR_") ||
    !firebaseConfig.projectId ||
    firebaseConfig.projectId.startsWith("YOUR_");
