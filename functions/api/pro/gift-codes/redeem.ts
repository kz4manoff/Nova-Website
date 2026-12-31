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

const NO_STORE_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
};

function respondJson(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: NO_STORE_HEADERS,
  });
}

function errorResponse(message: string, code: string, status: number): Response {
  return respondJson(
    {
      ok: false,
      code,
      error: message,
      message,
    },
    status
  );
}

export const onRequestPost = async ({
  request,
  env,
}: {
  request: Request;
  env: ProEnv;
}): Promise<Response> => {
  const bearer = extractBearerToken(request);
  if (!bearer) {
    return errorResponse(
      "Sign in with your NOVA account to redeem a gift code.",
      "AUTH_REQUIRED",
      401
    );
  }

  let user;
  try {
    user = await verifyFirebaseIdToken(bearer, env);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Invalid authentication token.";
    return errorResponse(message, "INVALID_TOKEN", 401);
  }

  let body: { code?: unknown; channel?: unknown } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return errorResponse("Invalid JSON payload.", "INVALID_PAYLOAD", 400);
  }

  const rawCode = typeof body.code === "string" ? body.code : "";
  if (!rawCode.trim()) {
    return errorResponse("Please enter a gift code.", "EMPTY_CODE", 400);
  }

  const channel: "web" | "android" | "api" =
    body.channel === "web"
      ? "web"
      : body.channel === "android"
      ? "android"
      : "api";

  try {
    const result = await redeemGiftCodeAtomic(env, user, rawCode, channel);
    return respondJson(
      {
        ok: true,
        ...result,
      },
      200
    );
  } catch (err) {
    if (err instanceof GiftCodeError) {
      return errorResponse(err.message, err.code, err.status);
    }
    const message =
      err instanceof Error ? err.message : "Failed to redeem gift code.";
    return errorResponse(message, "INTERNAL_ERROR", 500);
  }
};
