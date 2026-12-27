/**
 * Server-only PayPal Subscriptions REST API client (Cloudflare Workers compatible).
 * Supports Sandbox and Live environments strictly via server-side environment bindings.
 *
 * NEVER expose PAYPAL_CLIENT_SECRET or call PayPal APIs directly from browser code.
 */
import {
  cleanPublicEnvValue,
  resolveProEnvVar,
  type ProEnv,
} from "../pro/env";

export type PayPalEnvironment = "sandbox" | "live";

export interface PayPalConfigStatus {
  configured: boolean;
  webhookConfigured: boolean;
  environment: PayPalEnvironment;
  apiBaseUrl: string;
  missing: string[];
  monthlyPlanConfigured: boolean;
  yearlyPlanConfigured: boolean;
  monthlyPlanFormatOk: boolean;
  yearlyPlanFormatOk: boolean;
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

export interface PayPalParsedError {
  name: string | null;
  message: string | null;
  debugId: string | null;
  issue: string | null;
  field: string | null;
  description: string | null;
}

export type PayPalPlanVerdict =
  | "OK_ACTIVE"
  | "PLAN_NOT_ACTIVE"
  | "INVALID_PRODUCT_ID"
  | "WRONG_MERCHANT_OR_ENV_OR_INVALID_ID"
  | "LOOKUP_ERROR";

export interface PayPalPlanDiagnostic {
  planKey: "monthly" | "yearly";
  configured: boolean;
  planIdHint: string;
  looksLikePlanId: boolean;
  looksLikeProductId: boolean;
  exists: boolean;
  httpStatus: number | null;
  status: string | null;
  isActive: boolean;
  verdict: PayPalPlanVerdict;
  name: string | null;
  billingInterval: string | null;
  priceValue: string | null;
  currency: string | null;
  issue: string | null;
  debugId: string | null;
  error: string | null;
}

export interface PayPalMerchantPlanSummary {
  planIdHint: string;
  name: string | null;
  status: string | null;
}

let cachedPayPalToken: {
  cacheKey: string;
  accessToken: string;
  expiresAtMs: number;
  hasSubscriptionsScope: boolean;
} | null = null;

function cleanPayPalEnv(
  env: ProEnv | undefined,
  key: Exclude<keyof ProEnv, "NOVA_DB">
): string | null {
  return cleanPublicEnvValue(resolveProEnvVar(env, key));
}

function maskPlanIdHint(planId: string | null | undefined): string {
  if (!planId) return "(missing)";
  const trimmed = planId.trim();
  if (trimmed.startsWith("PROD-")) return `PROD-*** (len ${trimmed.length})`;
  if (trimmed.startsWith("P-")) {
    return `P-${trimmed.slice(2, 5)}***${trimmed.slice(-3)} (len ${trimmed.length})`;
  }
  return `invalid-prefix*** (len ${trimmed.length})`;
}

function parsePayPalErrorBody(rawText: string): PayPalParsedError {
  try {
    const parsed = JSON.parse(rawText) as {
      name?: string;
      message?: string;
      debug_id?: string;
      details?: Array<{
        issue?: string;
        field?: string;
        description?: string;
      }>;
    };
    const firstDetail = parsed.details?.[0];
    return {
      name: parsed.name || null,
      message: parsed.message || null,
      debugId: parsed.debug_id || null,
      issue: firstDetail?.issue || null,
      field: firstDetail?.field || null,
      description: firstDetail?.description || null,
    };
  } catch {
    return {
      name: null,
      message: rawText.slice(0, 200) || null,
      debugId: null,
      issue: null,
      field: null,
      description: null,
    };
  }
}

export function getPayPalEnvironment(env: ProEnv | undefined): PayPalEnvironment {
  const raw = (cleanPayPalEnv(env, "PAYPAL_ENV") || "sandbox").toLowerCase();
  if (raw === "live" || raw === "production") {
    return "live";
  }
  if (raw !== "sandbox") {
    console.warn("[paypal] Unexpected PAYPAL_ENV value; defaulting to sandbox.", {
      receivedValue: raw.slice(0, 24),
    });
  }
  return "sandbox";
}

export function getPayPalApiBaseUrl(environment: PayPalEnvironment): string {
  return environment === "live"
    ? "https://api-m.paypal.com"
    : "https://api-m.sandbox.paypal.com";
}

export function inspectPayPalConfig(env: ProEnv | undefined): PayPalConfigStatus {
  const environment = getPayPalEnvironment(env);
  const clientId = cleanPayPalEnv(env, "PAYPAL_CLIENT_ID");
  const clientSecret = cleanPayPalEnv(env, "PAYPAL_CLIENT_SECRET");
  const monthlyPlanId = cleanPayPalEnv(env, "PAYPAL_PLAN_MONTHLY_ID");
  const yearlyPlanId = cleanPayPalEnv(env, "PAYPAL_PLAN_YEARLY_ID");
  const webhookId = cleanPayPalEnv(env, "PAYPAL_WEBHOOK_ID");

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
    apiBaseUrl: getPayPalApiBaseUrl(environment),
    missing,
    monthlyPlanConfigured: Boolean(monthlyPlanId),
    yearlyPlanConfigured: Boolean(yearlyPlanId),
    monthlyPlanFormatOk: Boolean(monthlyPlanId && monthlyPlanId.startsWith("P-")),
    yearlyPlanFormatOk: Boolean(yearlyPlanId && yearlyPlanId.startsWith("P-")),
  };
}

