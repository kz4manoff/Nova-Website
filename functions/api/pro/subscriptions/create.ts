/**
 * Creates a real PayPal Subscription for the authenticated Firebase user.
 * Links the subscription ID -> Firebase UID server-side before returning the approval URL.
 */
import { jsonResponse } from "../../../../server/broadcast/cryptoAuth";
import { requireFirebaseAuth } from "../../../../server/firebase/authVerify";
import { firestoreSetDoc } from "../../../../server/firebase/firestoreRest";
import {
  createPayPalSubscription,
  inspectPayPalConfig,
  resolvePayPalConfig,
} from "../../../../server/paypal/paypalClient";
import { resolveAppOrigin, type ProEnv } from "../../../../server/pro/env";
import {
  buildEmptySubscription,
  sanitizeId,
  STUDIO_PRO_PLANS,
  syncUserProfileOnAuth,
  type StudioProPlanKey,
} from "../../../../server/pro/membershipService";
import { firestoreGetDoc } from "../../../../server/firebase/firestoreRest";
import type { SubscriptionRecordDoc } from "../../../../server/pro/membershipService";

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
      {
        error:
          "PayPal subscriptions are not configured on the server yet. Please configure PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, PAYPAL_PLAN_MONTHLY_ID, and PAYPAL_PLAN_YEARLY_ID.",
        missing: ppStatus.missing,
        environment: ppStatus.environment,
      },
      503
    );
  }

  let body: { plan?: string } = {};
  try {
    body = (await request.json()) as { plan?: string };
  } catch {
    return jsonResponse({ error: "Invalid JSON request body." }, 400);
  }

  const planKey = body.plan === "monthly" || body.plan === "yearly" ? (body.plan as StudioProPlanKey) : null;
  if (!planKey) {
    return jsonResponse(
      { error: "Invalid subscription plan. Expected 'monthly' or 'yearly'." },
      400
    );
  }

  try {
    const config = resolvePayPalConfig(env);
    const planId = planKey === "monthly" ? config.monthlyPlanId : config.yearlyPlanId;
    const planSpec = STUDIO_PRO_PLANS[planKey];
    const origin = resolveAppOrigin(env, request);

    const returnUrl = `${origin}/pro?paypal_status=success&plan=${encodeURIComponent(planKey)}`;
    const cancelUrl = `${origin}/pro?paypal_status=cancelled&plan=${encodeURIComponent(planKey)}`;

    await syncUserProfileOnAuth(env, auth.user).catch(() => undefined);

    const created = await createPayPalSubscription(env, {
      planId,
      planKey,
      firebaseUid: auth.user.uid,
      email: auth.user.email || undefined,
      returnUrl,
      cancelUrl,
      requestId: `nova_${auth.user.uid.slice(0, 12)}_${Date.now()}`,
    });

    if (!created.approvalUrl) {
      return jsonResponse(
        { error: "PayPal did not return an approval URL for this subscription." },
        502
      );
    }

    const now = Date.now();
    await firestoreSetDoc(env, `paypal_subscriptions/${sanitizeId(created.id)}`, {
      subscriptionId: created.id,
      uid: auth.user.uid,
      plan: planKey,
      planId,
      status: "approval_pending",
      paypalStatus: created.status,
      createdAtEpochMs: now,
      updatedAtEpochMs: now,
    });

    // Store pending reference WITHOUT granting PRO!
    const existing = await firestoreGetDoc<SubscriptionRecordDoc>(
      env,
      `users/${auth.user.uid}/private/subscription`
    ).catch(() => null);
    if (!existing?.isPro) {
      await firestoreSetDoc(env, `users/${auth.user.uid}/private/subscription`, {
        ...buildEmptySubscription(auth.user.uid),
        ...(existing || {}),
        uid: auth.user.uid,
        isPro: false,
        plan: planKey,
        productId: planSpec.productId,
        provider: "paypal",
        paypalSubscriptionId: created.id,
        paypalPlanId: planId,
        subscriptionStatus: "approval_pending",
        updatedAtEpochMs: now,
      });
    }

    return jsonResponse({
      subscriptionId: created.id,
      status: created.status,
      approvalUrl: created.approvalUrl,
      plan: planSpec,
      environment: config.environment,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to initiate PayPal subscription.";
    return jsonResponse({ error: message }, 502);
  }
};
