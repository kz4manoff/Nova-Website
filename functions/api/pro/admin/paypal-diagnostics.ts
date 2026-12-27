/**
 * Admin-only read-only PayPal environment & plan diagnostic endpoint.
 * Verifies OAuth2 connectivity and checks both monthly/yearly plan IDs against
 * PayPal's GET /v1/billing/plans/{id} endpoint without exposing secrets or tokens.
 */
import { jsonResponse } from "../../../../server/broadcast/cryptoAuth";
import { runPayPalPlanDiagnostics } from "../../../../server/paypal/paypalClient";
import type { ProEnv } from "../../../../server/pro/env";
import { requireAdminAccess } from "../../../../server/pro/membershipService";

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

  try {
    const diagnostics = await runPayPalPlanDiagnostics(env);
    return jsonResponse(diagnostics);
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : "Failed to run PayPal plan diagnostics.";
    return jsonResponse({ error: message }, 500);
  }
};
