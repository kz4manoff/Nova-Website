/**
 * Android-compatible Referral Attribution endpoint matching kz4manoff/Nova-Music:
 *   POST /api/rewards/referral
 *
 * Delegates directly to `attributeReferralAndRewardAtomic` (shared single source of truth
 * with POST /api/referrals/attribute).
 */
import { jsonResponse } from "../../../server/broadcast/cryptoAuth";
import { requireFirebaseAuth } from "../../../server/firebase/authVerify";
import type { ProEnv } from "../../../server/pro/env";
import { getUserMembershipSnapshot } from "../../../server/pro/membershipService";
import {
  buildReferralCorsHeaders,
  handleReferralOptions,
} from "../../../server/referrals/cors";
import {
  ReferralError,
  attributeReferralAndRewardAtomic,
} from "../../../server/referrals/referralService";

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
      { ok: false, error: "UNAUTHORIZED", message: auth.error },
      auth.status,
      cors
    );
  }

  let body: { code?: unknown; referralCode?: unknown; ref?: unknown } = {};
  try {
    body = (await request.json().catch(() => ({}))) as typeof body;
  } catch {
    body = {};
  }

  const rawCode = body.code ?? body.referralCode ?? body.ref ?? "";
  try {
    const result = await attributeReferralAndRewardAtomic(
      env,
      auth.user,
      rawCode,
      "android"
    );
    const membership = await getUserMembershipSnapshot(env, auth.user.uid).catch(
      () => null
    );
    return jsonResponse(
      {
        ok: true,
        ...result,
        entitlement: membership?.entitlement ?? null,
      },
      200,
      cors
    );
  } catch (err) {
    if (err instanceof ReferralError) {
      return jsonResponse(
        { ok: false, error: err.code, code: err.code, message: err.message },
        err.status,
        cors
      );
    }
    return jsonResponse(
      {
        ok: false,
        error: "REWARDS_SERVER_UNAVAILABLE",
        message:
          err instanceof Error
            ? err.message
            : "Could not apply referral code right now.",
      },
      500,
      cors
    );
  }
};
