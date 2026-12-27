/**
 * Authenticated user's authoritative Studio PRO membership & payment history endpoint.
 * Syncs Google-authenticated profile into users/{uid}/private/profile & nova_users/{uid}.
 */
import { jsonResponse } from "../../../server/broadcast/cryptoAuth";
import { requireFirebaseAuth } from "../../../server/firebase/authVerify";
import type { ProEnv } from "../../../server/pro/env";
import {
  getUserMembershipSnapshot,
  STUDIO_PRO_PLANS,
  syncUserProfileOnAuth,
} from "../../../server/pro/membershipService";

export const onRequestGet = async ({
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

  try {
    await syncUserProfileOnAuth(env, auth.user).catch((err) => {
      console.error("[studio-pro] profile sync warning:", err);
    });

    const snapshot = await getUserMembershipSnapshot(env, auth.user.uid);
    return jsonResponse({
      user: {
        uid: auth.user.uid,
        email: auth.user.email,
        displayName: auth.user.name,
        photoUrl: auth.user.picture,
      },
      isPro: snapshot.isPro,
      entitlement: snapshot.entitlement,
      subscription: snapshot.subscription,
      payments: snapshot.payments,
      plans: Object.values(STUDIO_PRO_PLANS),
      paypal: {
        configured: snapshot.paypalConfig.configured,
        webhookConfigured: snapshot.paypalConfig.webhookConfigured,
        environment: snapshot.paypalConfig.environment,
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to load Studio PRO membership.";
    return jsonResponse({ error: message }, 500);
  }
};
