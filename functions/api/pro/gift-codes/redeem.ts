/**
 * Shared Website & Android Gift Code Redemption endpoint.
 *   POST /api/pro/gift-codes/redeem
 *
 * Strictly requires a verified Firebase ID Token (`Authorization: Bearer <idToken>`).
 * Never trusts client-supplied UIDs or roles.
 * Returns a consistent `{ ok, code, error, message }` envelope so both the website
 * and Android app always display the exact server validation error.
 */
import {
  extractBearerToken,
  verifyFirebaseIdToken,
} from "../../../../server/firebase/authVerify";
import type { ProEnv } from "../../../../server/pro/env";
import {
  GiftCodeError,
  redeemGiftCodeAtomic,
} from "../../../../server/pro/giftCodeService";
import {
  buildReferralCorsHeaders,
  handleReferralOptions,
} from "../../../../server/referrals/cors";

const NO_STORE_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
};

function logGiftRedeemDiag(entry: {
  route: string;
  method: string;
  handlerReached: boolean;
  status: number;
  code: string;
}) {
  // Safe diagnostic log: NEVER logs tokens, credentials, UIDs, or plaintext gift codes
  console.log("[pro/gift-codes/redeem]", JSON.stringify(entry));
}

function respondJson(
  payload: unknown,
  status = 200,
  cors: Record<string, string> = {},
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
  logGiftRedeemDiag({ route, method, handlerReached: true, status, code });
  return respondJson(
    {
      ok: false,
      code,
      error: message,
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
  logGiftRedeemDiag({ route, method: "OPTIONS", handlerReached: true, status: 204, code: "CORS_PREFLIGHT" });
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
      "Sign in with your NOVA account to redeem a gift code.",
      "AUTH_REQUIRED",
      401,
      cors
    );
  }

  let user;
  try {
    user = await verifyFirebaseIdToken(bearer, env);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Invalid authentication token.";
    return errorResponse(route, "POST", message, "INVALID_TOKEN", 401, cors);
  }

  let body: { code?: unknown; channel?: unknown } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return errorResponse(
      route,
      "POST",
      "Invalid JSON payload.",
      "INVALID_PAYLOAD",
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
      "EMPTY_CODE",
      400,
      cors
    );
  }

  const channel: "web" | "android" | "api" =
    body.channel === "web"
      ? "web"
      : body.channel === "android"
      ? "android"
      : "api";

  try {
    const result = await redeemGiftCodeAtomic(env, user, rawCode, channel);
    const durationMs = Math.max(1, Math.round((result.durationHours || 0) * 3_600_000));
    logGiftRedeemDiag({ route, method: "POST", handlerReached: true, status: 200, code: "REDEEMED" });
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
      err instanceof Error ? err.message : "Failed to redeem gift code.";
    return errorResponse(route, "POST", message, "INTERNAL_ERROR", 500, cors);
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
    logGiftRedeemDiag({ route, method: "OPTIONS", handlerReached: true, status: 204, code: "CORS_PREFLIGHT" });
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
