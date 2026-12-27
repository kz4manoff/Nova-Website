/**
 * Admin-only detail view for a specific user's Studio PRO membership,
 * PayPal subscription status, payment history, and admin change audit log.
 */
import { jsonResponse } from "../../../../../server/broadcast/cryptoAuth";
import { isValidFirebaseUid } from "../../../../../server/firebase/authVerify";
import { firestoreGetDoc } from "../../../../../server/firebase/firestoreRest";
import type { ProEnv } from "../../../../../server/pro/env";
import {
  getUserMembershipSnapshot,
  listAdminAuditLogs,
  requireAdminAccess,
} from "../../../../../server/pro/membershipService";

export const onRequestGet = async ({
  request,
  env,
  params,
}: {
  request: Request;
  env: ProEnv;
  params?: { uid?: string };
}): Promise<Response> => {
  const admin = await requireAdminAccess(request, env);
  if (!admin.ok) {
    return jsonResponse({ error: admin.error }, admin.status);
  }

  const url = new URL(request.url);
  const uid =
    params?.uid ||
    url.pathname.split("/").filter(Boolean).pop() ||
    "";

  if (!isValidFirebaseUid(uid)) {
    return jsonResponse({ error: "Invalid Firebase UID." }, 400);
  }

  try {
    const [profile, snapshot, auditLogs] = await Promise.all([
      firestoreGetDoc<{
        email?: string;
        displayName?: string;
        photoUrl?: string;
        createdAtEpochMs?: number;
      }>(env, `users/${uid}/private/profile`).catch(() => null),
      getUserMembershipSnapshot(env, uid),
      listAdminAuditLogs(env, uid),
    ]);

    return jsonResponse({
      uid,
      profile: profile
        ? {
            email: profile.email || "",
            displayName: profile.displayName || "NOVA Listener",
            photoUrl: profile.photoUrl || null,
            createdAtEpochMs: profile.createdAtEpochMs || null,
          }
        : null,
      isPro: snapshot.isPro,
      entitlement: snapshot.entitlement,
      subscription: snapshot.subscription,
      payments: snapshot.payments,
      auditLogs,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to load user details.";
    return jsonResponse({ error: message }, 500);
  }
};