export function resolvePayPalConfig(env: ProEnv | undefined): PayPalResolvedConfig {
  const environment = getPayPalEnvironment(env);
  const clientId = cleanPayPalEnv(env, "PAYPAL_CLIENT_ID");
  const clientSecret = cleanPayPalEnv(env, "PAYPAL_CLIENT_SECRET");
  const monthlyPlanId = cleanPayPalEnv(env, "PAYPAL_PLAN_MONTHLY_ID");
  const yearlyPlanId = cleanPayPalEnv(env, "PAYPAL_PLAN_YEARLY_ID");
  const webhookId = cleanPayPalEnv(env, "PAYPAL_WEBHOOK_ID");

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

async function getPayPalAccessTokenWithMeta(
  config: PayPalResolvedConfig
): Promise<{ accessToken: string; hasSubscriptionsScope: boolean }> {
  const nowMs = Date.now();
  const cacheKey = `${config.environment}:${config.clientId}`;
  if (
    cachedPayPalToken &&
    cachedPayPalToken.cacheKey === cacheKey &&
    nowMs < cachedPayPalToken.expiresAtMs - 60_000
  ) {
    return {
      accessToken: cachedPayPalToken.accessToken,
      hasSubscriptionsScope: cachedPayPalToken.hasSubscriptionsScope,
    };
  }

  const basicAuth = btoa(`${config.clientId}:${config.clientSecret}`);
  const res = await fetch(`${config.apiBaseUrl}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basicAuth}`,
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: "grant_type=client_credentials",
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    console.error("[paypal] OAuth2 token request failed", {
      environment: config.environment,
      apiBaseUrl: config.apiBaseUrl,
      status: res.status,
      errorSummary: errText.slice(0, 160),
    });
    throw new Error(
      `PayPal OAuth2 authentication failed in ${config.environment} (HTTP ${res.status}): Verify PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET belong to the same ${config.environment} REST app.`
    );
  }

  const json = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!json.access_token) {
    throw new Error("PayPal OAuth2 response did not include an access_token.");
  }

  const scopeStr = typeof json.scope === "string" ? json.scope : "";
  const hasSubscriptionsScope =
    scopeStr.length === 0 || scopeStr.includes("subscriptions");

  cachedPayPalToken = {
    cacheKey,
    accessToken: json.access_token,
    expiresAtMs: nowMs + (json.expires_in ?? 300) * 1000,
    hasSubscriptionsScope,
  };
  return { accessToken: json.access_token, hasSubscriptionsScope };
}

