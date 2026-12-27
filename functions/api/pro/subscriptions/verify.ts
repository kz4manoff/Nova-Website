/**
 * Server-side PayPal subscription verification endpoint.
 * NEVER trusts browser-reported payment success — fetches subscription directly from PayPal API,
 * checks ownership + plan match, and updates Firestore only from verified PayPal data.
 */
import { jsonResponse } from "../../../../server/broadcast/cryptoAuth";
import { requireFirebaseAuth } from "../../../../server/firebase/authVerify";
import { inspectPayPalConfig } from "../../../../server/paypal/paypalClient";
import type { ProEnv } from "../../../../server/pro/env";
import {
  getUserMembershipSnapshot,
  verifyAndSyncPayPalSubscriptionForUser,
} from "../../../../server/pro/membershipService";

export const onRequestPost = async ({
  request,
  env,
}: {
  request: Request;
  env: ProEnv;
}): Promise<Response> => {
  const auth = await requireFirebaseAuth(request, env);
  if (!auth.ok) {
    return jsonResponse({ error: auth.error }, auth.status);
  }

  const ppStatus = inspectPayPalConfig(env);
  if (!ppStatus.configured) {
    return jsonResponse(
      { error: "PayPal server credentials are not configured yet." },
      503
    );
  }

  let body: { subscriptionId?: string } = {};
  try {
    body = (await request.json()) as { subscriptionId?: string };
  } catch {
    return jsonResponse({ error: "Invalid JSON payload." }, 400);
  }

  const subscriptionId =
    typeof body.subscriptionId === "string" ? body.subscriptionId.trim() : "";
  if (!/^I-[A-Z0-9_-]{4,64}$/i.test(subscriptionId) && !/^[A-Za-z0-9_-]{6,64}$/.test(subscriptionId)) {
    return jsonResponse({ error: "Invalid PayPal subscription ID format." }, 400);
  }

  try {
    await verifyAndSyncPayPalSubscriptionForUser(
      env,
      auth.user.uid,
      subscriptionId,
      auth.user.email
    );
    const snapshot = await getUserMembershipSnapshot(env, auth.user.uid);
    return jsonResponse({
      verified: true,
      isPro: snapshot.isPro,
      entitlement: snapshot.entitlement,
      subscription: snapshot.subscription,
      payments: snapshot.payments,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Subscription verification failed.";
    const status = message.toLowerCase().includes("different account") ||
      message.toLowerCase().includes("mismatch")
      ? 403
      : 400;
    return jsonResponse({ verified: false, error: message }, status);
  }
};
