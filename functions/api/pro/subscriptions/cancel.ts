/**
 * Cancels the authenticated user's active PayPal subscription server-side.
 * Updates Firestore only after PayPal confirms cancellation, preserving paid access through period end.
 */
import { jsonResponse } from "../../../../server/broadcast/cryptoAuth";
import { requireFirebaseAuth } from "../../../../server/firebase/authVerify";
import {
  cancelPayPalSubscription,
  getPayPalSubscription,
  inspectPayPalConfig,
} from "../../../../server/paypal/paypalClient";
import type { ProEnv } from "../../../../server/pro/env";
import {
  applyVerifiedPayPalSubscription,
  getUserMembershipSnapshot,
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
      { error: "PayPal credentials are not configured on the server." },
      503
    );
  }

  let body: { reason?: string } = {};
  try {
    body = (await request.json()) as { reason?: string };
  } catch {
    body = {};
  }

  try {
    const current = await getUserMembershipSnapshot(env, auth.user.uid);
    const subscriptionId = current.subscription.paypalSubscriptionId;

    if (current.subscription.provider !== "paypal" || !subscriptionId) {
      return jsonResponse(
        { error: "No active PayPal subscription found for this account." },
        400
      );
    }

    const reason =
      typeof body.reason === "string" && body.reason.trim()
        ? body.reason.trim().slice(0, 120)
        : "Cancelled by subscriber on NOVA MUSIC website";

    await cancelPayPalSubscription(env, subscriptionId, reason);
    const latestFromPayPal = await getPayPalSubscription(env, subscriptionId);
    await applyVerifiedPayPalSubscription(env, {
      uid: auth.user.uid,
      paypalSubscription: {
        ...latestFromPayPal,
        status: latestFromPayPal.status || "CANCELLED",
      },
      eventType: "BILLING.SUBSCRIPTION.CANCELLED",
    });

    const updated = await getUserMembershipSnapshot(env, auth.user.uid);
    return jsonResponse({
      cancelled: true,
      isPro: updated.isPro,
      entitlement: updated.entitlement,
      subscription: updated.subscription,
      payments: updated.payments,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to cancel PayPal subscription.";
    return jsonResponse({ error: message }, 502);
  }
};
