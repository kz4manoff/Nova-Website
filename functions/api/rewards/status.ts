/**
 * Unified Rewards Status endpoint matching kz4manoff/Nova-Music RewardsRepository.kt:
 *   GET /api/rewards/status
 *
 * Returns real server-verified entitlement, welcome trial status, referral code/link,
 * and gift-code redemption summary from Firestore. Zero mock data.
 */
import { jsonResponse } from "../../../server/broadcast/cryptoAuth";
import { requireFirebaseAuth } from "../../../server/firebase/authVerify";
import type { ProEnv } from "../../../server/pro/env";
import { getUserMembershipSnapshot } from "../../../server/pro/membershipService";
import {
  CHRISTMAS_TRIAL_DURATION_MS,
  getTrialEligibilityForUser,
} from "../../../server/pro/trialService";
import {
  buildReferralCorsHeaders,
  handleReferralOptions,
} from "../../../server/referrals/cors";
import { getMyReferralSummary } from "../../../server/referrals/referralService";

export const onRequestOptions = async ({
  request,
}: {
  request: Request;
}): Promise<Response> => handleReferralOptions(request);

export const onRequestGet = async ({
  request,
  env,
}: {
  request: Request;
  env: ProEnv;
}): Promise<Response> => {
  const cors = buildReferralCorsHeaders(request);
  const auth = await requireFirebaseAuth(request, env);
  if (!auth.ok) {
    return jsonResponse(
      { ok: false, error: "UNAUTHORIZED", message: auth.error },
      auth.status,
      cors
    );
  }

  try {
    const now = Date.now();
    const [membership, trial, referral] = await Promise.all([
      getUserMembershipSnapshot(env, auth.user.uid),
      getTrialEligibilityForUser(env, auth.user.uid),
      getMyReferralSummary(env, auth.user.uid),
    ]);

    const welcomeActive = Boolean(
      trial.alreadyClaimed &&
        trial.trialExpiresAtEpochMs &&
        trial.trialExpiresAtEpochMs > now
    );
    const welcomeRemainingMs = welcomeActive
      ? Math.max(0, (trial.trialExpiresAtEpochMs || 0) - now)
      : 0;

    const sub = membership.subscription;
    const isGiftActive =
      membership.isPro &&
      sub.provider === "manual" &&
      sub.productId === "studio_pro_gift" &&
      typeof sub.expiresAtEpochMs === "number" &&
      sub.expiresAtEpochMs > now;
    const isReferralActive =
      membership.isPro &&
      sub.provider === "manual" &&
      sub.productId === "studio_pro_referral_24h" &&
      typeof sub.expiresAtEpochMs === "number" &&
      sub.expiresAtEpochMs > now;

    const activeSources: string[] = [];
    if (membership.isPro && sub.provider === "paypal") activeSources.push("paypal");
    if (membership.isPro && sub.permanent) activeSources.push("admin_permanent");
    if (welcomeActive) activeSources.push("welcome_reward");
    if (isGiftActive) activeSources.push("gift_code");
    if (isReferralActive) activeSources.push("referral_reward");

    const giftPayments = membership.payments.filter(
      (p) => p.eventType === "GIFT_CODE_REDEEM"
    );
    const lastGift = giftPayments[0] as
      | (typeof giftPayments[0] & { durationHours?: number; expiresAtEpochMs?: number })
      | undefined;

    return jsonResponse(
      {
        ok: true,
        serverTimeEpochMs: now,
        entitlement: membership.entitlement,
        rewards: {
          welcome: {
            claimed: trial.alreadyClaimed,
            active: welcomeActive,
            status: trial.alreadyClaimed
              ? welcomeActive
                ? "active"
                : "expired"
              : trial.eligible
              ? "eligible"
              : "ineligible",
            startedAtEpochMs: trial.claimedAtEpochMs,
            expiresAtEpochMs: trial.trialExpiresAtEpochMs,
            remainingMs: welcomeRemainingMs,
            durationMs: CHRISTMAS_TRIAL_DURATION_MS,
          },
          referral: {
            referralCode: referral.referralCode,
            inviteLink: referral.inviteLink,
            appInviteLink: `novamusic://invite?ref=${encodeURIComponent(
              referral.referralCode
            )}`,
            invitedRewardClaimed: referral.referredBy.attributed,
            invitedRewardActive: isReferralActive,
            expiresAtEpochMs: isReferralActive ? sub.expiresAtEpochMs : null,
            remainingMs: isReferralActive
              ? Math.max(0, (sub.expiresAtEpochMs || 0) - now)
              : 0,
            totalReferrals: referral.stats.totalReferrals,
            totalRewardHoursEarned: referral.stats.totalRewardHoursEarned,
            bankedBonusHours: referral.stats.bankedBonusHours,
          },
          redeem: {
            active: isGiftActive,
            expiresAtEpochMs: isGiftActive ? sub.expiresAtEpochMs : null,
            remainingMs: isGiftActive
              ? Math.max(0, (sub.expiresAtEpochMs || 0) - now)
              : 0,
            lastLabel: lastGift?.note || null,
            lastDurationMs:
              typeof lastGift?.durationHours === "number"
                ? lastGift.durationHours * 3_600_000
                : null,
            totalRedeemedCount: giftPayments.length,
          },
          activeSources,
          billingActive: membership.isPro && sub.provider === "paypal",
          billingSource: sub.provider === "paypal" ? "paypal" : null,
          officialProUrl: "https://nova-website-1tg.pages.dev/pro",
        },
      },
      200,
      cors
    );
  } catch (err) {
    return jsonResponse(
      {
        ok: false,
        error: "REWARDS_SERVER_UNAVAILABLE",
        message:
          err instanceof Error
            ? err.message
            : "Unable to load rewards status right now.",
      },
      500,
      cors
    );
  }
};
