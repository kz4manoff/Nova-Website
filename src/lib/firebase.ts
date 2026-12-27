/**
 * Firebase Web SDK initialization using public Vite environment variables
 * pointing to the EXISTING NOVA MUSIC Firebase project (`nova-broadcast`).
 *
 * ZERO server secrets belong here. FIREBASE_SERVICE_ACCOUNT_JSON and
 * PAYPAL_CLIENT_SECRET live strictly on Cloudflare Pages server bindings.
 */
import { initializeApp, getApps, type FirebaseApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type Auth,
} from "firebase/auth";
import { getFirestore, type Firestore } from "firebase/firestore";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain:
    (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined) ||
    "nova-broadcast.firebaseapp.com",
  projectId:
    (import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined) ||
    "nova-broadcast",
  storageBucket:
    (import.meta.env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined) ||
    "nova-broadcast.firebasestorage.app",
  messagingSenderId:
    (import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined) ||
    "307641096386",
  appId: import.meta.env.VITE_FIREBASE_APP_ID as string | undefined,
};

export const isFirebaseWebConfigured = Boolean(
  firebaseConfig.apiKey &&
    firebaseConfig.apiKey.trim().length > 0 &&
    !firebaseConfig.apiKey.includes("REPLACE_WITH") &&
    firebaseConfig.appId &&
    firebaseConfig.appId.trim().length > 0 &&
    !firebaseConfig.appId.includes("REPLACE_WITH")
);

export const firebaseProjectId = firebaseConfig.projectId;

let appInstance: FirebaseApp | null = null;
let authInstance: Auth | null = null;
let dbInstance: Firestore | null = null;

export function getFirebaseApp(): FirebaseApp | null {
  if (!isFirebaseWebConfigured) return null;
  if (!appInstance) {
    appInstance =
      getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
  }
  return appInstance;
}

export function getFirebaseAuthInstance(): Auth | null {
  const app = getFirebaseApp();
  if (!app) return null;
  if (!authInstance) {
    authInstance = getAuth(app);
  }
  return authInstance;
}

export function getFirestoreInstance(): Firestore | null {
  const app = getFirebaseApp();
  if (!app) return null;
  if (!dbInstance) {
    dbInstance = getFirestore(app);
  }
  return dbInstance;
}

export async function signInWithGooglePopup() {
  const auth = getFirebaseAuthInstance();
  if (!auth) {
    throw new Error(
      "Google Sign-In is not configured yet. Add VITE_FIREBASE_API_KEY and VITE_FIREBASE_APP_ID in Cloudflare Pages and redeploy."
    );
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  try {
    return await signInWithPopup(auth, provider);
  } catch (err) {
    const code =
      err && typeof err === "object" && "code" in err
        ? String((err as { code?: string }).code || "")
        : "";
    if (code === "auth/unauthorized-domain") {
      throw new Error(
        "This domain is not authorized in Firebase Authentication. Add it under Firebase Console (nova-broadcast) → Authentication → Settings → Authorized domains."
      );
    }
    if (code === "auth/popup-blocked") {
      throw new Error(
        "Browser blocked the Google Sign-In popup. Allow popups for this site and try again."
      );
    }
    throw err;
  }
}

export async function signOutFirebase() {
  const auth = getFirebaseAuthInstance();
  if (!auth) return;
  await signOut(auth);
}
