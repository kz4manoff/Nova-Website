/**
 * Server-only environment binding definitions for NOVA Studio PRO & PayPal.
 * Extends BroadcastEnv so existing Cloudflare Pages Functions & server.ts share
 * the exact same binding object without duplicating secrets.
 *
 * Never import into frontend code.
 */
import type { BroadcastEnv } from "../broadcast/cryptoAuth";

export interface ProEnv extends BroadcastEnv {
  // Optional Firestore database ID override (defaults to "(default)")
  FIRESTORE_DATABASE_ID?: string;
  // Optional public Firebase Web App config (NON-SECRET client identifiers)
  // Allows Cloudflare Pages runtime bindings to initialize Google Sign-In even
  // if VITE_* values were not injected into the static Vite build environment.
  VITE_FIREBASE_API_KEY?: string;
  VITE_FIREBASE_AUTH_DOMAIN?: string;
  VITE_FIREBASE_PROJECT_ID?: string;
  VITE_FIREBASE_STORAGE_BUCKET?: string;
  VITE_FIREBASE_MESSAGING_SENDER_ID?: string;
  VITE_FIREBASE_APP_ID?: string;
  // PayPal Subscriptions REST API credentials (server-side ONLY)
  PAYPAL_ENV?: string; // "sandbox" | "live"
  PAYPAL_CLIENT_ID?: string;
  PAYPAL_CLIENT_SECRET?: string;
  PAYPAL_PLAN_MONTHLY_ID?: string; // $5 / month plan ID from PayPal Dashboard
  PAYPAL_PLAN_YEARLY_ID?: string; // $69 / year plan ID from PayPal Dashboard
  PAYPAL_WEBHOOK_ID?: string; // Webhook ID from PayPal Dashboard for signature verification
  // Canonical public site origin used for PayPal return_url / cancel_url
  APP_URL?: string;
  APP_ORIGIN?: string;
  // Optional comma-separated list of Firebase UIDs allowed to invoke admin endpoints via Bearer token
  // in addition to the existing /nova-control HttpOnly HMAC session cookie.
  NOVA_ADMIN_UIDS?: string;
  // Optional server-only secret for AES-GCM encrypting stored gift code display copies
  // (falls back to NOVA_BROADCAST_SESSION_SECRET with domain separation if unset).
  GIFT_CODE_ENCRYPTION_KEY?: string;
  // Optional ISO-8601 UTC override for the 7-day Christmas Edition website theme campaign.
  CHRISTMAS_THEME_START_ISO?: string;
  CHRISTMAS_THEME_END_ISO?: string;
}

export interface PublicFirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

export interface PublicFirebaseWebStatus {
  configured: boolean;
  hasApiKey: boolean;
  hasAppId: boolean;
  missing: string[];
  projectId: string;
}

export function cleanPublicEnvValue(
  value: string | undefined | null
): string | null {
  if (typeof value !== "string") return null;
  let cleaned = value.trim();
  if (
    cleaned.length >= 2 &&
    ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'")))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  if (!cleaned || cleaned.includes("REPLACE_WITH")) {
    return null;
  }
  return cleaned;
}

export function resolveProEnvVar(
  env: ProEnv | undefined,
  key: Exclude<keyof ProEnv, "NOVA_DB">
): string | null {
  const fromBinding = env?.[key];
  if (typeof fromBinding === "string" && fromBinding.trim().length > 0) {
    return fromBinding.trim();
  }

  const processEnv = (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process?.env;
  const fromProcess = processEnv?.[key];
  if (typeof fromProcess === "string" && fromProcess.trim().length > 0) {
    return fromProcess.trim();
  }

  return null;
}

export function resolvePublicFirebaseWebConfig(
  env: ProEnv | undefined,
  fallbackProjectId?: string | null
): {
  config: PublicFirebaseWebConfig | null;
  status: PublicFirebaseWebStatus;
} {
  const apiKey = cleanPublicEnvValue(resolveProEnvVar(env, "VITE_FIREBASE_API_KEY"));
  const appId = cleanPublicEnvValue(resolveProEnvVar(env, "VITE_FIREBASE_APP_ID"));
  const projectId =
    cleanPublicEnvValue(resolveProEnvVar(env, "VITE_FIREBASE_PROJECT_ID")) ||
    cleanPublicEnvValue(fallbackProjectId) ||
    "nova-broadcast";
  const authDomain =
    cleanPublicEnvValue(resolveProEnvVar(env, "VITE_FIREBASE_AUTH_DOMAIN")) ||
    `${projectId}.firebaseapp.com`;
  const storageBucket =
    cleanPublicEnvValue(resolveProEnvVar(env, "VITE_FIREBASE_STORAGE_BUCKET")) ||
    `${projectId}.firebasestorage.app`;
  const messagingSenderId =
    cleanPublicEnvValue(resolveProEnvVar(env, "VITE_FIREBASE_MESSAGING_SENDER_ID")) ||
    "307641096386";

  const missing: string[] = [];
  if (!apiKey) missing.push("VITE_FIREBASE_API_KEY");
  if (!appId) missing.push("VITE_FIREBASE_APP_ID");

  const configured = Boolean(apiKey && appId);

  return {
    config: configured
      ? {
          apiKey: apiKey!,
          authDomain,
          projectId,
          storageBucket,
          messagingSenderId,
          appId: appId!,
        }
      : null,
    status: {
      configured,
      hasApiKey: Boolean(apiKey),
      hasAppId: Boolean(appId),
      missing,
      projectId,
    },
  };
}

export function resolveAppOrigin(env: ProEnv | undefined, request: Request): string {
  const configured =
    resolveProEnvVar(env, "APP_ORIGIN") || resolveProEnvVar(env, "APP_URL");
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured.replace(/\/+$/, "");
  }
  try {
    const url = new URL(request.url);
    return `${url.protocol}//${url.host}`;
  } catch {
    return "https://nova-website-1tg.pages.dev";
  }
}
