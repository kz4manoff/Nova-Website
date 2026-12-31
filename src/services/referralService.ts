/**
 * Frontend API client for the NOVA MUSIC Invite & Referral System.
 * Never returns mock data or fakes success; surfaces server error codes & messages directly.
 */

export interface ReferralStats {
  totalReferrals: number;
  totalRewardsGranted: number;
  totalRewardHoursEarned: number;
  bankedBonusHours: number;
  lastRewardAtEpochMs: number | null;
}

export interface ReferralActivityItem {
  id: string;
  inviteeUid: string;
  inviteeDisplayName: string;
  inviteeEmailMasked: string;
  referralCode: string;
  status: "rewarded";
  rewardHours: number;
  rewardGranted: boolean;
  pendingRewardCredit: boolean;
  attributedAtEpochMs: number;
  rewardedAtEpochMs: number;
}

export interface MyReferralSummary {
  ok: true;
  uid: string;
  referralCode: string;
  inviteLink: string;
  rewardHoursPerReferral: number;
  stats: ReferralStats;
  referredBy: {
    attributed: boolean;
    referralCode: string | null;
    attributedAtEpochMs: number | null;
  };
  recentReferrals: ReferralActivityItem[];
  membership: {
    isPro: boolean;
    provider: "none" | "paypal" | "manual";
    subscriptionStatus: string;
    expiresAtEpochMs: number | null;
    permanent: boolean;
  };
}

export interface ReferralValidationResult {
  ok: true;
  valid: true;
  code: string;
  rewardHours: number;
  inviterDisplayName: string;
}

export interface ReferralAttributionResult {
  ok: true;
  attributed: true;
  referralCode: string;
  status: "rewarded";
  rewardGranted: true;
  pendingRewardCredit: boolean;
  rewardHours: number;
  attributedAtEpochMs: number;
  message: string;
}

export class ReferralApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = "ReferralApiError";
    this.code = code;
    this.status = status;
  }
}

export const TERMINAL_ATTRIBUTION_ERROR_CODES = new Set([
  "INVALID_REFERRAL_CODE",
  "REFERRAL_CODE_NOT_FOUND",
  "SELF_REFERRAL",
  "ALREADY_REFERRED",
  "ACCOUNT_NOT_ELIGIBLE",
]);

export async function validateReferralCode(
  code: string
): Promise<ReferralValidationResult> {
  const res = await fetch(
    `/api/referrals/validate?code=${encodeURIComponent(code.trim())}`,
    { cache: "no-store" }
  );
  const data = (await res.json().catch(() => null)) as
    | (Partial<ReferralValidationResult> & { code?: string; error?: string })
    | null;

  if (!res.ok || !data?.ok || !data.valid) {
    throw new ReferralApiError(
      data?.error || "This invite code is not valid.",
      typeof data?.code === "string" ? data.code : "INVALID_REFERRAL_CODE",
      res.status
    );
  }

  return data as ReferralValidationResult;
}

export async function fetchMyReferrals(
  idToken: string
): Promise<MyReferralSummary> {
  const res = await fetch("/api/referrals/me", {
    headers: { Authorization: `Bearer ${idToken}` },
    cache: "no-store",
  });
  const data = (await res.json().catch(() => null)) as
    | (Partial<MyReferralSummary> & { code?: string; error?: string })
    | null;

  if (!res.ok || !data?.ok || !data.referralCode) {
    throw new ReferralApiError(
      data?.error || "Unable to load your referral details right now.",
      typeof data?.code === "string" ? data.code : "REFERRAL_LOAD_FAILED",
      res.status
    );
  }

  return data as MyReferralSummary;
}

export async function attributeReferralCode(
  idToken: string,
  referralCode: string,
  channel: "web" | "android" | "api" = "web"
): Promise<ReferralAttributionResult> {
  const res = await fetch("/api/referrals/attribute", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ referralCode, channel }),
  });

  const data = (await res.json().catch(() => null)) as
    | (Partial<ReferralAttributionResult> & { code?: string; error?: string })
    | null;

  if (!res.ok || !data?.ok || !data.attributed) {
    throw new ReferralApiError(
      data?.error || "Could not apply this referral code.",
      typeof data?.code === "string" ? data.code : "ATTRIBUTION_FAILED",
      res.status
    );
  }

  return data as ReferralAttributionResult;
}
