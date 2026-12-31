/**
 * Firebase Web SDK initialization using public Vite environment variables
 * pointing to the EXISTING NOVA MUSIC Firebase project (`nova-broadcast`).
 *
 * ZERO server secrets belong here. FIREBASE_SERVICE_ACCOUNT_JSON and
 * PAYPAL_CLIENT_SECRET live strictly on Cloudflare Pages server bindings.
 */
import { initializeApp, getApps, type FirebaseApp } from "firebase/app";
import {
  createUserWithEmailAndPassword,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
  type Auth,
} from "firebase/auth";
import { getFirestore, type Firestore } from "firebase/firestore";

export interface FirebaseWebClientConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

function cleanWebConfigValue(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  let cleaned = raw.trim();
  if (
    cleaned.length >= 2 &&
    ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'")))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  if (!cleaned || cleaned.includes("REPLACE_WITH")) {
    return undefined;
  }
  return cleaned;
}

function normalizeFirebaseWebConfig(input: {
  apiKey?: unknown;
  authDomain?: unknown;
  projectId?: unknown;
  storageBucket?: unknown;
  messagingSenderId?: unknown;
  appId?: unknown;
}): Partial<FirebaseWebClientConfig> {
  const projectId = cleanWebConfigValue(input.projectId) || "nova-broadcast";
  return {
    apiKey: cleanWebConfigValue(input.apiKey),
    authDomain:
      cleanWebConfigValue(input.authDomain) || `${projectId}.firebaseapp.com`,
    projectId,
    storageBucket:
      cleanWebConfigValue(input.storageBucket) ||
      `${projectId}.firebasestorage.app`,
    messagingSenderId:
      cleanWebConfigValue(input.messagingSenderId) || "307641096386",
    appId: cleanWebConfigValue(input.appId),
  };
}

// Explicit static member access ensures Vite inlines VITE_* variables at build time.
const buildTimeConfig = normalizeFirebaseWebConfig({
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
});

function hasRequiredWebFields(
  cfg: Partial<FirebaseWebClientConfig>
): cfg is FirebaseWebClientConfig {
  return Boolean(cfg.apiKey && cfg.appId && cfg.projectId);
}

let activeConfig: Partial<FirebaseWebClientConfig> = { ...buildTimeConfig };
let activeSource: "build_env" | "runtime_api" | "none" = hasRequiredWebFields(
  buildTimeConfig
)
  ? "build_env"
  : "none";

export const isFirebaseWebConfigured = hasRequiredWebFields(buildTimeConfig);
export let firebaseProjectId = buildTimeConfig.projectId || "nova-broadcast";

export function isFirebaseWebConfiguredNow(): boolean {
  return hasRequiredWebFields(activeConfig);
}

export function getFirebaseWebConfigSource():
  | "build_env"
  | "runtime_api"
  | "none" {
  return activeSource;
}

export function getMissingFirebaseWebVars(): string[] {
  const missing: string[] = [];
  if (!activeConfig.apiKey) missing.push("VITE_FIREBASE_API_KEY");
  if (!activeConfig.appId) missing.push("VITE_FIREBASE_APP_ID");
  return missing;
}

let appInstance: FirebaseApp | null = null;
let authInstance: Auth | null = null;
let dbInstance: Firestore | null = null;

/**
 * Applies public non-secret Firebase Web config returned by /api/pro/config
 * when VITE_FIREBASE_* values were provided as Cloudflare runtime bindings
 * instead of being injected into the static Vite build environment.
 */
export function applyRuntimeFirebaseWebConfig(
  runtimeConfig: Partial<FirebaseWebClientConfig> | null | undefined
): boolean {
  if (!runtimeConfig) return isFirebaseWebConfiguredNow();
  if (hasRequiredWebFields(activeConfig)) return true;

  const normalized = normalizeFirebaseWebConfig({
    apiKey: runtimeConfig.apiKey ?? activeConfig.apiKey,
    authDomain: runtimeConfig.authDomain ?? activeConfig.authDomain,
    projectId: runtimeConfig.projectId ?? activeConfig.projectId,
    storageBucket: runtimeConfig.storageBucket ?? activeConfig.storageBucket,
    messagingSenderId:
      runtimeConfig.messagingSenderId ?? activeConfig.messagingSenderId,
    appId: runtimeConfig.appId ?? activeConfig.appId,
  });

  if (!hasRequiredWebFields(normalized)) {
    return false;
  }

  activeConfig = normalized;
  activeSource = "runtime_api";
  firebaseProjectId = normalized.projectId;
  return true;
}

