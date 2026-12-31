/**
 * Android-compatible 7-day Welcome Reward endpoint matching kz4manoff/Nova-Music:
 *   POST /api/rewards/welcome
 *
 * Delegates directly to `claimChristmasFreeTrialAtomic` (idempotent per Firebase UID;
 * existing accounts or active PRO users gracefully receive `{ ok: true, granted: false }`).
 */
import { jsonResponse } from "../../../server/broadcast/cryptoAuth";
import { requireFirebaseAuth } from "../../../server/firebase/authVerify";
import type { ProEnv } from "../../../server/pro/env";
import { getUserMembershipSnapshot } from "../../../server/pro/membershipService";
import {
  TrialClaimError,
  claimChristmasFreeTrialAtomic,
} from "../../../server/pro/trialService";
import {
  buildReferralCorsHeaders,
  handleReferralOptions,
} from "../../../server/referrals/cors";

export const onRequestOptions = async ({
  request,
}: {
  request: Request;
}): Promise<Response> => handleReferralOptions(request);

export const onRequestPost = async ({
  request,
  env,
}: {
  request: Request;
  env: ProEnv;
}): Promise<Response> => {
  const cors = buildReferralCorsHeaders(request);
  const auth = await requireFirebaseAuth(request, env);
  if (!auth.ok) {
    return jsonResponse(
      { ok: false, granted: false, error: "UNAUTHORIZED", message: auth.error },
      auth.status,
      cors
    );
  }

  try {
    const result = await claimChristmasFreeTrialAtomic(env, auth.user, "android");
    return jsonResponse(
      {
        ok: true,
        granted: true,
        message: "Welcome! 7 days of free Studio PRO have been activated.",
        ...result,
      },
      200,
      cors
    );
  } catch (err) {
    if (err instanceof TrialClaimError && err.status === 409) {
      const membership = await getUserMembershipSnapshot(env, auth.user.uid).catch(
        () => null
      );
      return jsonResponse(
        {
          ok: true,
          granted: false,
          code: err.code,
          message: err.message,
          entitlement: membership?.entitlement ?? null,
        },
        200,
        cors
      );
    }
    return jsonResponse(
      {
        ok: false,
        granted: false,
        error: "REWARDS_SERVER_UNAVAILABLE",
        message:
          err instanceof Error
            ? err.message
            : "Could not check welcome reward right now.",
      },
      500,
      cors
    );
  }
};
