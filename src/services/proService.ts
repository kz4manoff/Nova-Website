/**
 * Frontend client for NOVA Studio PRO & Admin Studio PRO Management APIs.
 * Every payment verification, cancellation, and membership mutation is performed strictly on the server.
 */

export type StudioProPlanKey = "monthly" | "yearly";

export interface StudioProPlan {
  key: StudioProPlanKey;
  productId: string;
  label: string;
  priceAmount: number;
  currency: "USD";
  intervalLabel: string;
  durationDays: number;
}

export interface PayPalPublicStatus {
  configured: boolean;
  webhookConfigured: boolean;
  environment: "sandbox" | "live";
  monthlyPlanConfigured?: boolean;
  yearlyPlanConfigured?: boolean;
}

export interface SubscriptionState {
  uid: string;
  isPro: boolean;
  plan: StudioProPlanKey | "manual" | "permanent" | "none";
  productId: string | null;
  provider: "none" | "paypal" | "manual";
  paypalSubscriptionId: string | null;
  paypalPlanId: string | null;
  subscriptionStatus:
    | "none"
    | "approval_pending"
    | "active"
    | "cancelled"
    | "suspended"
    | "expired"
    | "payment_failed"
    | "refunded"
    | "revoked";
  cancelAtPeriodEnd: boolean;
  permanent: boolean;
  activatedAtEpochMs: number | null;
  expiresAtEpochMs: number | null;
  nextBillingAtEpochMs: number | null;
  lastVerifiedPaymentAtEpochMs: number | null;
  cancelledAtEpochMs: number | null;
  grantedByAdmin: boolean;
  adminNote: string | null;
  updatedAtEpochMs: number;
}

export interface PaymentRecord {
  id: string;
  uid: string;
  provider: "paypal" | "manual";
  eventType: string;
  paypalSubscriptionId: string | null;
  transactionId: string | null;
  amount: number | null;
  currency: string | null;
  status: string;
  paidAtEpochMs: number;
  note?: string | null;
}

export interface MembershipResponse {
  user: {
    uid: string;
    email: string;
    displayName: string;
    photoUrl: string | null;
  };
  isPro: boolean;
  subscription: SubscriptionState;
  payments: PaymentRecord[];
  plans: StudioProPlan[];
  paypal: PayPalPublicStatus;
}

export interface FirebasePublicWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

export interface FirebasePublicWebStatus {
  configured: boolean;
  hasApiKey: boolean;
  hasAppId: boolean;
  missing: string[];
  projectId: string;
}

export interface ProConfigResponse {
  firebaseProjectId?: string;
  firebaseWebConfig?: FirebasePublicWebConfig | null;
  firebaseWebStatus?: FirebasePublicWebStatus;
  plans: StudioProPlan[];
  paypal: PayPalPublicStatus;
}

export interface AdminUserSummary {
  uid: string;
  email: string;
  displayName: string;
  photoUrl: string | null;
  isPro: boolean;
  plan: string;
  provider: "none" | "paypal" | "manual";
  subscriptionStatus: string;
  expiresAtEpochMs: number | null;
  permanent: boolean;
  paypalSubscriptionId: string | null;
  lastSignInAtEpochMs: number;
  updatedAtEpochMs: number;
}

export interface AdminAuditLog {
  id: string;
  targetUid: string;
  targetEmail: string | null;
  action:
    | "grant_manual"
    | "grant_permanent"
    | "set_expiry"
    | "revoke"
    | "gift_code_create"
    | "gift_code_revoke";
  actor: string;
  actorUid?: string | null;
  previousStatus: string;
  newStatus: string;
  duration?: string | null;
  expiresAtEpochMs: number | null;
  note: string | null;
  createdAtEpochMs: number;
}

export interface AdminUserDetailResponse {
  uid: string;
  profile: {
    email: string;
    displayName: string;
    photoUrl: string | null;
    createdAtEpochMs: number | null;
  } | null;
  isPro: boolean;
  subscription: SubscriptionState;
  payments: PaymentRecord[];
  auditLogs: AdminAuditLog[];
}

export async function fetchProConfig(): Promise<ProConfigResponse> {
  const res = await fetch("/api/pro/config", { cache: "no-store" });
  const data = (await res.json().catch(() => null)) as ProConfigResponse | null;
  if (!res.ok || !data) {
    throw new Error("Unable to load Studio PRO configuration.");
  }
  return data;
}

