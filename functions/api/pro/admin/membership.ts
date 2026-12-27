/**
 * Admin-only manual Studio PRO membership management endpoint.
 * Supports: grant_manual (with optional expiration), grant_permanent, set_expiry, and revoke.
 * Every mutation writes BOTH subscription + Android entitlement docs AND an immutable audit log entry.
 */
import { jsonResponse } from "../../../../server/broadcast/cryptoAuth";
import { isValidFirebaseUid } from "../../../../server/firebase/authVerify";
import { firestoreGetDoc } from "../../../../server/firebase/firestoreRest";
import type { ProEnv } from "../../../../server/pro/env";
import {
  buildEmptySubscription,
  getUserMembershipSnapshot,
  persistMembershipAndEntitlement,
  recordAdminAuditLog,
  recordPaymentHistory,
  requireAdminAccess,
  type SubscriptionRecordDoc,
} from "../../../../server/pro/membershipService";

type AdminAction = "grant_manual" | "grant_permanent" | "set_expiry" | "revoke";
type AdminDurationPreset = "7d" | "30d" | "90d" | "365d" | "lifetime";

const DURATION_PRESET_MAP: Record<
  Exclude<AdminDurationPreset, "lifetime">,
  { days: number; label: string }
> = {
  "7d": { days: 7, label: "7 Days" },
  "30d": { days: 30, label: "30 Days" },
  "90d": { days: 90, label: "90 Days" },
  "365d": { days: 365, label: "365 Days" },
};

function isProtectedPayPalSubscription(sub: SubscriptionRecordDoc, isCurrentlyPro: boolean): boolean {
  return (
    sub.provider === "paypal" &&
    Boolean(sub.paypalSubscriptionId) &&
    !sub.permanent &&
    isCurrentlyPro &&
    (sub.subscriptionStatus === "active" || sub.subscriptionStatus === "cancelled")
  );
}

