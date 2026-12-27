/**
 * Server-only PayPal Subscriptions REST API client (Cloudflare Workers compatible).
 * Supports Sandbox and Live environments strictly via server-side environment bindings.
 *
 * NEVER expose PAYPAL_CLIENT_SECRET or call PayPal APIs directly from browser code.
 */
import { resolveProEnvVar, type ProEnv } from "../pro/env";

export type PayPalEnvironment = "sandbox" | "live";

export interface PayPalConfigStatus {
  configured: boolean;
  webhookConfigured: boolean;
  environment: PayPalEnvironment;
  missing: string[];
  monthlyPlanConfigured: boolean;
  yearlyPlanConfigured: boolean;
}

export interface PayPalResolvedConfig {
  environment: PayPalEnvironment;
  apiBaseUrl: string;
  clientId: string;
  clientSecret: string;
  monthlyPlanId: string;
  yearlyPlanId: string;
  webhookId: string | null;
}

let cachedPayPalToken: {
  cacheKey: string;
  accessToken: string;
  expiresAtMs: number;
} | null = null;

export function getPayPalEnvironment(env: ProEnv | undefined): PayPalEnvironment {
  const raw = (resolveProEnvVar(env, "PAYPAL_ENV") || "sandbox").toLowerCase();
  return raw === "live" || raw === "production" ? "live" : "sandbox";
}

export function getPayPalApiBaseUrl(environment: PayPalEnvironment): string {
  return environment === "live"
    ? "https://api-m.paypal.com"
    : "https://api-m.sandbox.paypal.com";
}

export function inspectPayPalConfig(env: ProEnv | undefined): PayPalConfigStatus {
  const environment = getPayPalEnvironment(env);
  const clientId = resolveProEnvVar(env, "PAYPAL_CLIENT_ID");
  const clientSecret = resolveProEnvVar(env, "PAYPAL_CLIENT_SECRET");
  const monthlyPlanId = resolveProEnvVar(env, "PAYPAL_PLAN_MONTHLY_ID");
  const yearlyPlanId = resolveProEnvVar(env, "PAYPAL_PLAN_YEARLY_ID");
  const webhookId = resolveProEnvVar(env, "PAYPAL_WEBHOOK_ID");

  const missing: string[] = [];
  if (!clientId) missing.push("PAYPAL_CLIENT_ID");
  if (!clientSecret) missing.push("PAYPAL_CLIENT_SECRET");
  if (!monthlyPlanId) missing.push("PAYPAL_PLAN_MONTHLY_ID");
  if (!yearlyPlanId) missing.push("PAYPAL_PLAN_YEARLY_ID");
  if (!webhookId) missing.push("PAYPAL_WEBHOOK_ID");

  return {
    configured: Boolean(clientId && clientSecret && monthlyPlanId && yearlyPlanId),
    webhookConfigured: Boolean(webhookId),
    environment,
    missing,
    monthlyPlanConfigured: Boolean(monthlyPlanId),
    yearlyPlanConfigured: Boolean(yearlyPlanId),
  };
}

export function resolvePayPalConfig(env: ProEnv | undefined): PayPalResolvedConfig {
  const environment = getPayPalEnvironment(env);
  const clientId = resolveProEnvVar(env, "PAYPAL_CLIENT_ID");
  const clientSecret = resolveProEnvVar(env, "PAYPAL_CLIENT_SECRET");
  const monthlyPlanId = resolveProEnvVar(env, "PAYPAL_PLAN_MONTHLY_ID");
  const yearlyPlanId = resolveProEnvVar(env, "PAYPAL_PLAN_YEARLY_ID");
  const webhookId = resolveProEnvVar(env, "PAYPAL_WEBHOOK_ID");

  if (!clientId || !clientSecret || !monthlyPlanId || !yearlyPlanId) {
    throw new Error(
      "PayPal server configuration is incomplete. Set PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, PAYPAL_PLAN_MONTHLY_ID, and PAYPAL_PLAN_YEARLY_ID on Cloudflare Pages."
    );
  }

  return {
    environment,
    apiBaseUrl: getPayPalApiBaseUrl(environment),
    clientId,
    clientSecret,
    monthlyPlanId,
    yearlyPlanId,
    webhookId,
  };
}

