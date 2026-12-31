/**
 * Shared Website & Android Gift Code Redemption endpoint.
 * Strictly requires a verified Firebase ID Token (`Authorization: Bearer <idToken>`).
 * Never trusts client-supplied UIDs or roles.
 */
import { jsonResponse } from "../../../../server/broadcast/cryptoAuth";
import {
  extractBearerToken,
  verifyFirebaseIdToken,
} from "../../../../server/firebase/authVerify";
import type { ProEnv } from "../../../../server/pro/env";
import {
  GiftCodeError,
  redeemGiftCodeAtomic,
} from "../../../../server/pro/giftCodeService";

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
      { error: "Sign in with your NOVA account to redeem a gift code." },
      401
    );
  }

  let user;
  try {
    user = await verifyFirebaseIdToken(bearer, env);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Invalid authentication token.";
    return jsonResponse({ error: message }, 401);
  }

  let body: { code?: string; channel?: string } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: "Invalid JSON payload." }, 400);
  }

  const rawCode = typeof body.code === "string" ? body.code : "";
  if (!rawCode.trim()) {
    return jsonResponse({ error: "Please enter a gift code." }, 400);
  }

  const channel: "web" | "android" | "api" =
    body.channel === "web"
      ? "web"
      : body.channel === "android"
      ? "android"
      : "api";

  try {
    const result = await redeemGiftCodeAtomic(env, user, rawCode, channel);
    return jsonResponse({
      ok: true,
      ...result,
    });
  } catch (err) {
    if (err instanceof GiftCodeError) {
      return jsonResponse({ error: err.message, code: err.code }, err.status);
    }
    const message =
      err instanceof Error ? err.message : "Failed to redeem gift code.";
    return jsonResponse({ error: message }, 500);
  }
};
