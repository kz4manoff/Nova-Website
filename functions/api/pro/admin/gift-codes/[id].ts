/**
 * Admin-only Gift Code detail (with redemption history) & revocation endpoint.
 * Protected by server-verified /nova-control session cookie or Firebase Admin allowlist.
 */
import { jsonResponse } from "../../../../../server/broadcast/cryptoAuth";
import type { ProEnv } from "../../../../../server/pro/env";
import {
  GiftCodeError,
  getGiftCodeDetailForAdmin,
  revokeGiftCodeForAdmin,
} from "../../../../../server/pro/giftCodeService";
import { requireAdminAccess } from "../../../../../server/pro/membershipService";

function resolveCodeId(
  request: Request,
  params?: Record<string, string | string[]>
): string {
  const paramId = params?.id;
  if (typeof paramId === "string" && paramId.trim()) {
    return paramId.trim().toLowerCase();
  }
  const url = new URL(request.url);
  const parts = url.pathname.split("/").filter(Boolean);
  return (parts[parts.length - 1] || "").toLowerCase();
}

export const onRequestGet = async ({
  request,
  env,
  params,
}: {
  request: Request;
  env: ProEnv;
  params?: Record<string, string>;
}): Promise<Response> => {
  const admin = await requireAdminAccess(request, env);
  if (!admin.ok) {
    return jsonResponse({ error: admin.error }, admin.status);
  }

  const codeId = resolveCodeId(request, params);
  try {
    const detail = await getGiftCodeDetailForAdmin(env, codeId);
    return jsonResponse(detail);
  } catch (err) {
    if (err instanceof GiftCodeError) {
      return jsonResponse({ error: err.message, code: err.code }, err.status);
    }
    const message =
      err instanceof Error ? err.message : "Failed to load gift code details.";
    return jsonResponse({ error: message }, 500);
  }
};

export const onRequestPost = async ({
  request,
  env,
  params,
}: {
  request: Request;
  env: ProEnv;
  params?: Record<string, string>;
}): Promise<Response> => {
  const admin = await requireAdminAccess(request, env);
  if (!admin.ok) {
    return jsonResponse({ error: admin.error }, admin.status);
  }

  const codeId = resolveCodeId(request, params);
  let body: { action?: string; reason?: string | null } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: "Invalid JSON payload." }, 400);
  }

  if (body.action !== "revoke") {
    return jsonResponse({ error: "Unsupported gift code action." }, 400);
  }

  try {
    const giftCode = await revokeGiftCodeForAdmin(
      env,
      admin,
      codeId,
      body.reason ?? null
    );
    return jsonResponse({ ok: true, giftCode });
  } catch (err) {
    if (err instanceof GiftCodeError) {
      return jsonResponse({ error: err.message, code: err.code }, err.status);
    }
    const message =
      err instanceof Error ? err.message : "Failed to revoke gift code.";
    return jsonResponse({ error: message }, 500);
  }
};