export async function fetchMyMembership(
  idToken: string
): Promise<MembershipResponse> {
  const res = await fetch("/api/pro/membership", {
    headers: { Authorization: `Bearer ${idToken}` },
    cache: "no-store",
  });
  const data = (await res.json().catch(() => null)) as
    | (MembershipResponse & { error?: string })
    | null;
  if (!res.ok || !data) {
    throw new Error(data?.error || "Unable to verify Studio PRO membership.");
  }
  return data;
}

export async function createPayPalSubscription(
  idToken: string,
  plan: StudioProPlanKey
): Promise<{
  subscriptionId: string;
  status: string;
  approvalUrl: string;
  environment: "sandbox" | "live";
}> {
  const res = await fetch("/api/pro/subscriptions/create", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ plan }),
  });
  const data = (await res.json().catch(() => null)) as {
    subscriptionId?: string;
    status?: string;
    approvalUrl?: string;
    environment?: "sandbox" | "live";
    error?: string;
  } | null;

  if (!res.ok || !data?.approvalUrl || !data.subscriptionId) {
    throw new Error(
      data?.error || "Unable to start PayPal subscription checkout."
    );
  }
  return {
    subscriptionId: data.subscriptionId,
    status: data.status || "APPROVAL_PENDING",
    approvalUrl: data.approvalUrl,
    environment: data.environment || "sandbox",
  };
}

export async function verifyPayPalSubscription(
  idToken: string,
  subscriptionId: string
): Promise<{
  verified: boolean;
  isPro: boolean;
  subscription: SubscriptionState;
  payments: PaymentRecord[];
}> {
  const res = await fetch("/api/pro/subscriptions/verify", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ subscriptionId }),
  });
  const data = (await res.json().catch(() => null)) as {
    verified?: boolean;
    isPro?: boolean;
    subscription?: SubscriptionState;
    payments?: PaymentRecord[];
    error?: string;
  } | null;

  if (!res.ok || !data?.subscription) {
    throw new Error(
      data?.error || "Could not verify PayPal subscription with server."
    );
  }
  return {
    verified: Boolean(data.verified),
    isPro: Boolean(data.isPro),
    subscription: data.subscription,
    payments: data.payments || [],
  };
}

export async function cancelMyPayPalSubscription(
  idToken: string,
  reason?: string
): Promise<{
  cancelled: boolean;
  isPro: boolean;
  subscription: SubscriptionState;
  payments: PaymentRecord[];
}> {
  const res = await fetch("/api/pro/subscriptions/cancel", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ reason }),
  });
  const data = (await res.json().catch(() => null)) as {
    cancelled?: boolean;
    isPro?: boolean;
    subscription?: SubscriptionState;
    payments?: PaymentRecord[];
    error?: string;
  } | null;

  if (!res.ok || !data?.subscription) {
    throw new Error(
      data?.error || "Unable to cancel PayPal subscription right now."
    );
  }
  return {
    cancelled: Boolean(data.cancelled),
    isPro: Boolean(data.isPro),
    subscription: data.subscription,
    payments: data.payments || [],
  };
}

// ---- Admin Studio PRO APIs (/nova-control; HttpOnly session cookie) ----

export async function adminSearchProUsers(query: string): Promise<{
  users: AdminUserSummary[];
  auditLogs: AdminAuditLog[];
  paypalConfig: PayPalPublicStatus & { missing: string[] };
}> {
  const res = await fetch(
    `/api/pro/admin/users?q=${encodeURIComponent(query.trim())}`,
    {
      credentials: "same-origin",
      cache: "no-store",
    }
  );
  const data = (await res.json().catch(() => null)) as {
    users?: AdminUserSummary[];
    auditLogs?: AdminAuditLog[];
    paypalConfig?: PayPalPublicStatus & { missing: string[] };
    error?: string;
  } | null;

  if (!res.ok || !data) {
    throw new Error(data?.error || "Unable to load Studio PRO users.");
  }
  return {
    users: data.users || [],
    auditLogs: data.auditLogs || [],
    paypalConfig: data.paypalConfig || {
      configured: false,
      webhookConfigured: false,
      environment: "sandbox",
      missing: [],
    },
  };
}

