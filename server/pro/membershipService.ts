/**
 * Server-only NOVA MUSIC Studio PRO membership, entitlement, PayPal lifecycle,
 * and Admin management service.
 *
 * Aligns 100% with the Android app (kz4manoff/Nova-Music) Firestore schema:
 *   - users/{uid}/private/profile
 *   - users/{uid}/private/entitlement  (server-write-only; read-only for owning user)
 *   - users/{uid}/private/subscription (rich billing metadata, PayPal IDs, history state)
 *   - users/{uid}/private/payments/items/{paymentId}
 *   - paypal_subscriptions/{subscriptionId} (server-only index -> Firebase UID)
 *   - paypal_webhook_events/{eventId} (server-only idempotency ledger)
 *   - nova_users/{uid} (server-only searchable directory for /nova-control admin)
 *   - admin_audit_logs/{logId} (server-only immutable log of admin PRO changes)
 */
import { verifySessionFromRequest } from "../broadcast/cryptoAuth";
import {
  extractBearerToken,
  isValidFirebaseUid,
  verifyFirebaseIdToken,
  type VerifiedFirebaseUser,
} from "../firebase/authVerify";
import {
  firestoreCreateIfAbsent,
  firestoreGetDoc,
  firestoreListCollection,
  firestorePatchDoc,
  firestoreSetDoc,
} from "../firebase/firestoreRest";
import {
  getPayPalSubscription,
  inspectPayPalConfig,
  type PayPalSubscriptionDetails,
} from "../paypal/paypalClient";
import { resolveProEnvVar, type ProEnv } from "./env";

export type StudioProPlanKey = "monthly" | "yearly";
export type MembershipProvider = "none" | "paypal" | "manual";

export interface StudioProPlanSpec {
  key: StudioProPlanKey;
  productId: string;
  label: string;
  priceAmount: number;
  currency: "USD";
  intervalLabel: string;
  durationDays: number;
}

export const STUDIO_PRO_PLANS: Record<StudioProPlanKey, StudioProPlanSpec> = {
  monthly: {
    key: "monthly",
    productId: "studio_pro_monthly",
    label: "Studio PRO Monthly",
    priceAmount: 5,
    currency: "USD",
    intervalLabel: "month",
    durationDays: 31,
  },
  yearly: {
    key: "yearly",
    productId: "studio_pro_yearly",
    label: "Studio PRO Yearly",
    priceAmount: 69,
    currency: "USD",
    intervalLabel: "year",
    durationDays: 366,
  },
};

export interface AndroidEntitlementDoc {
  uid: string;
  tier: "FREE" | "PREMIUM";
  status: "none" | "active" | "trialing" | "grace" | "expired" | "revoked";
  productId?: string;
  expiresAtEpochMs?: number;
  verifiedAtEpochMs: number;
  source: "none" | "play_billing_server" | "stripe_server" | "paypal_server" | "admin_grant";
  serverVerified: boolean;
}

