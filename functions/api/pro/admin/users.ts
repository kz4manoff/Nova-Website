/**
 * Admin-only Studio PRO user directory search & recent audit logs endpoint.
 * Protected by server-verified /nova-control session cookie or Firebase Admin allowlist.
 */
import { jsonResponse } from "../../../../server/broadcast/cryptoAuth";
import { inspectPayPalConfig } from "../../../../server/paypal/paypalClient";
import type { ProEnv } from "../../../../server/pro/env";
import {
  listAdminAuditLogs,
  requireAdminAccess,
  searchUsersForAdmin,
} from "../../../../server/pro/membershipService";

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
  const q = url.searchParams.get("q") || "";

  try {
    const [users, auditLogs] = await Promise.all([
      searchUsersForAdmin(env, q),
      listAdminAuditLogs(env),
    ]);

    return jsonResponse({
      users,
      auditLogs,
      paypalConfig: inspectPayPalConfig(env),
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to query Studio PRO users.";
    return jsonResponse({ error: message }, 500);
  }
};