export async function adminGetProUserDetail(
  uid: string
): Promise<AdminUserDetailResponse> {
  const res = await fetch(`/api/pro/admin/users/${encodeURIComponent(uid)}`, {
    credentials: "same-origin",
    cache: "no-store",
  });
  const data = (await res.json().catch(() => null)) as
    | (AdminUserDetailResponse & { error?: string })
    | null;
  if (!res.ok || !data) {
    throw new Error(data?.error || "Unable to load user membership details.");
  }
  return data;
}

export type AdminDurationPreset = "7d" | "30d" | "90d" | "365d" | "lifetime";

export async function adminUpdateUserProMembership(payload: {
  uid: string;
  email?: string;
  action: "grant_manual" | "grant_permanent" | "set_expiry" | "revoke";
  duration?: AdminDurationPreset | null;
  expiresAt?: string | null;
  note?: string;
}): Promise<{
  ok: boolean;
  isPro: boolean;
  subscription: SubscriptionState;
  payments: PaymentRecord[];
  auditEntry: AdminAuditLog;
}> {
  const res = await fetch("/api/pro/admin/membership", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => null)) as {
    ok?: boolean;
    isPro?: boolean;
    subscription?: SubscriptionState;
    payments?: PaymentRecord[];
    auditEntry?: AdminAuditLog;
    error?: string;
  } | null;
  if (!res.ok || !data?.ok || !data.subscription || !data.auditEntry) {
    throw new Error(data?.error || "Failed to update user Studio PRO status.");
  }
  return {
    ok: true,
    isPro: Boolean(data.isPro),
    subscription: data.subscription,
    payments: data.payments || [],
    auditEntry: data.auditEntry,
  };
}

export interface PayPalPlanDiagnosticClient {
  planKey: "monthly" | "yearly";
  configured: boolean;
  planIdHint: string;
  looksLikePlanId: boolean;
  looksLikeProductId: boolean;
  exists: boolean;
  httpStatus: number | null;
  status: string | null;
  isActive: boolean;
  verdict:
    | "OK_ACTIVE"
    | "PLAN_NOT_ACTIVE"
    | "INVALID_PRODUCT_ID"
    | "WRONG_MERCHANT_OR_ENV_OR_INVALID_ID"
    | "LOOKUP_ERROR";
  name: string | null;
  billingInterval: string | null;
  priceValue: string | null;
  currency: string | null;
  issue: string | null;
  debugId: string | null;
  error: string | null;
}

export interface PayPalDiagnosticsResponse {
  environment: "sandbox" | "live";
  apiBaseUrl: string;
  oauthOk: boolean;
  hasSubscriptionsScope: boolean;
  oauthError: string | null;
  webhookConfigured: boolean;
  merchantPlanCount: number | null;
  merchantPlans: Array<{
    planIdHint: string;
    name: string | null;
    status: string | null;
  }>;
  plans: PayPalPlanDiagnosticClient[];
}

export async function adminRunPayPalDiagnostics(): Promise<PayPalDiagnosticsResponse> {
  const res = await fetch("/api/pro/admin/paypal-diagnostics", {
    credentials: "same-origin",
    cache: "no-store",
  });
  const data = (await res.json().catch(() => null)) as
    | (PayPalDiagnosticsResponse & { error?: string })
    | null;
  if (!res.ok || !data) {
    throw new Error(data?.error || "Failed to run PayPal Sandbox diagnostics.");
  }
  return data;
}

// ---- Admin Gift Code Manager APIs (/nova-control; HttpOnly session cookie) ----

export type GiftCodeDurationPreset =
  | "24h"
  | "3d"
  | "7d"
  | "14d"
  | "30d"
  | "90d"
  | "180d"
  | "365d"
  | "custom";

export type GiftCodeCustomUnit = "hours" | "days";
export type GiftCodeUsageType = "single" | "multi";
export type GiftCodeStatus = "active" | "expired" | "fully_redeemed" | "revoked";

