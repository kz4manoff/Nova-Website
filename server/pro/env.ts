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
  // Optional Firebase project ID fallback for ID token verification (normally parsed from FIREBASE_SERVICE_ACCOUNT_JSON)
  VITE_FIREBASE_PROJECT_ID?: string;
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
