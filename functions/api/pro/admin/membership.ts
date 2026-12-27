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

  const action = body.action;
  if (
    action !== "grant_manual" &&
    action !== "grant_permanent" &&
    action !== "set_expiry" &&
    action !== "revoke"
  ) {
    return jsonResponse({ error: "Invalid admin membership action." }, 400);
  }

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
    const profile = await firestoreGetDoc<{ email?: string; displayName?: string; photoUrl?: string }>(
      env,
      `users/${uid}/private/profile`
    ).catch(() => null);

    const targetEmail = (body.email || profile?.email || "").toLowerCase() || null;
    const previousStatus = `${existingSub.provider}:${existingSub.subscriptionStatus}${
      existingSub.permanent ? ":permanent" : ""
    }`;

    let updatedSub: SubscriptionRecordDoc;

    if (action === "grant_permanent") {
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
        activatedAtEpochMs: existingSub.activatedAtEpochMs ?? now,
        expiresAtEpochMs: null,
        nextBillingAtEpochMs: null,
        grantedByAdmin: true,
        adminNote: note,
        updatedAtEpochMs: now,
      };
    } else if (action === "grant_manual") {
      const expiresAtEpochMs = parsedExpiresMs ?? now + 30 * 86_400_000;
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
        activatedAtEpochMs: existingSub.activatedAtEpochMs ?? now,
        expiresAtEpochMs,
        nextBillingAtEpochMs: null,
        grantedByAdmin: true,
        adminNote: note,
        updatedAtEpochMs: now,
      };
    } else if (action === "set_expiry") {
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
      // revoke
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
      previousStatus,
      newStatus,
      expiresAtEpochMs: updatedSub.expiresAtEpochMs,
      note,
    });

    if (action !== "revoke") {
      await recordPaymentHistory(env, uid, {
        id: `manual_${now}`,
        uid,
        provider: "manual",
        eventType: action.toUpperCase(),
        paypalSubscriptionId: null,
        transactionId: auditEntry.id,
        amount: 0,
        currency: "USD",
        status: "granted_by_admin",
        paidAtEpochMs: now,
        note,
      }).catch(() => undefined);
    }

    const refreshed = await getUserMembershipSnapshot(env, uid);
    return jsonResponse({
      ok: true,
      action,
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
