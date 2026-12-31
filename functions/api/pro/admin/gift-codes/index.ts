/**
 * Admin-only Gift Code listing & creation endpoint.
 * Protected by server-verified /nova-control session cookie or Firebase Admin allowlist.
 */
import { jsonResponse } from "../../../../../server/broadcast/cryptoAuth";
import type { ProEnv } from "../../../../../server/pro/env";
import {
  GiftCodeError,
  createGiftCode,
  listGiftCodesForAdmin,
  type GiftCodeCustomUnit,
  type GiftCodeDurationPreset,
  type GiftCodeStatus,
  type GiftCodeUsageType,
} from "../../../../../server/pro/giftCodeService";
import { requireAdminAccess } from "../../../../../server/pro/membershipService";

const ALLOWED_STATUS_FILTERS = new Set<GiftCodeStatus | "all">([
  "all",
  "active",
  "expired",
  "fully_redeemed",
  "revoked",
]);

export const onRequestGet = async ({
  request,
  env,
}: {
  request: Request;
  env: ProEnv;
}): Promise<Response> => {
  const admin = await requireAdminAccess(request, env);
  if (!admin.ok) {
    return jsonResponse({ error: admin.error }, admin.status);
  }

  const url = new URL(request.url);
  const query = url.searchParams.get("q") || "";
  const rawStatus = (url.searchParams.get("status") || "all") as GiftCodeStatus | "all";
  const status = ALLOWED_STATUS_FILTERS.has(rawStatus) ? rawStatus : "all";

  try {
    const result = await listGiftCodesForAdmin(env, { query, status });
    return jsonResponse(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to load gift codes.";
    return jsonResponse({ error: message }, 500);
  }
};

export const onRequestPost = async ({
  request,
  env,
}: {
  request: Request;
  env: ProEnv;
}): Promise<Response> => {
  const admin = await requireAdminAccess(request, env);
  if (!admin.ok) {
    return jsonResponse({ error: admin.error }, admin.status);
  }

  let body: {
    mode?: "random" | "custom";
    customCode?: string | null;
    durationPreset?: GiftCodeDurationPreset;
    customDurationValue?: number | null;
    customDurationUnit?: GiftCodeCustomUnit | null;
    usageType?: GiftCodeUsageType;
    maxRedemptions?: number | null;
    expiresAt?: string | null;
    assignedUid?: string | null;
    description?: string | null;
  } = {};

  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: "Invalid JSON payload." }, 400);
  }

  try {
    const created = await createGiftCode(env, admin, {
      mode: body.mode === "custom" ? "custom" : "random",
      customCode: body.customCode ?? null,
      durationPreset: body.durationPreset || "30d",
      customDurationValue: body.customDurationValue ?? null,
      customDurationUnit: body.customDurationUnit ?? null,
      usageType: body.usageType === "multi" ? "multi" : "single",
      maxRedemptions: body.maxRedemptions ?? 1,
      expiresAt: body.expiresAt ?? null,
      assignedUid: body.assignedUid ?? null,
      description: body.description ?? null,
    });

    return jsonResponse(
      {
        ok: true,
        ...created,
      },
      201
    );
  } catch (err) {
    if (err instanceof GiftCodeError) {
      return jsonResponse({ error: err.message, code: err.code }, err.status);
    }
    const message =
      err instanceof Error ? err.message : "Failed to create gift code.";
    return jsonResponse({ error: message }, 500);
  }
};