async function getPayPalAccessToken(config: PayPalResolvedConfig): Promise<string> {
  const { accessToken } = await getPayPalAccessTokenWithMeta(config);
  return accessToken;
}

export interface PayPalPlanDetailsResponse {
  id: string;
  product_id?: string;
  name?: string;
  status?: string;
  billing_cycles?: Array<{
    tenure_type?: string;
    frequency?: { interval_unit?: string; interval_count?: number };
    pricing_scheme?: {
      fixed_price?: { value?: string; currency_code?: string };
    };
  }>;
}

async function fetchPlanDetailsInternal(
  config: PayPalResolvedConfig,
  accessToken: string,
  planId: string
): Promise<{
  ok: boolean;
  status: number;
  plan?: PayPalPlanDetailsResponse;
  error?: PayPalParsedError;
}> {
  const res = await fetch(
    `${config.apiBaseUrl}/v1/billing/plans/${encodeURIComponent(planId)}`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
    }
  );

  if (!res.ok) {
    const rawErr = await res.text().catch(() => "");
    return {
      ok: false,
      status: res.status,
      error: parsePayPalErrorBody(rawErr),
    };
  }

  const plan = (await res.json()) as PayPalPlanDetailsResponse;
  return { ok: true, status: res.status, plan };
}

async function listMerchantPlansSummary(
  config: PayPalResolvedConfig,
  accessToken: string
): Promise<{
  totalCount: number | null;
  plans: PayPalMerchantPlanSummary[];
  listStatus: number | null;
}> {
  try {
    const res = await fetch(
      `${config.apiBaseUrl}/v1/billing/plans?page_size=20&total_required=true`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
        },
      }
    );
    if (!res.ok) {
      return { totalCount: null, plans: [], listStatus: res.status };
    }
    const json = (await res.json()) as {
      total_items?: number;
      plans?: Array<{ id?: string; name?: string; status?: string }>;
    };
    const items = Array.isArray(json.plans) ? json.plans : [];
    return {
      totalCount:
        typeof json.total_items === "number" ? json.total_items : items.length,
      plans: items.slice(0, 10).map((p) => ({
        planIdHint: maskPlanIdHint(p.id),
        name: p.name || null,
        status: p.status ? p.status.toUpperCase() : null,
      })),
      listStatus: res.status,
    };
  } catch {
    return { totalCount: null, plans: [], listStatus: null };
  }
}

