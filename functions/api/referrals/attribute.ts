/**
 * POST /api/referrals/attribute
 * Authenticated endpoint attributing a newly created Firebase account to an inviter's
 * referral code and atomically rewarding the inviter 24 hours of Studio PRO
 * (preserving any active paid PayPal subscription or permanent PRO grant).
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
      { ok: false, code: "UNAUTHORIZED", error: auth.error },
      auth.status,
      cors
    );
  }

  let body: {
    referralCode?: unknown;
    code?: unknown;
    ref?: unknown;
    channel?: unknown;
  } = {};
  try {
    body = (await request.json().catch(() => ({}))) as typeof body;
  } catch {
    body = {};
  }

  const rawCode = body.referralCode ?? body.code ?? body.ref ?? "";
  const channel: "web" | "android" | "api" =
    body.channel === "android"
      ? "android"
      : body.channel === "api"
      ? "api"
      : "web";

  try {
    const result = await attributeReferralAndRewardAtomic(
      env,
      auth.user,
      rawCode,
      channel
    );
    await syncUserProfileOnAuth(env, auth.user).catch((err) => {
      console.error("[referrals/attribute] profile sync warning:", err);
    });
    return jsonResponse({ ok: true, ...result }, 200, cors);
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
        code: "ATTRIBUTION_FAILED",
        error:
          err instanceof Error
            ? err.message
            : "Unable to process this invite code right now.",
      },
      500,
      cors
    );
  }
};
