import React, { useCallback, useEffect, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  AlertCircle,
  CheckCircle2,
  Gift,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import christmasGiftBoxImg from "../assets/images/christmas_gift_box_1798719988882.jpg";
import christmasHeroBackdropImg from "../assets/images/christmas_hero_backdrop_1798719987662.jpg";
import { NovaLogo } from "./NovaLogo";
import {
  ChristmasLightsGarland,
  ChristmasSnowfall,
  MinimalPineAccent,
} from "./ChristmasDecorations";
import { useAuth } from "../context/AuthContext";
import { useSeasonalTheme } from "../context/SeasonalThemeContext";
import {
  claimChristmasTrial,
  fetchTrialEligibility,
  type TrialEligibility,
} from "../services/proService";
import type { AppRoute } from "../types/navigation";

interface ChristmasPromoCardProps {
  variant?: "hero" | "featured";
  onNavigate?: (route: AppRoute) => void;
  onClaimSuccess?: (expiresAtEpochMs: number) => void;
}

function formatExpiryDate(epochMs: number | null | undefined): string {
  if (!epochMs || epochMs <= 0) return "";
  try {
    return new Date(epochMs).toLocaleDateString("en-US", {
      month: "long",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return "";
  }
}

export const ChristmasPromoCard: React.FC<ChristmasPromoCardProps> = ({
  variant = "hero",
  onNavigate,
  onClaimSuccess,
}) => {
  const shouldReduceMotion = useReducedMotion();
  const { isChristmas } = useSeasonalTheme();
  const {
    user,
    loadingAuth,
    firebaseConfigured,
    firebaseMissingVars,
    isPro,
    membership,
    payments,
    signInWithGoogle,
    getIdToken,
    applyMembershipUpdate,
  } = useAuth();

  const [eligibility, setEligibility] = useState<TrialEligibility | null>(null);
  const [checkingEligibility, setCheckingEligibility] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [giftImgFailed, setGiftImgFailed] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: "success" | "info" | "error";
    text: string;
  } | null>(null);

  const loadEligibility = useCallback(async () => {
    if (!user) {
      setEligibility(null);
      return;
    }
    setCheckingEligibility(true);
    try {
      const token = await getIdToken(false);
      if (!token) return;
      const status = await fetchTrialEligibility(token);
      setEligibility(status);
    } catch {
      // Non-fatal; backend still enforces all rules on POST /api/pro/trial
    } finally {
      setCheckingEligibility(false);
    }
  }, [getIdToken, user]);

  useEffect(() => {
    if (!loadingAuth) {
      void loadEligibility();
    }
  }, [loadingAuth, loadEligibility]);

  const handleClaim = async () => {
    setFeedback(null);

    if (!user) {
      if (!firebaseConfigured) {
        const missing =
          firebaseMissingVars.length > 0
            ? firebaseMissingVars.join(" & ")
            : "VITE_FIREBASE_API_KEY & VITE_FIREBASE_APP_ID";
        setFeedback({
          kind: "error",
          text: `Google Sign-In is waiting for Firebase configuration (${missing}) on this deployment.`,
        });
        return;
      }
      try {
        await signInWithGoogle();
        setFeedback({
          kind: "info",
          text: "Signed in! Click CLAIM YOUR CHRISTMAS GIFT to activate your 7 days free.",
        });
      } catch {
        setFeedback({
          kind: "error",
          text: "Sign-in was cancelled or failed. Please try again to claim your Christmas gift.",
        });
      }
      return;
    }

    setClaiming(true);
    try {
      const token = await getIdToken(true);
      if (!token) {
        throw new Error("Session expired. Please sign in with Google again.");
      }
      const res = await claimChristmasTrial(token);
      applyMembershipUpdate({
        isPro: true,
        subscription: res.subscription,
        payments: [res.paymentsEntry, ...payments],
      });
      setEligibility({
        eligible: false,
        alreadyClaimed: true,
        reason: "ALREADY_CLAIMED",
        claimedAtEpochMs: res.claimedAtEpochMs,
        trialExpiresAtEpochMs: res.expiresAtEpochMs,
        durationDays: res.durationDays,
        campaign: "christmas_special_7d",
      });
      setFeedback({
        kind: "success",
        text: `Merry Christmas! Your 7-Day Free Studio PRO gift is now active through ${formatExpiryDate(
          res.expiresAtEpochMs
        )} and synced to your Android account.`,
      });
      onClaimSuccess?.(res.expiresAtEpochMs);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      const message =
        err instanceof Error
          ? err.message
          : "Unable to claim your 7-day Christmas gift right now.";
      setFeedback({
        kind:
          code === "TRIAL_ALREADY_CLAIMED" ||
          code === "PAYPAL_SUBSCRIPTION_PROTECTED" ||
          code === "ALREADY_PRO" ||
          code === "ALREADY_PERMANENT"
            ? "info"
            : "error",
        text: message,
      });
      void loadEligibility();
    } finally {
      setClaiming(false);
    }
  };

  const isPayPalProtected =
    isPro &&
    membership?.provider === "paypal" &&
    Boolean(membership.paypalSubscriptionId) &&
    !membership.permanent;
  const isAlreadyClaimed = Boolean(eligibility?.alreadyClaimed);
  const isAlreadyPro = Boolean(isPro && !isAlreadyClaimed);
  const disableClaim =
    claiming ||
    checkingEligibility ||
    isAlreadyClaimed ||
    isPayPalProtected ||
    isAlreadyPro;

  const buttonLabel = claiming
    ? "Activating Your Gift..."
    : isPayPalProtected
    ? "Active PayPal PRO Protected"
    : isAlreadyClaimed
    ? "Christmas Gift Claimed"
    : isAlreadyPro
    ? "Studio PRO Active"
    : "CLAIM YOUR CHRISTMAS GIFT";

  const isHero = variant === "hero";

  if (!isChristmas) return null;

  return (
    <motion.section
      initial={shouldReduceMotion ? false : { opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
      className={`christmas-glass-card relative overflow-hidden rounded-3xl ${
        isHero ? "mb-12" : ""
      }`}
    >
      {/* Background luxury holiday backdrop with measured scrim */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <img
          src={christmasHeroBackdropImg}
          alt=""
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover opacity-55"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#0a0406]/90 via-[#120609]/80 to-[#090406]/85" />
        <div className="absolute -top-24 -left-16 w-[380px] h-[280px] rounded-full bg-[#b91c1c]/20 blur-[110px]" />
        <div className="absolute -bottom-24 right-0 w-[360px] h-[260px] rounded-full bg-[#d4af6a]/15 blur-[110px]" />
      </div>

      {/* Delicate top fairy lights garland */}
      <ChristmasLightsGarland className="absolute inset-x-0 top-0 z-10" />

      {/* Subtle snowfall & warm gold dust */}
      <ChristmasSnowfall count={isHero ? 26 : 18} distancePx={460} />

      {/* Minimalist corner evergreen silhouettes */}
      <MinimalPineAccent className="hidden lg:block absolute -bottom-2 left-3 w-12 h-16 opacity-60 z-10" />
      <MinimalPineAccent
        flip
        className="hidden lg:block absolute -bottom-2 right-3 w-11 h-14 opacity-50 z-10"
      />

      <div className="relative z-20 grid grid-cols-1 lg:grid-cols-12 items-stretch gap-8 p-6 sm:p-10 lg:p-12 pt-11 sm:pt-12">
        {/* Copy & Action Column */}
        <div className="lg:col-span-7 flex flex-col justify-center space-y-5">
          {/* Natural Brand Integration + Quiet Season Kicker */}
          <div className="flex flex-wrap items-center gap-3">
            <NovaLogo size="sm" showWordmark={false} />
            <div className="flex items-center gap-2 text-xs font-medium text-[#f2d28b]">
              <span className="tracking-wide">NOVA MUSIC</span>
              <span aria-hidden="true" className="text-[#d4af6a]/45">
                ·
              </span>
              <span className="text-zinc-300">Holiday Gift Edition</span>
              <span aria-hidden="true" className="text-[#d4af6a]/45">
                ·
              </span>
              <span className="text-[#ff8b92]">7 Days Free</span>
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs sm:text-sm font-semibold tracking-[0.14em] uppercase text-[#f4d38c]">
              MERRY CHRISTMAS FROM NOVA MUSIC 🎄
            </p>
            <h2 className="font-display text-3xl sm:text-4xl lg:text-[2.55rem] font-semibold tracking-tight leading-[1.08] text-white">
              YOUR GIFT:{" "}
              <span className="text-[#f4d38c]">7 DAYS OF STUDIO PRO — FREE!</span>
            </h2>
          </div>

          <p className="text-sm sm:text-base text-zinc-200 leading-relaxed max-w-xl">
            Celebrate Christmas with NOVA MUSIC Studio PRO. Enjoy the complete
            premium music experience for 7 days, absolutely FREE!
          </p>

          {/* Primary Action + Trust Text */}
          <div className="pt-1 space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={disableClaim}
                onClick={() => void handleClaim()}
                className={`inline-flex items-center justify-center gap-2.5 px-7 py-4 rounded-2xl text-xs sm:text-sm font-semibold tracking-wide transition-all duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f4d38c] ${
                  disableClaim
                    ? "bg-white/10 border border-[#d4af6a]/25 text-zinc-300 cursor-default"
                    : "bg-gradient-to-r from-[#b91c1c] via-[#d91e2a] to-[#b91c1c] hover:brightness-110 text-white border border-[#f4d38c]/45 shadow-[0_14px_38px_-12px_rgba(229,9,20,0.65)] hover:-translate-y-0.5 active:translate-y-0"
                }`}
              >
                {disableClaim && isAlreadyClaimed ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
                ) : disableClaim && (isPayPalProtected || isAlreadyPro) ? (
                  <ShieldCheck className="w-4 h-4 text-[#f4d38c] shrink-0" />
                ) : (
                  <Gift className="w-4 h-4 text-[#fde6a8] shrink-0" />
                )}
                <span>{buttonLabel}</span>
              </button>

              {variant === "featured" && onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate("pro")}
                  className="inline-flex items-center gap-2 px-5 py-4 rounded-2xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/15 text-xs sm:text-sm font-medium text-zinc-200 transition-colors whitespace-nowrap shrink-0"
                >
                  <Sparkles className="w-4 h-4 text-[#f2d28b]" />
                  <span>Explore Studio PRO</span>
                </button>
              )}
            </div>

            <p className="text-xs text-zinc-400">
              A Christmas gift from NOVA MUSIC. No payment required.
            </p>
          </div>

          {/* Eligibility / Result Feedback */}
          {feedback && (
            <div
              role={feedback.kind === "error" ? "alert" : "status"}
              className={`rounded-2xl border px-4 py-3 flex items-start gap-2.5 text-xs leading-relaxed ${
                feedback.kind === "success"
                  ? "bg-emerald-500/10 border-emerald-400/30 text-emerald-100"
                  : feedback.kind === "error"
                  ? "bg-red-500/15 border-red-400/35 text-red-100"
                  : "bg-[#d4af6a]/10 border-[#d4af6a]/30 text-[#fae7bc]"
              }`}
            >
              {feedback.kind === "success" ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-current" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {!feedback && isAlreadyClaimed && eligibility?.trialExpiresAtEpochMs && (
            <p className="text-xs text-[#f2d28b]/90">
              Your 7-day Christmas gift was claimed
              {eligibility.claimedAtEpochMs
                ? ` on ${formatExpiryDate(eligibility.claimedAtEpochMs)}`
                : ""}
              {eligibility.trialExpiresAtEpochMs > Date.now()
                ? ` — active through ${formatExpiryDate(eligibility.trialExpiresAtEpochMs)}.`
                : ` — ended on ${formatExpiryDate(eligibility.trialExpiresAtEpochMs)}.`}
            </p>
          )}

          {!feedback && isPayPalProtected && (
            <p className="text-xs text-zinc-300">
              Your active PayPal Studio PRO subscription is safely preserved and
              not affected by this seasonal gift.
            </p>
          )}

          <p className="pt-2 border-t border-[#d4af6a]/15 text-xs text-[#f2d28b]/90 font-medium">
            Merry Christmas &amp; Happy New Year from NOVA MUSIC ❤️
          </p>
        </div>

        {/* Wrapped Gift Visual Showcase Column */}
        <div className="lg:col-span-5 flex items-center justify-center">
          <div className="relative w-full max-w-[330px] aspect-square">
            {/* Soft warm crimson & gold glow behind box */}
            <div
              aria-hidden="true"
              className="christmas-gift-aura absolute -inset-4 rounded-[36px] bg-gradient-to-br from-[#dc2626]/30 via-[#d4af6a]/20 to-transparent blur-2xl"
            />
            <div className="relative w-full h-full rounded-[28px] overflow-hidden border border-[#d4af6a]/35 bg-[#0e0708] shadow-[0_24px_60px_-14px_rgba(0,0,0,0.85)]">
              {!giftImgFailed ? (
                <img
                  src={christmasGiftBoxImg}
                  alt="Wrapped deep crimson velvet gift box with champagne-gold satin ribbon for NOVA MUSIC Studio PRO"
                  referrerPolicy="no-referrer"
                  onError={() => setGiftImgFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center gap-3 bg-gradient-to-br from-[#2a0910] to-[#0a0406] text-[#f4d38c] p-6 text-center">
                  <Gift className="w-12 h-12" />
                  <p className="font-display text-lg font-semibold text-white">
                    7 Days Free
                  </p>
                  <p className="text-xs text-zinc-300">Studio PRO Gift</p>
                </div>
              )}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent p-4 flex items-center justify-between text-[11px] text-[#fae7bc]">
                <span className="font-semibold tracking-wide">
                  7 DAYS FREE
                </span>
                <span className="text-zinc-300">Web &amp; Android</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </motion.section>
  );
};
