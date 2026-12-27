/**
 * Public non-secret Studio PRO configuration & plan catalog endpoint.
 * Never exposes PayPal secrets, Firebase service account keys, or webhook IDs.
 */
import { jsonResponse } from "../../../server/broadcast/cryptoAuth";
import { resolveFirebaseProjectId } from "../../../server/firebase/authVerify";
import { inspectPayPalConfig } from "../../../server/paypal/paypalClient";
import type { ProEnv } from "../../../server/pro/env";
import { STUDIO_PRO_PLANS } from "../../../server/pro/membershipService";

export const onRequestGet = async ({
  env,
}: {
  request: Request;
  env: ProEnv;
}): Promise<Response> => {
  const pp = inspectPayPalConfig(env);
  return jsonResponse({
    firebaseProjectId: resolveFirebaseProjectId(env) || "nova-broadcast",
    plans: Object.values(STUDIO_PRO_PLANS),
    paypal: {
      configured: pp.configured,
      webhookConfigured: pp.webhookConfigured,
      environment: pp.environment,
      monthlyPlanConfigured: pp.monthlyPlanConfigured,
      yearlyPlanConfigured: pp.yearlyPlanConfigured,
    },
  });
};