export interface GiftCodeRecord {
  id: string;
  codeMasked: string;
  codeCopyable: string | null;
  canCopy: boolean;
  durationPreset: GiftCodeDurationPreset;
  durationHours: number;
  durationLabel: string;
  usageType: GiftCodeUsageType;
  maxRedemptions: number;
  usedRedemptions: number;
  assignedUid: string | null;
  assignedEmail: string | null;
  assignedDisplayName: string | null;
  description: string | null;
  status: GiftCodeStatus;
  createdBy: string;
  createdAtEpochMs: number;
  updatedAtEpochMs: number;
  expiresAtEpochMs: number | null;
  lastRedeemedAtEpochMs: number | null;
  revoked: boolean;
  revokedAtEpochMs: number | null;
  revokedBy: string | null;
  revokeReason: string | null;
}

export interface GiftCodeRedemptionRecord {
  id: string;
  codeHash: string;
  codeMasked: string;
  uid: string;
  email: string;
  displayName: string;
  durationHours: number;
  durationLabel: string;
  previousExpiresAtEpochMs: number | null;
  rewardExpiresAtEpochMs: number;
  redeemedAtEpochMs: number;
  status: "redeemed";
  channel: "web" | "android" | "api";
}

export interface GiftCodeStats {
  total: number;
  active: number;
  expired: number;
  fullyRedeemed: number;
  revoked: number;
  totalRedemptions: number;
}

export interface CreateGiftCodePayload {
  mode: "random" | "custom";
  customCode?: string;
  durationPreset: GiftCodeDurationPreset;
  customDurationValue?: number;
  customDurationUnit?: GiftCodeCustomUnit;
  usageType: GiftCodeUsageType;
  maxRedemptions: number;
  expiresAt?: string | null;
  assignedUid?: string | null;
  description?: string;
}

export async function adminListGiftCodes(options?: {
  query?: string;
  status?: GiftCodeStatus | "all";
}): Promise<{
  codes: GiftCodeRecord[];
  stats: GiftCodeStats;
  encryptionConfigured: boolean;
}> {
  const params = new URLSearchParams();
  if (options?.query?.trim()) params.set("q", options.query.trim());
  if (options?.status && options.status !== "all") params.set("status", options.status);
  const qs = params.toString();
  const res = await fetch(`/api/pro/admin/gift-codes${qs ? `?${qs}` : ""}`, {
    credentials: "same-origin",
    cache: "no-store",
  });
  const data = (await res.json().catch(() => null)) as {
    codes?: GiftCodeRecord[];
    stats?: GiftCodeStats;
    encryptionConfigured?: boolean;
    error?: string;
  } | null;
  if (!res.ok || !data) {
    throw new Error(data?.error || "Unable to load gift codes.");
  }
  return {
    codes: data.codes || [],
    stats: data.stats || {
      total: 0,
      active: 0,
      expired: 0,
      fullyRedeemed: 0,
      revoked: 0,
      totalRedemptions: 0,
    },
    encryptionConfigured: Boolean(data.encryptionConfigured),
  };
}

export async function adminCreateGiftCode(payload: CreateGiftCodePayload): Promise<{
  ok: boolean;
  giftCode: GiftCodeRecord;
  plainCode: string;
  encryptedCopyStored: boolean;
}> {
  const res = await fetch("/api/pro/admin/gift-codes", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => null)) as {
    ok?: boolean;
    giftCode?: GiftCodeRecord;
    plainCode?: string;
    encryptedCopyStored?: boolean;
    error?: string;
  } | null;
  if (!res.ok || !data?.ok || !data.giftCode || !data.plainCode) {
    throw new Error(data?.error || "Failed to create gift code.");
  }
  return {
    ok: true,
    giftCode: data.giftCode,
    plainCode: data.plainCode,
    encryptedCopyStored: Boolean(data.encryptedCopyStored),
  };
}

export async function adminGetGiftCodeDetail(id: string): Promise<{
  giftCode: GiftCodeRecord;
  redemptions: GiftCodeRedemptionRecord[];
}> {
  const res = await fetch(`/api/pro/admin/gift-codes/${encodeURIComponent(id)}`, {
    credentials: "same-origin",
    cache: "no-store",
  });
  const data = (await res.json().catch(() => null)) as {
    giftCode?: GiftCodeRecord;
    redemptions?: GiftCodeRedemptionRecord[];
    error?: string;
  } | null;
  if (!res.ok || !data?.giftCode) {
    throw new Error(data?.error || "Unable to load gift code details.");
  }
  return {
    giftCode: data.giftCode,
    redemptions: data.redemptions || [],
  };
}