export interface SubscriptionRecordDoc {
  uid: string;
  isPro: boolean;
  plan: StudioProPlanKey | "manual" | "permanent" | "none";
  productId: string | null;
  provider: MembershipProvider;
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

export interface PaymentHistoryRecord {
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

export interface AdminAuditLogRecord {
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

export interface UserDirectoryRecord {
  uid: string;
  email: string;
  displayName: string;
  photoUrl: string | null;
  isPro: boolean;
  plan: string;
  provider: MembershipProvider;
  subscriptionStatus: string;
  expiresAtEpochMs: number | null;
  permanent: boolean;
  paypalSubscriptionId: string | null;
  lastSignInAtEpochMs: number;
  updatedAtEpochMs: number;
}

export function buildEmptySubscription(uid: string): SubscriptionRecordDoc {
  return {
    uid,
    isPro: false,
    plan: "none",
    productId: null,
    provider: "none",
    paypalSubscriptionId: null,
    paypalPlanId: null,
    subscriptionStatus: "none",
    cancelAtPeriodEnd: false,
    permanent: false,
    activatedAtEpochMs: null,
    expiresAtEpochMs: null,
    nextBillingAtEpochMs: null,
    lastVerifiedPaymentAtEpochMs: null,
    cancelledAtEpochMs: null,
    grantedByAdmin: false,
    adminNote: null,
    updatedAtEpochMs: Date.now(),
  };
}

export function resolvePlanFromPayPalPlanId(
  env: ProEnv | undefined,
  planId: string | undefined
): StudioProPlanSpec | null {
  if (!planId) return null;
  const cleanedIncoming = planId.trim();
  const cleanEnv = (v: string | null) =>
    v ? v.trim().replace(/^["']|["']$/g, "").trim() : null;
  const monthlyId = cleanEnv(resolveProEnvVar(env, "PAYPAL_PLAN_MONTHLY_ID"));
  const yearlyId = cleanEnv(resolveProEnvVar(env, "PAYPAL_PLAN_YEARLY_ID"));
  if (monthlyId && cleanedIncoming === monthlyId) return STUDIO_PRO_PLANS.monthly;
  if (yearlyId && cleanedIncoming === yearlyId) return STUDIO_PRO_PLANS.yearly;
  return null;
}

function parseIsoEpochMs(iso: string | undefined | null): number | null {
  if (!iso || typeof iso !== "string") return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

export function sanitizeId(input: string): string {
  return input.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120);
}

/**
 * Canonical Firestore collection & document paths for payment/grant/trial history.
 * Uses 6 alternating segments (users / {uid} / private / payments / items / {paymentId})
 * matching the existing `users/{uid}/private/playlists/items/{playlistId}` architecture
 * in firestore.rules.
 */
export function getUserPaymentsCollectionPath(uid: string): string {
  return `users/${uid}/private/payments/items`;
}

export function getUserPaymentDocPath(uid: string, paymentId: string): string {
  return `${getUserPaymentsCollectionPath(uid)}/${sanitizeId(paymentId)}`;
}

/**
 * Normalizes membership state for expiration so neither website nor Android
 * ever treats an expired subscription as active PRO.
 */
export function evaluateEffectiveMembership(
  sub: SubscriptionRecordDoc | null,
  entitlement: AndroidEntitlementDoc | null,
  nowMs = Date.now()
): { isPro: boolean; effectiveStatus: SubscriptionRecordDoc["subscriptionStatus"] } {
  if (sub) {
    if (sub.permanent && sub.subscriptionStatus !== "revoked" && sub.isPro) {
      return { isPro: true, effectiveStatus: "active" };
    }
    const expired =
      typeof sub.expiresAtEpochMs === "number" &&
      sub.expiresAtEpochMs > 0 &&
      nowMs > sub.expiresAtEpochMs;

    if (
      sub.subscriptionStatus === "revoked" ||
      sub.subscriptionStatus === "refunded" ||
      sub.subscriptionStatus === "suspended" ||
      sub.subscriptionStatus === "approval_pending" ||
      sub.subscriptionStatus === "none"
    ) {
      return { isPro: false, effectiveStatus: sub.subscriptionStatus };
    }

    if (sub.subscriptionStatus === "expired" || (expired && sub.isPro)) {
      return { isPro: false, effectiveStatus: "expired" };
    }

    if (sub.subscriptionStatus === "payment_failed") {
      return { isPro: false, effectiveStatus: "payment_failed" };
    }

    if (sub.subscriptionStatus === "cancelled") {
      // If user cancelled during an active paid period, keep PRO until period end
      if (sub.expiresAtEpochMs && sub.expiresAtEpochMs > nowMs && sub.isPro) {
        return { isPro: true, effectiveStatus: "cancelled" };
      }
      return { isPro: false, effectiveStatus: "cancelled" };
    }

    return {
      isPro: Boolean(sub.isPro),
      effectiveStatus: sub.isPro ? "active" : sub.subscriptionStatus,
    };
  }

  // Fallback for accounts that already have an Android entitlement doc written earlier
  if (entitlement && entitlement.serverVerified && entitlement.tier === "PREMIUM") {
    const exp = entitlement.expiresAtEpochMs;
    if (exp && exp > 0 && nowMs > exp) {
      return { isPro: false, effectiveStatus: "expired" };
    }
    if (["active", "trialing", "grace"].includes(entitlement.status)) {
      return { isPro: true, effectiveStatus: "active" };
    }
  }

  return { isPro: false, effectiveStatus: "none" };
}

/**
 * Syncs a Google-authenticated user's profile and searchable directory entry.
 * Never overwrites PRO entitlements or subscription fields.
 */
export async function syncUserProfileOnAuth(
  env: ProEnv | undefined,
  user: VerifiedFirebaseUser
): Promise<void> {
  const now = Date.now();
  const existingProfile = await firestoreGetDoc<Record<string, unknown>>(
    env,
    `users/${user.uid}/private/profile`
  ).catch(() => null);

  await firestoreSetDoc(env, `users/${user.uid}/private/profile`, {
    uid: user.uid,
    displayName:
      user.name ||
      (typeof existingProfile?.displayName === "string"
        ? existingProfile.displayName
        : user.email.split("@")[0] || "NOVA Listener"),
    email: user.email,
    photoUrl:
      user.picture ??
      (typeof existingProfile?.photoUrl === "string" ? existingProfile.photoUrl : ""),
    createdAtEpochMs:
      typeof existingProfile?.createdAtEpochMs === "number"
        ? existingProfile.createdAtEpochMs
        : now,
    updatedAtEpochMs: now,
  });

  const existingDir = await firestoreGetDoc<UserDirectoryRecord>(
    env,
    `nova_users/${user.uid}`
  ).catch(() => null);

  await firestoreSetDoc(env, `nova_users/${user.uid}`, {
    uid: user.uid,
    email: user.email,
    displayName: user.name || existingDir?.displayName || user.email.split("@")[0] || "NOVA Listener",
    photoUrl: user.picture ?? existingDir?.photoUrl ?? null,
    isPro: existingDir?.isPro ?? false,
    plan: existingDir?.plan ?? "none",
    provider: existingDir?.provider ?? "none",
    subscriptionStatus: existingDir?.subscriptionStatus ?? "none",
    expiresAtEpochMs: existingDir?.expiresAtEpochMs ?? null,
    permanent: existingDir?.permanent ?? false,
    paypalSubscriptionId: existingDir?.paypalSubscriptionId ?? null,
    lastSignInAtEpochMs: now,
    updatedAtEpochMs: now,
  });
}

async function updateDirectorySummary(
  env: ProEnv | undefined,
  uid: string,
  sub: SubscriptionRecordDoc,
  fallbackProfile?: { email?: string; displayName?: string; photoUrl?: string | null }
): Promise<void> {
  const existingDir = await firestoreGetDoc<UserDirectoryRecord>(
    env,
    `nova_users/${uid}`
  ).catch(() => null);

  const profile =
    !existingDir?.email && !fallbackProfile?.email
      ? await firestoreGetDoc<{ email?: string; displayName?: string; photoUrl?: string }>(
          env,
          `users/${uid}/private/profile`
        ).catch(() => null)
      : null;

  const { isPro, effectiveStatus } = evaluateEffectiveMembership(sub, null);

  await firestoreSetDoc(env, `nova_users/${uid}`, {
    uid,
    email: (fallbackProfile?.email || existingDir?.email || profile?.email || "").toLowerCase(),
    displayName:
      fallbackProfile?.displayName ||
      existingDir?.displayName ||
      profile?.displayName ||
      "NOVA Listener",
    photoUrl: fallbackProfile?.photoUrl ?? existingDir?.photoUrl ?? profile?.photoUrl ?? null,
    isPro,
    plan: sub.plan,
    provider: sub.provider,
    subscriptionStatus: effectiveStatus,
    expiresAtEpochMs: sub.expiresAtEpochMs,
    permanent: sub.permanent,
    paypalSubscriptionId: sub.paypalSubscriptionId,
    lastSignInAtEpochMs: existingDir?.lastSignInAtEpochMs ?? sub.updatedAtEpochMs,
    updatedAtEpochMs: sub.updatedAtEpochMs,
  });
}

/**
 * Persists BOTH the richer subscription record and the Android-compatible
 * read-only entitlement document (`users/{uid}/private/entitlement`).
 */
export async function persistMembershipAndEntitlement(
  env: ProEnv | undefined,
  uid: string,
  sub: SubscriptionRecordDoc,
  entitlementSource: AndroidEntitlementDoc["source"],
  fallbackProfile?: { email?: string; displayName?: string; photoUrl?: string | null }
): Promise<void> {
  const now = Date.now();
  sub.updatedAtEpochMs = now;
  const { isPro, effectiveStatus } = evaluateEffectiveMembership(sub, null, now);

  let entitlementStatus: AndroidEntitlementDoc["status"] = "none";
  if (isPro) {
    entitlementStatus = "active";
  } else if (effectiveStatus === "expired") {
    entitlementStatus = "expired";
  } else if (
    effectiveStatus === "revoked" ||
    effectiveStatus === "refunded" ||
    effectiveStatus === "cancelled" ||
    effectiveStatus === "suspended"
  ) {
    entitlementStatus = "revoked";
  } else if (effectiveStatus === "payment_failed") {
    entitlementStatus = "grace";
  }

  const entitlementDoc: AndroidEntitlementDoc = {
    uid,
    tier: isPro ? "PREMIUM" : "FREE",
    status: entitlementStatus,
    ...(sub.productId ? { productId: sub.productId } : {}),
    ...(sub.expiresAtEpochMs && !sub.permanent
      ? { expiresAtEpochMs: Math.round(sub.expiresAtEpochMs) }
      : {}),
    verifiedAtEpochMs: now,
    source: isPro ? entitlementSource : sub.provider === "manual" ? "admin_grant" : sub.provider === "paypal" ? "paypal_server" : "none",
    serverVerified: true,
  };

  await Promise.all([
    firestoreSetDoc(env, `users/${uid}/private/subscription`, {
      ...sub,
      isPro,
    }),
    firestoreSetDoc(
      env,
      `users/${uid}/private/entitlement`,
      entitlementDoc as unknown as Record<string, unknown>
    ),
    updateDirectorySummary(env, uid, sub, fallbackProfile),
  ]);
}

export async function recordPaymentHistory(
  env: ProEnv | undefined,
  uid: string,
  record: PaymentHistoryRecord
): Promise<void> {
  await firestoreSetDoc(
    env,
    getUserPaymentDocPath(uid, record.id),
    record as unknown as Record<string, unknown>
  );
}

/**
 * Fetches complete server-verified membership view for a user (used by both
 * user `/api/pro/membership` and admin `/api/pro/admin/users/:uid`).
 */
export async function getUserMembershipSnapshot(
  env: ProEnv | undefined,
  uid: string
): Promise<{
  uid: string;
  isPro: boolean;
  entitlement: AndroidEntitlementDoc | null;
  subscription: SubscriptionRecordDoc;
  payments: PaymentHistoryRecord[];
  paypalConfig: ReturnType<typeof inspectPayPalConfig>;
}> {
  const [rawSub, rawEnt, rawPayments] = await Promise.all([
    firestoreGetDoc<SubscriptionRecordDoc>(env, `users/${uid}/private/subscription`),
    firestoreGetDoc<AndroidEntitlementDoc>(env, `users/${uid}/private/entitlement`),
    firestoreListCollection<PaymentHistoryRecord>(
      env,
      getUserPaymentsCollectionPath(uid),
      { pageSize: 25 }
    ).catch(() => []),
  ]);

  const baseSub: SubscriptionRecordDoc = rawSub
    ? { ...buildEmptySubscription(uid), ...rawSub, uid }
    : buildEmptySubscription(uid);

  // Hydrate from Android entitlement if user already had PRO granted via Android/admin
  if (!rawSub && rawEnt) {
    const evalEnt = evaluateEffectiveMembership(null, rawEnt);
    baseSub.isPro = evalEnt.isPro;
    baseSub.subscriptionStatus = evalEnt.effectiveStatus;
    baseSub.provider =
      rawEnt.source === "admin_grant"
        ? "manual"
        : rawEnt.source === "paypal_server"
        ? "paypal"
        : "none";
    baseSub.productId = rawEnt.productId ?? null;
    baseSub.plan =
      rawEnt.productId === "studio_pro_monthly"
        ? "monthly"
        : rawEnt.productId === "studio_pro_yearly"
        ? "yearly"
        : rawEnt.productId === "studio_pro_permanent"
        ? "permanent"
        : rawEnt.source === "admin_grant"
        ? "manual"
        : "none";
    baseSub.expiresAtEpochMs = rawEnt.expiresAtEpochMs ?? null;
    baseSub.permanent = evalEnt.isPro && !rawEnt.expiresAtEpochMs;
    baseSub.grantedByAdmin = rawEnt.source === "admin_grant";
    baseSub.updatedAtEpochMs = rawEnt.verifiedAtEpochMs;
  }

  const { isPro, effectiveStatus } = evaluateEffectiveMembership(baseSub, rawEnt);
  const effectiveSub: SubscriptionRecordDoc = {
    ...baseSub,
    isPro,
    subscriptionStatus: effectiveStatus,
  };

  const payments = rawPayments
    .map((p) => {
      const { _id, ...rest } = p as PaymentHistoryRecord & { _id?: string };
      return { ...rest, id: rest.id || _id || "" };
    })
    .sort((a, b) => (b.paidAtEpochMs || 0) - (a.paidAtEpochMs || 0));

  return {
    uid,
    isPro,
    entitlement: rawEnt ? ({ ...rawEnt, _id: undefined } as AndroidEntitlementDoc) : null,
    subscription: effectiveSub,
    payments,
    paypalConfig: inspectPayPalConfig(env),
  };
}

/**
 * Reconciles a verified PayPal subscription payload directly from PayPal's REST API
 * into Firestore membership + Android entitlement.
 */
export async function applyVerifiedPayPalSubscription(
  env: ProEnv | undefined,
  params: {
    uid: string;
    paypalSubscription: PayPalSubscriptionDetails;
    eventType?: string;
    eventId?: string;
    saleId?: string | null;
    saleAmount?: number | null;
    saleCurrency?: string | null;
    paidAtEpochMs?: number | null;
  }
): Promise<SubscriptionRecordDoc> {
  const { uid, paypalSubscription } = params;
  const now = Date.now();
  const existing =
    (await firestoreGetDoc<SubscriptionRecordDoc>(
      env,
      `users/${uid}/private/subscription`
    )) || buildEmptySubscription(uid);

  const planSpec = resolvePlanFromPayPalPlanId(env, paypalSubscription.plan_id);
  const ppStatus = (paypalSubscription.status || "").toUpperCase();
  const nextBillingMs = parseIsoEpochMs(
    paypalSubscription.billing_info?.next_billing_time
  );
  const lastPaymentMs =
    params.paidAtEpochMs ??
    parseIsoEpochMs(paypalSubscription.billing_info?.last_payment?.time);
  const startMs = parseIsoEpochMs(paypalSubscription.start_time);
  const finalPaymentMs = parseIsoEpochMs(
    paypalSubscription.billing_info?.final_payment_time
  );

  // Derive expiration / next billing date safely
  let expiresAtEpochMs = existing.expiresAtEpochMs;
  if (nextBillingMs) {
    expiresAtEpochMs = nextBillingMs;
  } else if (finalPaymentMs && planSpec) {
    expiresAtEpochMs = finalPaymentMs + planSpec.durationDays * 86_400_000;
  } else if (ppStatus === "ACTIVE" && !expiresAtEpochMs && planSpec) {
    expiresAtEpochMs = (lastPaymentMs ?? startMs ?? now) + planSpec.durationDays * 86_400_000;
  }

  let nextSubStatus: SubscriptionRecordDoc["subscriptionStatus"] = existing.subscriptionStatus;
  let isPro = existing.isPro;
  let cancelAtPeriodEnd = existing.cancelAtPeriodEnd;
  let cancelledAtEpochMs = existing.cancelledAtEpochMs;

  const isRefundEvent =
    params.eventType === "PAYMENT.SALE.REFUNDED" ||
    params.eventType === "PAYMENT.SALE.REVERSED";

  if (isRefundEvent) {
    nextSubStatus = "refunded";
    isPro = false;
    cancelAtPeriodEnd = true;
    cancelledAtEpochMs = cancelledAtEpochMs ?? now;
  } else if (params.eventType === "BILLING.SUBSCRIPTION.PAYMENT.FAILED") {
    nextSubStatus = "payment_failed";
    isPro = false;
  } else if (
    ppStatus === "ACTIVE" ||
    params.eventType === "BILLING.SUBSCRIPTION.RE-ACTIVATED"
  ) {
    nextSubStatus = "active";
    isPro = true;
    cancelAtPeriodEnd = false;
    cancelledAtEpochMs = null;
  } else if (ppStatus === "APPROVAL_PENDING" || ppStatus === "APPROVED") {
    nextSubStatus = "approval_pending";
    if (existing.provider !== "manual") isPro = false;
  } else if (ppStatus === "CANCELLED") {
    nextSubStatus = "cancelled";
    cancelAtPeriodEnd = true;
    cancelledAtEpochMs = cancelledAtEpochMs ?? now;
    // Preserve paid access through the already-paid billing period end if still in the future
    isPro = Boolean(expiresAtEpochMs && expiresAtEpochMs > now);
  } else if (ppStatus === "SUSPENDED") {
    nextSubStatus = "suspended";
    isPro = false;
  } else if (ppStatus === "EXPIRED") {
    nextSubStatus = "expired";
    isPro = false;
  }

  // Never downgrade an active manual permanent admin grant because of an old PayPal event
  if (existing.provider === "manual" && existing.permanent && existing.isPro && !isPro) {
    return existing;
  }

  const updated: SubscriptionRecordDoc = {
    uid,
    isPro,
    plan: planSpec?.key ?? (existing.plan !== "none" ? existing.plan : "monthly"),
    productId: planSpec?.productId ?? existing.productId ?? "studio_pro_monthly",
    provider: "paypal",
    paypalSubscriptionId: paypalSubscription.id,
    paypalPlanId: paypalSubscription.plan_id ?? existing.paypalPlanId,
    subscriptionStatus: nextSubStatus,
    cancelAtPeriodEnd,
    permanent: false,
    activatedAtEpochMs:
      existing.activatedAtEpochMs ?? (isPro ? startMs ?? now : null),
    expiresAtEpochMs,
    nextBillingAtEpochMs: nextBillingMs ?? (ppStatus === "ACTIVE" ? expiresAtEpochMs : null),
    lastVerifiedPaymentAtEpochMs:
      lastPaymentMs ?? existing.lastVerifiedPaymentAtEpochMs,
    cancelledAtEpochMs,
    grantedByAdmin: false,
    adminNote: null,
    updatedAtEpochMs: now,
  };

  await persistMembershipAndEntitlement(env, uid, updated, "paypal_server");

  // Keep PayPal subscription -> UID index fresh
  await firestoreSetDoc(env, `paypal_subscriptions/${sanitizeId(paypalSubscription.id)}`, {
    subscriptionId: paypalSubscription.id,
    uid,
    plan: updated.plan,
    planId: updated.paypalPlanId,
    status: updated.subscriptionStatus,
    paypalStatus: ppStatus,
    updatedAtEpochMs: now,
  });

  // Record payment history when a verified sale/payment occurred
  const amountVal =
    params.saleAmount ??
    (paypalSubscription.billing_info?.last_payment?.amount?.value
      ? Number(paypalSubscription.billing_info.last_payment.amount.value)
      : null);
  const currencyVal =
    params.saleCurrency ??
    paypalSubscription.billing_info?.last_payment?.amount?.currency_code ??
    "USD";

  if (
    params.eventType === "PAYMENT.SALE.COMPLETED" ||
    params.eventType === "PAYMENT.SALE.REFUNDED" ||
    params.eventType === "PAYMENT.SALE.REVERSED" ||
    params.eventType === "BILLING.SUBSCRIPTION.ACTIVATED" ||
    params.eventType === "BILLING.SUBSCRIPTION.RENEWED" ||
    params.eventType === "BILLING.SUBSCRIPTION.PAYMENT.FAILED"
  ) {
    const paymentId = sanitizeId(
      isRefundEvent
        ? `refund_${params.saleId || params.eventId || now}`
        : params.saleId || params.eventId || `${paypalSubscription.id}_${now}`
    );
    await recordPaymentHistory(env, uid, {
      id: paymentId,
      uid,
      provider: "paypal",
      eventType: params.eventType,
      paypalSubscriptionId: paypalSubscription.id,
      transactionId: params.saleId ?? null,
      amount: Number.isFinite(amountVal) ? amountVal : null,
      currency: currencyVal,
      status:
        params.eventType === "BILLING.SUBSCRIPTION.PAYMENT.FAILED"
          ? "failed"
          : params.eventType === "PAYMENT.SALE.REFUNDED"
          ? "refunded"
          : params.eventType === "PAYMENT.SALE.REVERSED"
          ? "reversed"
          : "completed",
      paidAtEpochMs: params.paidAtEpochMs ?? lastPaymentMs ?? now,
    });

    // Save saleId -> (uid, subscriptionId) index so future refund webhooks resolve even without billing_agreement_id
    if (params.eventType === "PAYMENT.SALE.COMPLETED" && params.saleId) {
      await firestoreSetDoc(env, `paypal_sales/${sanitizeId(params.saleId)}`, {
        saleId: params.saleId,
        uid,
        subscriptionId: paypalSubscription.id,
        amount: Number.isFinite(amountVal) ? amountVal : null,
        currency: currencyVal,
        createdAtEpochMs: now,
      });
    }
  }

  return updated;
}

/**
 * Resolves Firebase UID & PayPal subscription ID from a previously recorded sale ID
 * (used when PayPal refund/reversal webhooks omit billing_agreement_id).
 */
export async function resolveSaleForRefundWebhook(
  env: ProEnv | undefined,
  saleId: string | null
): Promise<{ uid: string; subscriptionId: string } | null> {
  if (!saleId) return null;
  const saleDoc = await firestoreGetDoc<{ uid?: string; subscriptionId?: string }>(
    env,
    `paypal_sales/${sanitizeId(saleId)}`
  ).catch(() => null);
  if (saleDoc?.uid && saleDoc.subscriptionId && isValidFirebaseUid(saleDoc.uid)) {
    return { uid: saleDoc.uid, subscriptionId: saleDoc.subscriptionId };
  }
  return null;
}

/**
 * Verifies a PayPal subscription by fetching it directly from PayPal's API.
 * Strictly checks ownership (`custom_id === uid` OR server-side `paypal_subscriptions` index).
 */
export async function verifyAndSyncPayPalSubscriptionForUser(
  env: ProEnv | undefined,
  uid: string,
  subscriptionId: string,
  userEmail?: string
): Promise<SubscriptionRecordDoc> {
  const indexDoc = await firestoreGetDoc<{ uid?: string }>(
    env,
    `paypal_subscriptions/${sanitizeId(subscriptionId)}`
  ).catch(() => null);

  if (indexDoc?.uid && indexDoc.uid !== uid) {
    throw new Error("This PayPal subscription belongs to a different account.");
  }

  const ppSub = await getPayPalSubscription(env, subscriptionId);
  if (ppSub.custom_id && ppSub.custom_id !== uid) {
    throw new Error("PayPal subscription account verification mismatch.");
  }
  if (!indexDoc?.uid && !ppSub.custom_id) {
    throw new Error(
      "Could not verify ownership of this PayPal subscription for your account."
    );
  }

  const planSpec = resolvePlanFromPayPalPlanId(env, ppSub.plan_id);
  if (!planSpec) {
    throw new Error(
      "PayPal subscription plan ID does not match a configured NOVA Studio PRO plan."
    );
  }

  const updated = await applyVerifiedPayPalSubscription(env, {
    uid,
    paypalSubscription: ppSub,
    eventType:
      ppSub.status?.toUpperCase() === "ACTIVE"
        ? "BILLING.SUBSCRIPTION.ACTIVATED"
        : undefined,
  });

  if (userEmail) {
    await updateDirectorySummary(env, uid, updated, { email: userEmail });
  }
  return updated;
}

/**
 * Handles idempotent PayPal webhook event tracking.
 * Returns `false` if this event ID was already processed.
 */
export async function claimWebhookEvent(
  env: ProEnv | undefined,
  eventId: string,
  eventType: string
): Promise<boolean> {
  const safeId = sanitizeId(eventId);
  return firestoreCreateIfAbsent(env, "paypal_webhook_events", safeId, {
    eventId,
    eventType,
    receivedAtEpochMs: Date.now(),
  });
}

export async function markWebhookEventProcessed(
  env: ProEnv | undefined,
  eventId: string,
  outcome: { status: string; uid?: string | null; note?: string }
): Promise<void> {
  await firestorePatchDoc(env, `paypal_webhook_events/${sanitizeId(eventId)}`, {
    status: outcome.status,
    uid: outcome.uid ?? null,
    note: outcome.note ?? null,
    processedAtEpochMs: Date.now(),
  }).catch(() => undefined);
}

/**
 * Resolves the Firebase UID associated with a PayPal webhook event.
 */
export async function resolveUidForWebhook(
  env: ProEnv | undefined,
  subscriptionId: string | null,
  customId: string | null
): Promise<string | null> {
  if (subscriptionId) {
    const indexDoc = await firestoreGetDoc<{ uid?: string }>(
      env,
      `paypal_subscriptions/${sanitizeId(subscriptionId)}`
    ).catch(() => null);
    if (indexDoc?.uid && isValidFirebaseUid(indexDoc.uid)) {
      return indexDoc.uid;
    }
  }
  if (customId && isValidFirebaseUid(customId)) {
    return customId;
  }
  return null;
}

/**
 * Server-side admin authorization check: accepts either the existing verified
 * /nova-control HMAC HttpOnly session cookie OR an allowlisted Firebase Admin UID
 * (`admins/{uid}` doc or `NOVA_ADMIN_UIDS` env var).
 */
export async function requireAdminAccess(
  request: Request,
  env: ProEnv
): Promise<
  | { ok: true; actor: string; actorUid: string }
  | { ok: false; status: number; error: string }
> {
  // 1) Existing /nova-control server-signed HttpOnly session cookie
  const sessionCheck = await verifySessionFromRequest(request, env);
  if (sessionCheck.valid) {
    return {
      ok: true,
      actor: "nova-control-admin",
      actorUid: "nova-control-admin",
    };
  }

  // 2) Optional Firebase Admin Bearer token check against NOVA_ADMIN_UIDS or admins/{uid}
  const bearer = extractBearerToken(request);
  if (bearer) {
    try {
      const user = await verifyFirebaseIdToken(bearer, env);
      const allowlistRaw = resolveProEnvVar(env, "NOVA_ADMIN_UIDS") || "";
      const allowlist = allowlistRaw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (allowlist.includes(user.uid)) {
        return {
          ok: true,
          actor: `firebase:${user.email || user.uid}`,
          actorUid: user.uid,
        };
      }

      const adminDoc = await firestoreGetDoc<{ active?: boolean }>(
        env,
        `admins/${user.uid}`
      ).catch(() => null);
      if (adminDoc?.active === true) {
        return {
          ok: true,
          actor: `firebase:${user.email || user.uid}`,
          actorUid: user.uid,
        };
      }

      return {
        ok: false,
        status: 403,
        error: "Forbidden. This account does not have Studio PRO admin privileges.",
      };
    } catch {
      // Fall through to 401 below
    }
  }

  return {
    ok: false,
    status: 401,
    error: "Unauthorized. Admin session required.",
  };
}

export async function recordAdminAuditLog(
  env: ProEnv | undefined,
  entry: Omit<AdminAuditLogRecord, "id" | "createdAtEpochMs">
): Promise<AdminAuditLogRecord> {
  const now = Date.now();
  const id = `audit_${now}_${Math.random().toString(36).slice(2, 8)}`;
  const full: AdminAuditLogRecord = {
    ...entry,
    id,
    createdAtEpochMs: now,
  };
  await firestoreSetDoc(
    env,
    `admin_audit_logs/${id}`,
    full as unknown as Record<string, unknown>
  );
  return full;
}

export async function searchUsersForAdmin(
  env: ProEnv | undefined,
  query: string
): Promise<UserDirectoryRecord[]> {
  const q = query.trim().toLowerCase();
  const all = await firestoreListCollection<UserDirectoryRecord>(
    env,
    "nova_users",
    { pageSize: 100 }
  );

  const normalized = all.map((u) => {
    const { _id, ...rest } = u as UserDirectoryRecord & { _id?: string };
    return { ...rest, uid: rest.uid || _id || "" };
  });

  if (!q) {
    return normalized
      .sort((a, b) => (b.updatedAtEpochMs || 0) - (a.updatedAtEpochMs || 0))
      .slice(0, 40);
  }

  const matched = normalized.filter(
    (u) =>
      u.uid.toLowerCase().includes(q) ||
      (u.email || "").toLowerCase().includes(q) ||
      (u.displayName || "").toLowerCase().includes(q)
  );

  // If query looks like a direct Firebase UID not yet in nova_users directory, inspect private profile directly
  if (matched.length === 0 && isValidFirebaseUid(query.trim())) {
    const directUid = query.trim();
    const profile = await firestoreGetDoc<{
      email?: string;
      displayName?: string;
      photoUrl?: string;
    }>(env, `users/${directUid}/private/profile`).catch(() => null);
    const ent = await firestoreGetDoc<AndroidEntitlementDoc>(
      env,
      `users/${directUid}/private/entitlement`
    ).catch(() => null);
    if (profile || ent) {
      const snap = await getUserMembershipSnapshot(env, directUid);
      matched.push({
        uid: directUid,
        email: (profile?.email || "").toLowerCase(),
        displayName: profile?.displayName || "NOVA Listener",
        photoUrl: profile?.photoUrl ?? null,
        isPro: snap.isPro,
        plan: snap.subscription.plan,
        provider: snap.subscription.provider,
        subscriptionStatus: snap.subscription.subscriptionStatus,
        expiresAtEpochMs: snap.subscription.expiresAtEpochMs,
        permanent: snap.subscription.permanent,
        paypalSubscriptionId: snap.subscription.paypalSubscriptionId,
        lastSignInAtEpochMs: snap.subscription.updatedAtEpochMs,
        updatedAtEpochMs: snap.subscription.updatedAtEpochMs,
      });
    }
  }

  return matched.sort((a, b) => (b.updatedAtEpochMs || 0) - (a.updatedAtEpochMs || 0));
}

export async function listAdminAuditLogs(
  env: ProEnv | undefined,
  targetUid?: string
): Promise<AdminAuditLogRecord[]> {
  const rows = await firestoreListCollection<AdminAuditLogRecord>(
    env,
    "admin_audit_logs",
    { pageSize: 100 }
  ).catch(() => []);

  return rows
    .map((r) => {
      const { _id, ...rest } = r as AdminAuditLogRecord & { _id?: string };
      return { ...rest, id: rest.id || _id || "" };
    })
    .filter((r) => (!targetUid ? true : r.targetUid === targetUid))
    .sort((a, b) => (b.createdAtEpochMs || 0) - (a.createdAtEpochMs || 0))
    .slice(0, 50);
}
