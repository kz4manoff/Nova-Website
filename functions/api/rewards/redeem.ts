/**
 * Shared Website & Android Gift Code Redemption endpoint matching the EXACT
 * URL called by kz4manoff/Nova-Music RewardsRepository.kt:
 *   POST /api/rewards/redeem
 *
 * Delegates directly to `redeemGiftCodeAtomic` — ONE single Firestore schema
 * (`gift_codes/{sha256Hash}` + `gift_code_redemptions/{hash}__{uid}`) shared
 * identically with the Website Admin Gift Code Manager and /api/pro/gift-codes/redeem.
 *
 * Never logs Firebase tokens, secrets, service account credentials, or plaintext gift codes.
 */
import {
  extractBearerToken,
  verifyFirebaseIdToken,
} from "../../../server/firebase/authVerify";
import type { ProEnv } from "../../../server/pro/env";
import {
  GiftCodeError,
  redeemGiftCodeAtomic,
} from "../../../server/pro/giftCodeService";
import {
  buildReferralCorsHeaders,
  handleReferralOptions,
} from "../../../server/referrals/cors";

const NO_STORE_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
};

function logRedeemDiag(entry: {
  route: string;
  method: string;
  handlerReached: boolean;
  status: number;
  code: string;
}) {
  // Safe diagnostic log: NEVER includes tokens, credentials, UIDs, or gift code text
  console.log("[gift-code/redeem]", JSON.stringify(entry));
}

function respondJson(
  payload: unknown,
  status: number,
  cors: Record<string, string>,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...NO_STORE_HEADERS,
      ...cors,
      ...extraHeaders,
    },
  });
}

function errorResponse(
  route: string,
  method: string,
  message: string,
  code: string,
  status: number,
  cors: Record<string, string>,
  extraHeaders: Record<string, string> = {}
): Response {
  logRedeemDiag({ route, method, handlerReached: true, status, code });
  return respondJson(
    {
      ok: false,
      code,
      error: code,
      errorCode: code,
      message,
    },
    status,
    cors,
    extraHeaders
  );
}

export const onRequestOptions = async ({
  request,
}: {
  request: Request;
}): Promise<Response> => {
  const route = new URL(request.url).pathname;
  logRedeemDiag({ route, method: "OPTIONS", handlerReached: true, status: 204, code: "CORS_PREFLIGHT" });
  return handleReferralOptions(request);
};

export const onRequestPost = async ({
  request,
  env,
}: {
  request: Request;
  env: ProEnv;
}): Promise<Response> => {
  const route = new URL(request.url).pathname;
  const cors = buildReferralCorsHeaders(request);

  const bearer = extractBearerToken(request);
  if (!bearer) {
    return errorResponse(
      route,
      "POST",
      "Please sign in with Google to redeem a gift code.",
      "MISSING_AUTH_TOKEN",
      401,
      cors
    );
  }

  let user;
  try {
    user = await verifyFirebaseIdToken(bearer, env);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Invalid or expired authentication token.";
    return errorResponse(route, "POST", message, "INVALID_ID_TOKEN", 401, cors);
  }

  let body: { code?: unknown; channel?: unknown } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return errorResponse(
      route,
      "POST",
      "Invalid JSON payload.",
      "INVALID_GIFT_CODE_FORMAT",
      400,
      cors
    );
  }

  const rawCode = typeof body.code === "string" ? body.code : "";
  if (!rawCode.trim()) {
    return errorResponse(
      route,
      "POST",
      "Please enter a gift code.",
      "INVALID_GIFT_CODE",
      400,
      cors
    );
  }

  const channel: "web" | "android" | "api" =
    body.channel === "web"
      ? "web"
      : body.channel === "api"
      ? "api"
      : "android";

  try {
    const result = await redeemGiftCodeAtomic(env, user, rawCode, channel);
    const durationMs = Math.max(1, Math.round((result.durationHours || 0) * 3_600_000));
    logRedeemDiag({ route, method: "POST", handlerReached: true, status: 200, code: "REDEEMED" });
    return respondJson(
      {
        ok: true,
        ...result,
        label: result.durationLabel,
        durationMs,
      },
      200,
      cors
    );
  } catch (err) {
    if (err instanceof GiftCodeError) {
      return errorResponse(route, "POST", err.message, err.code, err.status, cors);
    }
    const message =
      err instanceof Error ? err.message : "Rewards server is temporarily unavailable.";
    return errorResponse(
      route,
      "POST",
      message,
      "REWARDS_SERVER_UNAVAILABLE",
      500,
      cors
    );
  }
};

export const onRequest = async ({
  request,
}: {
  request: Request;
}): Promise<Response> => {
  const route = new URL(request.url).pathname;
  const cors = buildReferralCorsHeaders(request);
  if (request.method === "OPTIONS") {
    logRedeemDiag({ route, method: "OPTIONS", handlerReached: true, status: 204, code: "CORS_PREFLIGHT" });
    return handleReferralOptions(request);
  }
  return errorResponse(
    route,
    request.method,
    "Method not allowed. Use POST.",
    "METHOD_NOT_ALLOWED",
    405,
    cors,
    { Allow: "POST, OPTIONS" }
  );
};