export async function adminRevokeGiftCode(
  id: string,
  reason?: string
): Promise<{ ok: boolean; giftCode: GiftCodeRecord }> {
  const res = await fetch(`/api/pro/admin/gift-codes/${encodeURIComponent(id)}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "revoke", reason: reason?.trim() || undefined }),
  });
  const data = (await res.json().catch(() => null)) as {
    ok?: boolean;
    giftCode?: GiftCodeRecord;
    error?: string;
  } | null;
  if (!res.ok || !data?.ok || !data.giftCode) {
    throw new Error(data?.error || "Failed to revoke gift code.");
  }
  return { ok: true, giftCode: data.giftCode };
}

export interface RedeemGiftCodeResult {
  ok: true;
  redeemed: true;
  isPro: true;
  codeMasked: string;
  durationLabel: string;
  durationHours: number;
  rewardExpiresAtEpochMs: number;
  expiresAtEpochMs: number;
  redeemedAtEpochMs: number;
  message: string;
  subscription: SubscriptionState;
  paymentsEntry?: PaymentRecord;
}

export async function redeemGiftCode(
  idToken: string,
  code: string,
  channel: "web" | "android" | "api" = "web"
): Promise<RedeemGiftCodeResult> {
  const res = await fetch("/api/pro/gift-codes/redeem", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ code, channel }),
  });

  const data = (await res.json().catch(() => null)) as
    | (Partial<RedeemGiftCodeResult> & {
        ok?: boolean;
        error?: string;
        message?: string;
        code?: string;
      })
    | null;

  if (!res.ok || !data?.ok || !data.subscription) {
    const err = new Error(
      data?.error || data?.message || "This gift code could not be redeemed."
    ) as Error & { code?: string; status?: number };
    err.code = data?.code;
    err.status = res.status;
    throw err;
  }

  return data as RedeemGiftCodeResult;
}

// ---- 7-Day Free Studio PRO Trial (Christmas Special Edition) ----

export interface TrialEligibility {
  eligible: boolean;
  alreadyClaimed: boolean;
  reason:
    | "ALREADY_CLAIMED"
    | "ALREADY_PRO"
    | "ALREADY_PERMANENT"
    | "PAYPAL_SUBSCRIPTION_ACTIVE"
    | null;
  claimedAtEpochMs: number | null;
  trialExpiresAtEpochMs: number | null;
  durationDays: number;
  campaign: string;
}

export async function fetchTrialEligibility(
  idToken: string
): Promise<TrialEligibility> {
  const res = await fetch("/api/pro/trial", {
    headers: { Authorization: `Bearer ${idToken}` },
    cache: "no-store",
  });
  const data = (await res.json().catch(() => null)) as
    | (TrialEligibility & { error?: string })
    | null;
  if (!res.ok || !data) {
    throw new Error(data?.error || "Unable to verify free trial eligibility.");
  }
  return data;
}

export async function claimChristmasTrial(idToken: string): Promise<{
  ok: true;
  claimed: true;
  isPro: true;
  durationDays: number;
  claimedAtEpochMs: number;
  expiresAtEpochMs: number;
  subscription: SubscriptionState;
  paymentsEntry: PaymentRecord;
}> {
  const res = await fetch("/api/pro/trial", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ channel: "web" }),
  });
  const data = (await res.json().catch(() => null)) as {
    ok?: boolean;
    claimed?: boolean;
    isPro?: boolean;
    durationDays?: number;
    claimedAtEpochMs?: number;
    expiresAtEpochMs?: number;
    subscription?: SubscriptionState;
    paymentsEntry?: PaymentRecord;
    error?: string;
    code?: string;
  } | null;

  if (!res.ok || !data?.ok || !data.subscription) {
    const err = new Error(
      data?.error || "Could not claim your 7-day Christmas gift."
    ) as Error & { code?: string };
    err.code = data?.code;
    throw err;
  }

  return {
    ok: true,
    claimed: true,
    isPro: true,
    durationDays: data.durationDays ?? 7,
    claimedAtEpochMs: data.claimedAtEpochMs ?? Date.now(),
    expiresAtEpochMs: data.expiresAtEpochMs ?? Date.now() + 7 * 86_400_000,
    subscription: data.subscription,
    paymentsEntry: data.paymentsEntry as PaymentRecord,
  };
}