export const onRequestPost = async ({
  request,
  env,
}: {
  request: Request;
  env: ProEnv;
}): Promise<Response> => {
  const admin = await requireAdminAccess(request, env);
  if (!admin.ok) {
    return jsonResponse({ error: admin.error }, admin.status);
  }

  let body: {
    uid?: string;
    email?: string;
    action?: AdminAction;
    duration?: AdminDurationPreset | null;
    expiresAt?: string | null;
    note?: string;
  } = {};

  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: "Invalid JSON payload." }, 400);
  }

  const uid = typeof body.uid === "string" ? body.uid.trim() : "";
  if (!isValidFirebaseUid(uid)) {
    return jsonResponse({ error: "A valid Firebase UID is required." }, 400);
  }

  const requestedAction = body.action;
  if (
    requestedAction !== "grant_manual" &&
    requestedAction !== "grant_permanent" &&
    requestedAction !== "set_expiry" &&
    requestedAction !== "revoke"
  ) {
    return jsonResponse({ error: "Invalid admin membership action." }, 400);
  }

  const duration = body.duration ?? null;
  if (
    duration !== null &&
    duration !== "7d" &&
    duration !== "30d" &&
    duration !== "90d" &&
    duration !== "365d" &&
    duration !== "lifetime"
  ) {
    return jsonResponse({ error: "Invalid access duration preset." }, 400);
  }

  const action: AdminAction =
    requestedAction === "grant_manual" && duration === "lifetime"
      ? "grant_permanent"
      : requestedAction;

  const note =
    typeof body.note === "string" ? body.note.trim().slice(0, 240) || null : null;

  let parsedExpiresMs: number | null = null;
  if (body.expiresAt && typeof body.expiresAt === "string") {
    const ms = Date.parse(body.expiresAt);
    if (!Number.isFinite(ms) || ms <= Date.now()) {
      return jsonResponse(
        { error: "Expiration date must be a valid future date." },
        400
      );
    }
    parsedExpiresMs = ms;
  }

  if (action === "set_expiry" && !parsedExpiresMs) {
    return jsonResponse(
      { error: "Please select a future expiration date for set_expiry." },
      400
    );
  }

  try {
    const now = Date.now();
    const existingSnap = await getUserMembershipSnapshot(env, uid);
    const existingSub = existingSnap.subscription || buildEmptySubscription(uid);

    // Protect active PayPal-managed subscriptions from accidental manual overwrite or revocation.
    if (isProtectedPayPalSubscription(existingSub, existingSnap.isPro)) {
      return jsonResponse(
        {
          error:
            "This user has an active PayPal-managed subscription. PayPal subscriptions are protected from manual admin modification and must be managed or cancelled through PayPal.",
          code: "PAYPAL_SUBSCRIPTION_PROTECTED",
        },
        409
      );
    }

    const profile = await firestoreGetDoc<{ email?: string; displayName?: string; photoUrl?: string }>(
      env,
      `users/${uid}/private/profile`
    ).catch(() => null);

    const targetEmail = (body.email || profile?.email || "").toLowerCase() || null;
    const previousStatus = `${existingSub.provider}:${existingSub.subscriptionStatus}${
      existingSub.permanent ? ":permanent" : ""
    }`;

    let updatedSub: SubscriptionRecordDoc;
    let durationLabel: string | null = null;

    if (action === "grant_permanent") {
      durationLabel = "Lifetime";
      updatedSub = {
        ...existingSub,
        uid,
        isPro: true,
        plan: "permanent",
        productId: "studio_pro_permanent",
        provider: "manual",
        subscriptionStatus: "active",
        cancelAtPeriodEnd: false,
        permanent: true,
        activatedAtEpochMs: existingSub.isPro
          ? existingSub.activatedAtEpochMs ?? now
          : now,
        expiresAtEpochMs: null,
        nextBillingAtEpochMs: null,
        grantedByAdmin: true,
        adminNote: note,
        updatedAtEpochMs: now,
      };
    } else if (action === "grant_manual") {
      const preset =
        duration && duration !== "lifetime" ? DURATION_PRESET_MAP[duration] : null;
      const expiresAtEpochMs = preset
        ? now + preset.days * 86_400_000
        : parsedExpiresMs ?? now + 30 * 86_400_000;
      durationLabel = preset
        ? preset.label
        : `${Math.max(1, Math.round((expiresAtEpochMs - now) / 86_400_000))} Days`;
      updatedSub = {
        ...existingSub,
        uid,
        isPro: true,
        plan: "manual",
        productId: "studio_pro_manual",
        provider: "manual",
        subscriptionStatus: "active",
        cancelAtPeriodEnd: false,
        permanent: false,
        activatedAtEpochMs: existingSub.isPro
          ? existingSub.activatedAtEpochMs ?? now
          : now,
        expiresAtEpochMs,
        nextBillingAtEpochMs: null,
        grantedByAdmin: true,
        adminNote: note,
        updatedAtEpochMs: now,
      };
    } else if (action === "set_expiry") {
      durationLabel = `Custom (${new Date(parsedExpiresMs!).toISOString().slice(0, 10)})`;
      updatedSub = {
        ...existingSub,
        uid,
        isPro: true,
        plan: existingSub.plan === "none" || existingSub.plan === "permanent" ? "manual" : existingSub.plan,
        productId: existingSub.productId || "studio_pro_manual",
        provider: "manual",
        subscriptionStatus: "active",
        permanent: false,
        expiresAtEpochMs: parsedExpiresMs,
        grantedByAdmin: true,
        adminNote: note ?? existingSub.adminNote,
        updatedAtEpochMs: now,
      };
    } else {
      // revoke manual PRO access
      durationLabel = "Revoked";
      updatedSub = {
        ...existingSub,
        uid,
        isPro: false,
        subscriptionStatus: "revoked",
        permanent: false,
        expiresAtEpochMs: now,
        nextBillingAtEpochMs: null,
        grantedByAdmin: existingSub.provider === "manual",
        adminNote: note ?? existingSub.adminNote,
        updatedAtEpochMs: now,
      };
    }

    await persistMembershipAndEntitlement(
      env,
      uid,
      updatedSub,
      "admin_grant",
      {
        email: targetEmail || undefined,
        displayName: profile?.displayName,
        photoUrl: profile?.photoUrl ?? null,
      }
    );

    const newStatus = `${updatedSub.provider}:${updatedSub.subscriptionStatus}${
      updatedSub.permanent ? ":permanent" : ""
    }`;

    const auditEntry = await recordAdminAuditLog(env, {
      targetUid: uid,
      targetEmail,
      action,
      actor: admin.actor,
      actorUid: admin.actorUid,
      previousStatus,
      newStatus,
      duration: durationLabel,
      expiresAtEpochMs: updatedSub.expiresAtEpochMs,
      note,
    });

    if (action !== "revoke") {
      await recordPaymentHistory(env, uid, {
        id: `manual_${now}`,
        uid,
        provider: "manual",
        eventType: action === "grant_permanent" ? "ADMIN_LIFETIME_GRANT" : action.toUpperCase(),
        paypalSubscriptionId: null,
        transactionId: auditEntry.id,
        amount: 0,
        currency: "USD",
        status: "granted_by_admin",
        paidAtEpochMs: now,
        note: note || durationLabel,
      }).catch(() => undefined);
    }

    const refreshed = await getUserMembershipSnapshot(env, uid);
    return jsonResponse({
      ok: true,
      action,
      duration: durationLabel,
      auditEntry,
      isPro: refreshed.isPro,
      entitlement: refreshed.entitlement,
      subscription: refreshed.subscription,
      payments: refreshed.payments,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to update Studio PRO membership.";
    return jsonResponse({ error: message }, 500);
  }
};
