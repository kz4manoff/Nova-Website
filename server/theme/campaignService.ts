/**
 * Authoritative server-side 7-day seasonal campaign scheduler for NOVA MUSIC.
 *
 * Pure Web/TypeScript (zero Node-only imports) so it runs identically on
 * Cloudflare Pages Functions and Express (server.ts).
 *
 * The client NEVER decides whether the Christmas theme is active from its own
 * device clock. Instead, it syncs against `serverNowEpochMs` from this module
 * and uses monotonic `performance.now()` drift locally, re-verifying with the
 * server on focus/visibility and expiration boundaries.
 */
import { resolveProEnvVar, type ProEnv } from "../pro/env.ts";

export const CHRISTMAS_CAMPAIGN_ID = "christmas_2026";
export const CHRISTMAS_DURATION_DAYS = 7;
export const CHRISTMAS_DURATION_MS =
  CHRISTMAS_DURATION_DAYS * 24 * 60 * 60 * 1000; // Exactly 604,800,000 ms (7 days)

/**
 * Default 7-day campaign window anchored to launch day (UTC):
 * Starts 2026-12-31T00:00:00.000Z and auto-expires exactly 7 days later
 * at 2027-01-07T00:00:00.000Z — restoring the original NOVA MUSIC theme
 * automatically without requiring a redeployment.
 */
export const DEFAULT_CHRISTMAS_START_ISO = "2026-12-31T00:00:00.000Z";

export type SeasonalThemeId = "default" | "christmas";
export type SeasonalCampaignStatus = "scheduled" | "active" | "expired";

export interface SeasonalCampaignState {
  campaignId: string;
  theme: SeasonalThemeId;
  active: boolean;
  status: SeasonalCampaignStatus;
  startAtEpochMs: number;
  endAtEpochMs: number;
  startAtIso: string;
  endAtIso: string;
  serverNowEpochMs: number;
  remainingMs: number;
  durationDays: number;
  source: "default" | "env";
}

function parseIsoEpochMs(raw: string | null | undefined): number | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

export function resolveCampaignWindow(env?: ProEnv): {
  startAtEpochMs: number;
  endAtEpochMs: number;
  source: "default" | "env";
} {
  const envStart = parseIsoEpochMs(
    resolveProEnvVar(env, "CHRISTMAS_THEME_START_ISO")
  );
  const envEnd = parseIsoEpochMs(
    resolveProEnvVar(env, "CHRISTMAS_THEME_END_ISO")
  );

  const defaultStart = Date.parse(DEFAULT_CHRISTMAS_START_ISO);
  const startAtEpochMs = envStart ?? defaultStart;
  const maxEndEpochMs = startAtEpochMs + CHRISTMAS_DURATION_MS;

  let endAtEpochMs = maxEndEpochMs;
  if (envEnd !== null && envEnd > startAtEpochMs) {
    // Strictly cap the seasonal edition to at most 7 full days
    endAtEpochMs = Math.min(envEnd, maxEndEpochMs);
  }

  return {
    startAtEpochMs,
    endAtEpochMs,
    source: envStart !== null || envEnd !== null ? "env" : "default",
  };
}

export function evaluateSeasonalCampaign(
  env?: ProEnv,
  nowMs: number = Date.now()
): SeasonalCampaignState {
  const safeNow = Number.isFinite(nowMs) ? Math.floor(nowMs) : Date.now();
  const { startAtEpochMs, endAtEpochMs, source } = resolveCampaignWindow(env);

  let status: SeasonalCampaignStatus;
  let active = false;
  let remainingMs = 0;

  if (safeNow < startAtEpochMs) {
    status = "scheduled";
    active = false;
    remainingMs = 0;
  } else if (safeNow >= endAtEpochMs) {
    status = "expired";
    active = false;
    remainingMs = 0;
  } else {
    status = "active";
    active = true;
    remainingMs = Math.max(0, endAtEpochMs - safeNow);
  }

  return {
    campaignId: CHRISTMAS_CAMPAIGN_ID,
    theme: active ? "christmas" : "default",
    active,
    status,
    startAtEpochMs,
    endAtEpochMs,
    startAtIso: new Date(startAtEpochMs).toISOString(),
    endAtIso: new Date(endAtEpochMs).toISOString(),
    serverNowEpochMs: safeNow,
    remainingMs,
    durationDays: CHRISTMAS_DURATION_DAYS,
    source,
  };
}
