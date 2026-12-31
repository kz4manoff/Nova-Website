/**
 * GET /api/theme/campaign
 *
 * Returns the server-authoritative 7-day Christmas Edition theme campaign window
 * and current server timestamp so clients cannot bypass or extend the theme by
 * changing their device clock. Always served with no-store headers.
 */
import type { ProEnv } from "../../../server/pro/env.ts";
import { evaluateSeasonalCampaign } from "../../../server/theme/campaignService.ts";

export async function onRequestGet({ env }: { env: ProEnv }): Promise<Response> {
  const state = evaluateSeasonalCampaign(env, Date.now());
  return new Response(JSON.stringify(state), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
      Pragma: "no-cache",
      Expires: "0",
    },
  });
}
