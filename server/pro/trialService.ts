/**
 * Server-only 7-Day Free Studio PRO Trial service (Christmas Special Edition).
 *
 * Security & correctness guarantees:
 *  - Pure Web Crypto + Fetch (zero Node-only imports) — runs identically on
 *    Cloudflare Pages Functions and Express.
 *  - Strictly keyed by server-verified Firebase UID (`trial_claims/{uid}`).
 *  - Atomic Firestore REST read-write transaction with `currentDocument: { exists: false }`
 *    guarantees a user can NEVER claim twice even under concurrent requests.
 *  - Preserves active PayPal subscriptions and existing valid/permanent PRO entitlements.
 *  - Grants `source: "admin_grant"`, `tier: "PREMIUM"`, `serverVerified: true` so the
 *    existing NOVA MUSIC Android app recognizes the 7-day PRO entitlement immediately.
 *  - Zero payment information required.
 */
import type { VerifiedFirebaseUser } from "../firebase/authVerify";
import {
  FirestoreHttpError,
  firestoreBeginTransaction,
  firestoreCommit,
  firestoreGetDoc,
  firestoreGetDocInTx,
  firestoreRollbackTransaction,
  type FirestoreCommitWrite,
} from "../firebase/firestoreRest";
import type { ProEnv } from "./env";
import {
  buildEmptySubscription,
  evaluateEffectiveMembership,
  getUserPaymentDocPath,
  sanitizeId,
  type AndroidEntitlementDoc,
  type SubscriptionRecordDoc,
  type UserDirectoryRecord,
} from "./membershipService";

export const CHRISTMAS_TRIAL_DURATION_DAYS = 7;
export const CHRISTMAS_TRIAL_DURATION_MS =
  CHRISTMAS_TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000;
export const CHRISTMAS_TRIAL_PRODUCT_ID = "studio_pro_christmas_trial";
export const CHRISTMAS_TRIAL_CAMPAIGN = "christmas_special_7d";

const MAX_TX_ATTEMPTS = 4;

export interface TrialClaimDoc {
  uid: string;
  email: string;
  campaign: string;
  durationDays: number;
  productId: string;
  claimedAtEpochMs: number;
  expiresAtEpochMs: number;
  channel: "web" | "android" | "api";
}

export type TrialIneligibilityReason =
  | "ALREADY_CLAIMED"
  | "ALREADY_PRO"
  | "ALREADY_PERMANENT"
  | "PAYPAL_SUBSCRIPTION_ACTIVE";

export interface TrialEligibilityResult {
  eligible: boolean;
  alreadyClaimed: boolean;
  reason: TrialIneligibilityReason | null;
  claimedAtEpochMs: number | null;
  trialExpiresAtEpochMs: number | null;
  durationDays: number;
  campaign: string;
}

export class TrialClaimError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "TrialClaimError";
    this.status = status;
    this.code = code;
  }
}

function isActivePayPalSubscription(
  sub: SubscriptionRecordDoc | null,
  entitlement: AndroidEntitlementDoc | null,
  nowMs: number
): boolean {
  if (!sub || sub.provider !== "paypal" || !sub.paypalSubscriptionId || sub.permanent) {
    return false;
  }
  const { isPro } = evaluateEffectiveMembership(sub, entitlement, nowMs);
  return isPro && (sub.subscriptionStatus === "active" || sub.subscriptionStatus === "cancelled");
}

export async function getTrialEligibilityForUser(
  env: ProEnv | undefined,
  uid: string
): Promise<TrialEligibilityResult> {
  const now = Date.now();
  const [claimDoc, rawSub, rawEnt] = await Promise.all([
    firestoreGetDoc<TrialClaimDoc>(env, `trial_claims/${uid}`).catch(() => null),
    firestoreGetDoc<SubscriptionRecordDoc>(env, `users/${uid}/private/subscription`).catch(() => null),
    firestoreGetDoc<AndroidEntitlementDoc>(env, `users/${uid}/private/entitlement`).catch(() => null),
  ]);

  if (claimDoc) {
    return {
      eligible: false,
      alreadyClaimed: true,
      reason: "ALREADY_CLAIMED",
      claimedAtEpochMs: claimDoc.claimedAtEpochMs ?? null,
      trialExpiresAtEpochMs: claimDoc.expiresAtEpochMs ?? null,
      durationDays: CHRISTMAS_TRIAL_DURATION_DAYS,
      campaign: CHRISTMAS_TRIAL_CAMPAIGN,
    };
  }

  const sub = rawSub ? { ...buildEmptySubscription(uid), ...rawSub, uid } : null;
  if (sub?.permanent && sub.isPro && sub.subscriptionStatus !== "revoked") {
    return {
      eligible: false,
      alreadyClaimed: false,
      reason: "ALREADY_PERMANENT",
      claimedAtEpochMs: null,
      trialExpiresAtEpochMs: null,
      durationDays: CHRISTMAS_TRIAL_DURATION_DAYS,
      campaign: CHRISTMAS_TRIAL_CAMPAIGN,
    };
  }

  if (isActivePayPalSubscription(sub, rawEnt, now)) {
    return {
      eligible: false,
      alreadyClaimed: false,
      reason: "PAYPAL_SUBSCRIPTION_ACTIVE",
      claimedAtEpochMs: null,
      trialExpiresAtEpochMs: sub?.expiresAtEpochMs ?? null,
      durationDays: CHRISTMAS_TRIAL_DURATION_DAYS,
      campaign: CHRISTMAS_TRIAL_CAMPAIGN,
    };
  }

  const evalState = evaluateEffectiveMembership(sub, rawEnt, now);
  if (evalState.isPro) {
    return {
      eligible: false,
      alreadyClaimed: false,
      reason: "ALREADY_PRO",
      claimedAtEpochMs: null,
      trialExpiresAtEpochMs: sub?.expiresAtEpochMs ?? rawEnt?.expiresAtEpochMs ?? null,
      durationDays: CHRISTMAS_TRIAL_DURATION_DAYS,
      campaign: CHRISTMAS_TRIAL_CAMPAIGN,
    };
  }

  return {
    eligible: true,
    alreadyClaimed: false,
    reason: null,
    claimedAtEpochMs: null,
    trialExpiresAtEpochMs: null,
    durationDays: CHRISTMAS_TRIAL_DURATION_DAYS,
    campaign: CHRISTMAS_TRIAL_CAMPAIGN,
  };
}