export function getFirebaseApp(): FirebaseApp | null {
  if (!hasRequiredWebFields(activeConfig)) return null;
  if (!appInstance) {
    appInstance =
      getApps().length > 0 ? getApps()[0] : initializeApp(activeConfig);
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

export function isLikelyInAppBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /WhatsApp|FBAN|FBAV|Instagram|Line\/|Twitter|TikTok|Snapchat|wv\)/i.test(ua);
}

export async function signInWithGooglePopup(options?: { allowRedirectFallback?: boolean }) {
  const auth = getFirebaseAuthInstance();
  if (!auth) {
    const missing = getMissingFirebaseWebVars();
    throw new Error(
      `Google Sign-In is not configured yet (missing ${
        missing.join(" & ") || "VITE_FIREBASE_API_KEY & VITE_FIREBASE_APP_ID"
      }). Verify them in Cloudflare Pages and trigger a fresh deployment.`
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
    if (
      options?.allowRedirectFallback &&
      (code === "auth/popup-blocked" ||
        code === "auth/operation-not-supported-in-this-environment" ||
        code === "auth/web-storage-unsupported")
    ) {
      await signInWithRedirect(auth, provider);
      return null;
    }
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

export async function signInWithGoogleRedirectFlow() {
  const auth = getFirebaseAuthInstance();
  if (!auth) {
    throw new Error("Google Sign-In is not configured yet.");
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  await signInWithRedirect(auth, provider);
}

export async function resolveGoogleRedirectResult() {
  const auth = getFirebaseAuthInstance();
  if (!auth) return null;
  try {
    return await getRedirectResult(auth);
  } catch {
    return null;
  }
}

export async function registerWithEmailPassword(
  email: string,
  password: string,
  displayName?: string
) {
  const auth = getFirebaseAuthInstance();
  if (!auth) {
    const missing = getMissingFirebaseWebVars();
    throw new Error(
      `Account registration is not configured yet (missing ${
        missing.join(" & ") || "VITE_FIREBASE_API_KEY & VITE_FIREBASE_APP_ID"
      }).`
    );
  }
  try {
    const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
    const trimmedName = displayName?.trim();
    if (trimmedName) {
      await updateProfile(cred.user, { displayName: trimmedName.slice(0, 80) }).catch(
        () => undefined
      );
    }
    return cred;
  } catch (err) {
    const code =
      err && typeof err === "object" && "code" in err
        ? String((err as { code?: string }).code || "")
        : "";
    if (code === "auth/email-already-in-use") {
      throw new Error("An account with this email already exists. Try signing in instead.");
    }
    if (code === "auth/weak-password") {
      throw new Error("Password must be at least 6 characters.");
    }
    if (code === "auth/invalid-email") {
      throw new Error("Please enter a valid email address.");
    }
    if (code === "auth/operation-not-allowed") {
      throw new Error(
        "Email/password registration is not enabled in Firebase Console. Please use Google Sign-In."
      );
    }
    throw err;
  }
}

export async function signInWithEmailPassword(email: string, password: string) {
  const auth = getFirebaseAuthInstance();
  if (!auth) {
    throw new Error("Sign-In is not configured yet.");
  }
  try {
    return await signInWithEmailAndPassword(auth, email.trim(), password);
  } catch (err) {
    const code =
      err && typeof err === "object" && "code" in err
        ? String((err as { code?: string }).code || "")
        : "";
    if (
      code === "auth/invalid-credential" ||
      code === "auth/wrong-password" ||
      code === "auth/user-not-found"
    ) {
      throw new Error("Incorrect email or password.");
    }
    if (code === "auth/invalid-email") {
      throw new Error("Please enter a valid email address.");
    }
    throw err;
  }
}

export async function signOutFirebase() {
  const auth = getFirebaseAuthInstance();
  if (!auth) return;
  await signOut(auth);
}