export async function runPayPalPlanDiagnostics(env: ProEnv | undefined): Promise<{
  environment: PayPalEnvironment;
  apiBaseUrl: string;
  oauthOk: boolean;
  hasSubscriptionsScope: boolean;
  oauthError: string | null;
  webhookConfigured: boolean;
  merchantPlanCount: number | null;
  merchantPlans: PayPalMerchantPlanSummary[];
  plans: PayPalPlanDiagnostic[];
}> {
  const status = inspectPayPalConfig(env);
  if (!status.configured) {
    return {
      environment: status.environment,
      apiBaseUrl: status.apiBaseUrl,
      oauthOk: false,
      hasSubscriptionsScope: false,
      oauthError: `Missing required env vars: ${status.missing.join(", ")}`,
      webhookConfigured: status.webhookConfigured,
      merchantPlanCount: null,
      merchantPlans: [],
      plans: [],
    };
  }

  const config = resolvePayPalConfig(env);
  let accessToken: string;
  let hasSubscriptionsScope = false;
  try {
    const tokenMeta = await getPayPalAccessTokenWithMeta(config);
    accessToken = tokenMeta.accessToken;
    hasSubscriptionsScope = tokenMeta.hasSubscriptionsScope;
  } catch (err) {
    return {
      environment: config.environment,
      apiBaseUrl: config.apiBaseUrl,
      oauthOk: false,
      hasSubscriptionsScope: false,
      oauthError:
        err instanceof Error ? err.message : "OAuth2 authentication failed.",
      webhookConfigured: Boolean(config.webhookId),
      merchantPlanCount: null,
      merchantPlans: [],
      plans: [],
    };
  }

  const merchantList = await listMerchantPlansSummary(config, accessToken);

  const targets: Array<{ key: "monthly" | "yearly"; planId: string }> = [
    { key: "monthly", planId: config.monthlyPlanId },
    { key: "yearly", planId: config.yearlyPlanId },
  ];

  const results: PayPalPlanDiagnostic[] = [];
  for (const target of targets) {
    const looksLikeProductId = target.planId.startsWith("PROD-");
    const looksLikePlanId = target.planId.startsWith("P-");
    const lookup = await fetchPlanDetailsInternal(
      config,
      accessToken,
      target.planId
    );
    if (!lookup.ok || !lookup.plan) {
      let verdict: PayPalPlanVerdict = "LOOKUP_ERROR";
      let explanation =
        lookup.error?.description ||
        lookup.error?.message ||
        `PayPal plan lookup returned HTTP ${lookup.status}.`;

      if (looksLikeProductId) {
        verdict = "INVALID_PRODUCT_ID";
        explanation =
          "Configured value starts with PROD- (a Product ID, not a Subscription Plan ID starting with P-).";
      } else if (lookup.status === 404) {
        verdict = "WRONG_MERCHANT_OR_ENV_OR_INVALID_ID";
        explanation =
          merchantList.totalCount === 0
            ? `This ${config.environment} merchant REST app currently has 0 billing plans. Create the ${target.key} plan under this exact ${config.environment} Business account and update PAYPAL_PLAN_${target.key.toUpperCase()}_ID.`
            : `Plan ID was not found under this ${config.environment} merchant REST app (${merchantList.totalCount ?? "unknown"} plan(s) exist on this account). Either the Plan ID is from another merchant account/environment (Live vs Sandbox) or contains a typo.`;
      }

      results.push({
        planKey: target.key,
        configured: true,
        planIdHint: maskPlanIdHint(target.planId),
        looksLikePlanId,
        looksLikeProductId,
        exists: false,
        httpStatus: lookup.status,
        status: null,
        isActive: false,
        verdict,
        name: null,
        billingInterval: null,
        priceValue: null,
        currency: null,
        issue: lookup.error?.issue || lookup.error?.name || null,
        debugId: lookup.error?.debugId || null,
        error: explanation,
      });
      continue;
    }

    const regularCycle =
      lookup.plan.billing_cycles?.find((c) => c.tenure_type === "REGULAR") ||
      lookup.plan.billing_cycles?.[0];
    const planStatus = (lookup.plan.status || "").toUpperCase();
    const isActive = planStatus === "ACTIVE";

    results.push({
      planKey: target.key,
      configured: true,
      planIdHint: maskPlanIdHint(target.planId),
      looksLikePlanId,
      looksLikeProductId,
      exists: true,
      httpStatus: lookup.status,
      status: planStatus || null,
      isActive,
      verdict: isActive ? "OK_ACTIVE" : "PLAN_NOT_ACTIVE",
      name: lookup.plan.name || null,
      billingInterval: regularCycle?.frequency
        ? `${regularCycle.frequency.interval_count ?? 1} ${regularCycle.frequency.interval_unit ?? ""}`.trim()
        : null,
      priceValue: regularCycle?.pricing_scheme?.fixed_price?.value || null,
      currency: regularCycle?.pricing_scheme?.fixed_price?.currency_code || null,
      issue: isActive ? null : "PLAN_NOT_ACTIVE",
      debugId: null,
      error: isActive
        ? null
        : `Plan exists in ${config.environment}, but status is ${planStatus || "UNKNOWN"} instead of ACTIVE.`,
    });
  }

  return {
    environment: config.environment,
    apiBaseUrl: config.apiBaseUrl,
    oauthOk: true,
    hasSubscriptionsScope,
    oauthError: null,
    webhookConfigured: Boolean(config.webhookId),
    merchantPlanCount: merchantList.totalCount,
    merchantPlans: merchantList.plans,
    plans: results,
  };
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
    planKey?: "monthly" | "yearly";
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
  const planId = cleanPublicEnvValue(params.planId) || params.planId.trim();
  const planKeyLabel = params.planKey || "unknown";
  const planIdHint = maskPlanIdHint(planId);

  if (planId.startsWith("PROD-")) {
    console.error("[paypal] Refusing subscription create with Product ID", {
      environment: config.environment,
      apiBaseUrl: config.apiBaseUrl,
      planKey: planKeyLabel,
      planIdHint,
    });
    throw new Error(
      `Invalid PayPal ${planKeyLabel} plan ID in ${config.environment}: value starts with "PROD-" (Product ID). Set PAYPAL_PLAN_${planKeyLabel.toUpperCase()}_ID to the Subscription Plan ID starting with "P-".`
    );
  }

  const accessToken = await getPayPalAccessToken(config);

  const payload: Record<string, unknown> = {
    plan_id: planId,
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
    Accept: "application/json",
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
    const parsed = parsePayPalErrorBody(errText);

    // On 404 / INVALID_RESOURCE_ID, run a read-only GET /v1/billing/plans/{planId}
    // to distinguish wrong environment/merchant account vs inactive plan status.
    let planLookupStatus: number | null = null;
    let planStatus: string | null = null;
    let diagnosticHint = "";

    if (
      res.status === 404 ||
      parsed.name === "RESOURCE_NOT_FOUND" ||
      parsed.issue === "INVALID_RESOURCE_ID"
    ) {
      const lookup = await fetchPlanDetailsInternal(
        config,
        accessToken,
        planId
      ).catch(() => null);
      if (lookup) {
        planLookupStatus = lookup.status;
        if (lookup.ok && lookup.plan) {
          planStatus = (lookup.plan.status || "").toUpperCase() || null;
          if (planStatus && planStatus !== "ACTIVE") {
            diagnosticHint = ` Plan exists in ${config.environment} but its status is ${planStatus} (must be ACTIVE).`;
          }
        } else if (lookup.status === 404) {
          diagnosticHint = ` Plan ID was NOT found in ${config.environment} (${config.apiBaseUrl}) for this merchant REST app. Verify that PAYPAL_PLAN_${planKeyLabel.toUpperCase()}_ID is an ACTIVE ${config.environment} Plan ID (starting with "P-") belonging to the exact same ${config.environment} Business account as PAYPAL_CLIENT_ID/PAYPAL_CLIENT_SECRET.`;
        }
      }
    }

    console.error("[paypal] Subscription creation failed", {
      environment: config.environment,
      apiBaseUrl: config.apiBaseUrl,
      planKey: planKeyLabel,
      planIdHint,
      httpStatus: res.status,
      paypalErrorName: parsed.name,
      issue: parsed.issue,
      field: parsed.field,
      debugId: parsed.debugId,
      description: parsed.description || parsed.message,
      planLookupStatus,
      planStatus,
    });

    const summary = [
      `HTTP ${res.status}`,
      parsed.name || null,
      parsed.issue ? `(${parsed.issue})` : null,
      parsed.debugId ? `[debug_id: ${parsed.debugId}]` : null,
    ]
      .filter(Boolean)
      .join(" ");

    throw new Error(
      `PayPal subscription creation failed in ${config.environment} for ${planKeyLabel} plan: ${summary}.${diagnosticHint}`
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
