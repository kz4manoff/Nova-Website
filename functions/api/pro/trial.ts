/**
 * Secure 7-Day Free Studio PRO Trial endpoints (Christmas Special Edition).
 *  - GET  /api/pro/trial : checks authenticated user's server-side eligibility
 *  - POST /api/pro/trial : atomically activates exactly 7 days of Studio PRO (no payment required)
 *
 * Strictly requires a verified Firebase ID Token (`Authorization: Bearer <idToken>`).
 * Shared identically between the website and NOVA MUSIC Android app.
 */
import { jsonResponse } from "../../../server/broadcast/cryptoAuth";
import {
  extractBearerToken,
  verifyFirebaseIdToken,
} from "../../../server/firebase/authVerify";
import type { ProEnv } from "../../../server/pro/env";
import {
  TrialClaimError,
  claimChristmasFreeTrialAtomic,
  getTrialEligibilityForUser,
} from "../../../server/pro/trialService";

export const onRequestGet = async ({
  request,
  env,
}: {
  request: Request;
  env: ProEnv;
}): Promise<Response> => {
  const bearer = extractBearerToken(request);
  if (!bearer) {
    return jsonResponse({ error: "Authentication required." }, 401);
  }

  let user;
  try {
    user = await verifyFirebaseIdToken(bearer, env);
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Invalid authentication token." },
      401
    );
  }

  try {
    const eligibility = await getTrialEligibilityForUser(env, user.uid);
    return jsonResponse(eligibility);
  } catch (err) {
    return jsonResponse(
      {
        error:
          err instanceof Error
            ? err.message
            : "Unable to check trial eligibility right now.",
      },
      500
    );
  }
};

export const onRequestPost = async ({
  request,
  env,
}: {
  request: Request;
  env: ProEnv;
}): Promise<Response> => {
  const bearer = extractBearerToken(request);
  if (!bearer) {
    return jsonResponse(
      { error: "Please sign in with Google to claim your 7-day Christmas gift." },
      401
    );
  }

  let user;
  try {
    user = await verifyFirebaseIdToken(bearer, env);
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Invalid authentication token." },
      401
    );
  }

  let channel: "web" | "android" | "api" = "web";
  try {
    const body = (await request.json().catch(() => ({}))) as { channel?: string };
    if (body?.channel === "android") channel = "android";
    else if (body?.channel === "api") channel = "api";
  } catch {
    channel = "web";
  }

  try {
    const result = await claimChristmasFreeTrialAtomic(env, user, channel);
    return jsonResponse({
      ok: true,
      ...result,
    });
  } catch (err) {
    if (err instanceof TrialClaimError) {
      return jsonResponse({ error: err.message, code: err.code }, err.status);
    }
    return jsonResponse(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to activate your 7-day Christmas gift.",
      },
      500
    );
  }
};