async function getPayPalAccessToken(config: PayPalResolvedConfig): Promise<string> {
  const nowMs = Date.now();
  const cacheKey = `${config.environment}:${config.clientId}`;
  if (
    cachedPayPalToken &&
    cachedPayPalToken.cacheKey === cacheKey &&
    nowMs < cachedPayPalToken.expiresAtMs - 60_000
  ) {
    return cachedPayPalToken.accessToken;
  }

  const basicAuth = btoa(`${config.clientId}:${config.clientSecret}`);
  const res = await fetch(`${config.apiBaseUrl}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basicAuth}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `PayPal OAuth2 authentication failed (HTTP ${res.status}): ${errText.slice(0, 180)}`
    );
  }

  const json = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!json.access_token) {
    throw new Error("PayPal OAuth2 response did not include an access_token.");
  }

  cachedPayPalToken = {
    cacheKey,
    accessToken: json.access_token,
    expiresAtMs: nowMs + (json.expires_in ?? 300) * 1000,
  };
  return json.access_token;
}

export interface PayPalSubscriptionDetails {
  id: string;
  plan_id?: string;
  status?: string;
  status_update_time?: string;
  start_time?: string;
  create_time?: string;
  update_time?: string;
  custom_id?: string;
  subscriber?: {
    email_address?: string;
    payer_id?: string;
    name?: { given_name?: string; surname?: string };
  };
  billing_info?: {
    next_billing_time?: string;
    final_payment_time?: string;
    failed_payments_count?: number;
    last_payment?: {
      amount?: { currency_code?: string; value?: string };
      time?: string;
    };
  };
  links?: Array<{ href: string; rel: string; method?: string }>;
}

export async function createPayPalSubscription(
  env: ProEnv | undefined,
  params: {
    planId: string;
    firebaseUid: string;
    email?: string;
    returnUrl: string;
    cancelUrl: string;
    requestId?: string;
  }
): Promise<{
  id: string;
  status: string;
  approvalUrl: string | null;
  raw: PayPalSubscriptionDetails;
}> {
  const config = resolvePayPalConfig(env);
  const accessToken = await getPayPalAccessToken(config);

  const payload: Record<string, unknown> = {
    plan_id: params.planId,
    custom_id: params.firebaseUid,
    application_context: {
      brand_name: "NOVA MUSIC",
      locale: "en-US",
      shipping_preference: "NO_SHIPPING",
      user_action: "SUBSCRIBE_NOW",
      payment_method: {
        payer_selected: "PAYPAL",
        payee_preferred: "IMMEDIATE_PAYMENT_REQUIRED",
      },
      return_url: params.returnUrl,
      cancel_url: params.cancelUrl,
    },
  };

  if (params.email) {
    payload.subscriber = { email_address: params.email };
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
    Prefer: "return=representation",
  };
  if (params.requestId) {
    headers["PayPal-Request-Id"] = params.requestId;
  }

  const res = await fetch(`${config.apiBaseUrl}/v1/billing/subscriptions`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `PayPal subscription creation failed (HTTP ${res.status}): ${errText.slice(0, 240)}`
    );
  }

  const raw = (await res.json()) as PayPalSubscriptionDetails;
  const approveLink =
    raw.links?.find((link) => link.rel === "approve")?.href ?? null;

  return {
    id: raw.id,
    status: (raw.status || "APPROVAL_PENDING").toUpperCase(),
    approvalUrl: approveLink,
    raw,
  };
}

export async function getPayPalSubscription(
  env: ProEnv | undefined,
  subscriptionId: string
): Promise<PayPalSubscriptionDetails> {
  const config = resolvePayPalConfig(env);
  const accessToken = await getPayPalAccessToken(config);

  const res = await fetch(
    `${config.apiBaseUrl}/v1/billing/subscriptions/${encodeURIComponent(
      subscriptionId
    )}`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
    }
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `PayPal subscription lookup failed (HTTP ${res.status}): ${errText.slice(0, 240)}`
    );
  }

  return (await res.json()) as PayPalSubscriptionDetails;
}

export async function cancelPayPalSubscription(
  env: ProEnv | undefined,
  subscriptionId: string,
  reason = "Cancelled by subscriber on NOVA MUSIC website"
): Promise<{ ok: boolean; status: number }> {
  const config = resolvePayPalConfig(env);
  const accessToken = await getPayPalAccessToken(config);

  const res = await fetch(
    `${config.apiBaseUrl}/v1/billing/subscriptions/${encodeURIComponent(
      subscriptionId
    )}/cancel`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ reason: reason.slice(0, 128) }),
    }
  );

  if (res.status === 204 || res.ok) {
    return { ok: true, status: res.status };
  }

  const errText = await res.text().catch(() => "");
  throw new Error(
    `PayPal cancellation failed (HTTP ${res.status}): ${errText.slice(0, 240)}`
  );
}

export async function verifyPayPalWebhookSignature(
  env: ProEnv | undefined,
  headers: Headers,
  webhookEvent: Record<string, unknown>
): Promise<{ verified: boolean; reason?: string }> {
  const config = resolvePayPalConfig(env);
  if (!config.webhookId) {
    return {
      verified: false,
      reason: "PAYPAL_WEBHOOK_ID is not configured on the server.",
    };
  }

  const transmissionId = headers.get("paypal-transmission-id");
  const transmissionTime = headers.get("paypal-transmission-time");
  const transmissionSig = headers.get("paypal-transmission-sig");
  const certUrl = headers.get("paypal-cert-url");
  const authAlgo = headers.get("paypal-auth-algo");

  if (
    !transmissionId ||
    !transmissionTime ||
    !transmissionSig ||
    !certUrl ||
    !authAlgo
  ) {
    return {
      verified: false,
      reason: "Missing required PayPal webhook verification headers.",
    };
  }

  try {
    const parsedCert = new URL(certUrl);
    if (
      parsedCert.protocol !== "https:" ||
      (!parsedCert.hostname.endsWith(".paypal.com") &&
        parsedCert.hostname !== "paypal.com")
    ) {
      return {
        verified: false,
        reason: "Rejected untrusted PayPal certificate URL.",
      };
    }
  } catch {
    return {
      verified: false,
      reason: "Malformed PayPal certificate URL header.",
    };
  }

  const accessToken = await getPayPalAccessToken(config);
  const res = await fetch(
    `${config.apiBaseUrl}/v1/notifications/verify-webhook-signature`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        auth_algo: authAlgo,
        cert_url: certUrl,
        transmission_id: transmissionId,
        transmission_sig: transmissionSig,
        transmission_time: transmissionTime,
        webhook_id: config.webhookId,
        webhook_event: webhookEvent,
      }),
    }
  );

  if (!res.ok) {
    return {
      verified: false,
      reason: `PayPal signature verification endpoint returned HTTP ${res.status}.`,
    };
  }

  const data = (await res.json()) as { verification_status?: string };
  if (data.verification_status === "SUCCESS") {
    return { verified: true };
  }

  return {
    verified: false,
    reason: `PayPal verification_status=${data.verification_status ?? "UNKNOWN"}.`,
  };
}
