/**
 * GET /api/referrals/validate?code=NOVA-XXXXXXXX
 * Public read-only endpoint used by /register?ref=... landing page.
 * Strictly NEVER writes to Firestore and NEVER counts link clicks as referrals.
 */
import { jsonResponse } from "../../../server/broadcast/cryptoAuth";
import type { ProEnv } from "../../../server/pro/env";
import {
  buildReferralCorsHeaders,
  handleReferralOptions,
} from "../../../server/referrals/cors";
import {
  ReferralError,
  validateReferralCodePublic,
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
  const url = new URL(request.url);
  const rawCode = url.searchParams.get("code") || url.searchParams.get("ref") || "";

  try {
    const result = await validateReferralCodePublic(env, rawCode);
    return jsonResponse({ ok: true, ...result }, 200, cors);
  } catch (err) {
    if (err instanceof ReferralError) {
      return jsonResponse(
        { ok: false, valid: false, code: err.code, error: err.message },
        err.status,
        cors
      );
    }
    return jsonResponse(
      {
        ok: false,
        valid: false,
        code: "VALIDATION_FAILED",
        error: "Unable to verify this invite code right now.",
      },
      500,
      cors
    );
  }
};