export async function claimChristmasFreeTrialAtomic(
  env: ProEnv | undefined,
  user: VerifiedFirebaseUser,
  channel: "web" | "android" | "api" = "web"
): Promise<{
  claimed: true;
  isPro: true;
  durationDays: number;
  claimedAtEpochMs: number;
  expiresAtEpochMs: number;
  campaign: string;
  subscription: SubscriptionRecordDoc;
  entitlement: AndroidEntitlementDoc;
  paymentsEntry: Record<string, unknown>;
}> {
  const claimDocPath = `trial_claims/${user.uid}`;
  const subDocPath = `users/${user.uid}/private/subscription`;
  const entDocPath = `users/${user.uid}/private/entitlement`;
  const profileDocPath = `users/${user.uid}/private/profile`;
  const dirDocPath = `nova_users/${user.uid}`;

  for (let attempt = 0; attempt < MAX_TX_ATTEMPTS; attempt++) {
    const { ctx, transaction } = await firestoreBeginTransaction(env);
    let committed = false;

    try {
      const now = Date.now();
      const [claimEntry, subEntry, entEntry, profileEntry, dirEntry] =
        await Promise.all([
          firestoreGetDocInTx<TrialClaimDoc>(ctx, transaction, claimDocPath),
          firestoreGetDocInTx<SubscriptionRecordDoc>(ctx, transaction, subDocPath),
          firestoreGetDocInTx<AndroidEntitlementDoc>(ctx, transaction, entDocPath),
          firestoreGetDocInTx<{ email?: string; displayName?: string; photoUrl?: string }>(
            ctx,
            transaction,
            profileDocPath
          ),
          firestoreGetDocInTx<UserDirectoryRecord>(ctx, transaction, dirDocPath),
        ]);

      if (claimEntry) {
        throw new TrialClaimError(
          "Your account has already claimed the 7-day free Studio PRO trial.",
          409,
          "TRIAL_ALREADY_CLAIMED"
        );
      }

      const existingSub = subEntry?.data
        ? { ...buildEmptySubscription(user.uid), ...subEntry.data, uid: user.uid }
        : buildEmptySubscription(user.uid);
      const existingEnt = entEntry?.data ?? null;

      if (existingSub.permanent && existingSub.isPro && existingSub.subscriptionStatus !== "revoked") {
        throw new TrialClaimError(
          "Your account already has permanent Studio PRO access.",
          409,
          "ALREADY_PERMANENT"
        );
      }

      if (isActivePayPalSubscription(existingSub, existingEnt, now)) {
        throw new TrialClaimError(
          "Your active PayPal Studio PRO subscription is already enabled and has been preserved.",
          409,
          "PAYPAL_SUBSCRIPTION_PROTECTED"
        );
      }

      const existingEval = evaluateEffectiveMembership(existingSub, existingEnt, now);
      if (existingEval.isPro) {
        throw new TrialClaimError(
          "Your account already has active Studio PRO access.",
          409,
          "ALREADY_PRO"
        );
      }

      const expiresAtEpochMs = Math.round(now + CHRISTMAS_TRIAL_DURATION_MS);
      const email = (
        user.email ||
        profileEntry?.data?.email ||
        dirEntry?.data?.email ||
        ""
      ).toLowerCase();
      const displayName =
        user.name ||
        profileEntry?.data?.displayName ||
        dirEntry?.data?.displayName ||
        email.split("@")[0] ||
        "NOVA Listener";

      const claimDoc: TrialClaimDoc = {
        uid: user.uid,
        email,
        campaign: CHRISTMAS_TRIAL_CAMPAIGN,
        durationDays: CHRISTMAS_TRIAL_DURATION_DAYS,
        productId: CHRISTMAS_TRIAL_PRODUCT_ID,
        claimedAtEpochMs: now,
        expiresAtEpochMs,
        channel,
      };

      const updatedSub: SubscriptionRecordDoc = {
        ...existingSub,
        uid: user.uid,
        isPro: true,
        plan: "manual",
        productId: CHRISTMAS_TRIAL_PRODUCT_ID,
        provider: "manual",
        subscriptionStatus: "active",
        cancelAtPeriodEnd: false,
        permanent: false,
        activatedAtEpochMs: now,
        expiresAtEpochMs,
        nextBillingAtEpochMs: null,
        grantedByAdmin: false,
        adminNote: "Christmas Special — 7 Days Free",
        updatedAtEpochMs: now,
      };

      const updatedEnt: AndroidEntitlementDoc = {
        uid: user.uid,
        tier: "PREMIUM",
        status: "active",
        productId: CHRISTMAS_TRIAL_PRODUCT_ID,
        expiresAtEpochMs,
        verifiedAtEpochMs: now,
        source: "admin_grant", // Trusted by NOVA MUSIC Android AccountModels.kt
        serverVerified: true,
      };

      const paymentId = sanitizeId(`christmas_trial_${now}`);
      const paymentDoc = {
        id: paymentId,
        uid: user.uid,
        provider: "manual",
        eventType: "CHRISTMAS_TRIAL_7D",
        paypalSubscriptionId: null,
        transactionId: `CHRISTMAS-7D-FREE-${now}`,
        amount: 0,
        currency: "USD",
        status: "claimed",
        paidAtEpochMs: now,
        campaign: CHRISTMAS_TRIAL_CAMPAIGN,
        durationDays: CHRISTMAS_TRIAL_DURATION_DAYS,
        productId: CHRISTMAS_TRIAL_PRODUCT_ID,
        expiresAtEpochMs,
        note: "Christmas Special — 7 Days Free Studio PRO (no payment required)",
      };

      const updatedDir: UserDirectoryRecord = {
        uid: user.uid,
        email,
        displayName,
        photoUrl: user.picture ?? dirEntry?.data?.photoUrl ?? profileEntry?.data?.photoUrl ?? null,
        isPro: true,
        plan: updatedSub.plan,
        provider: updatedSub.provider,
        subscriptionStatus: "active",
        expiresAtEpochMs,
        permanent: false,
        paypalSubscriptionId: updatedSub.paypalSubscriptionId,
        lastSignInAtEpochMs: dirEntry?.data?.lastSignInAtEpochMs ?? now,
        updatedAtEpochMs: now,
      };

      const writes: FirestoreCommitWrite[] = [
        {
          type: "update",
          docPath: claimDocPath,
          data: claimDoc as unknown as Record<string, unknown>,
          currentDocument: { exists: false },
        },
        {
          type: "update",
          docPath: subDocPath,
          data: updatedSub as unknown as Record<string, unknown>,
        },
        {
          type: "update",
          docPath: entDocPath,
          data: updatedEnt as unknown as Record<string, unknown>,
        },
        {
          type: "update",
          docPath: getUserPaymentDocPath(user.uid, paymentId),
          data: paymentDoc,
        },
        {
          type: "update",
          docPath: dirDocPath,
          data: updatedDir as unknown as Record<string, unknown>,
        },
      ];

      await firestoreCommit(ctx, writes, transaction);
      committed = true;

      return {
        claimed: true,
        isPro: true,
        durationDays: CHRISTMAS_TRIAL_DURATION_DAYS,
        claimedAtEpochMs: now,
        expiresAtEpochMs,
        campaign: CHRISTMAS_TRIAL_CAMPAIGN,
        subscription: updatedSub,
        entitlement: updatedEnt,
        paymentsEntry: paymentDoc,
      };
    } catch (err) {
      if (!committed) {
        await firestoreRollbackTransaction(ctx, transaction);
      }
      if (err instanceof TrialClaimError) {
        throw err;
      }
      if (
        err instanceof FirestoreHttpError &&
        (err.grpcStatus === "ABORTED" ||
          err.grpcStatus === "FAILED_PRECONDITION" ||
          err.status === 409)
      ) {
        if (attempt < MAX_TX_ATTEMPTS - 1) {
          continue;
        }
        throw new TrialClaimError(
          "Your claim is already being processed. Please refresh in a moment.",
          409,
          "CONFLICT_RETRY"
        );
      }
      throw err;
    }
  }

  throw new TrialClaimError(
    "Unable to activate the 7-day Christmas gift right now. Please try again.",
    409,
    "CONFLICT_RETRY"
  );
}
