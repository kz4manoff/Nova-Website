/**
 * GET /api/referrals/me
 * Authenticated endpoint returning the signed-in user's permanent referral code,
 * canonical production invite link, verified referral stats, and recent activity.
 * Generates the user's unique referral code atomically on first call if absent.
 */
import { jsonResponse } from "../../../server/broadcast/cryptoAuth";
import { requireFirebaseAuth } from "../../../server/firebase/authVerify";
import type { ProEnv } from "../../../server/pro/env";
import { syncUserProfileOnAuth } from "../../../server/pro/membershipService";
import {
  buildReferralCorsHeaders,
  handleReferralOptions,
} from "../../../server/referrals/cors";
import {
  ReferralError,
  getMyReferralSummary,
} from "../../../server/referrals/referralService";

export const onRequestOptions = async ({
  request,
}: {
  request: Request;
}): Promise<Response> => handleReferralOptions(request);

export const onRequestGet = async ({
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
      { ok: false, code: "UNAUTHORIZED", error: auth.error },
      auth.status,
      cors
    );
  }

  try {
    await syncUserProfileOnAuth(env, auth.user).catch((err) => {
      console.error("[referrals/me] profile sync warning:", err);
    });
    const summary = await getMyReferralSummary(env, auth.user.uid);
    return jsonResponse({ ok: true, ...summary }, 200, cors);
  } catch (err) {
    if (err instanceof ReferralError) {
      return jsonResponse(
        { ok: false, code: err.code, error: err.message },
        err.status,
        cors
      );
    }
    return jsonResponse(
      {
        ok: false,
        code: "REFERRAL_LOAD_FAILED",
        error:
          err instanceof Error
            ? err.message
            : "Unable to load referral details right now.",
      },
      500,
      cors
    );
  }
};
