import React, { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { AlertCircle, CheckCircle2, Gift, X } from "lucide-react";
import christmasGiftBoxImg from "../assets/images/christmas_gift_box_1798719988882.jpg";
import { NovaLogo } from "./NovaLogo";
import {
  ChristmasLightsGarland,
  ChristmasSnowfall,
} from "./ChristmasDecorations";
import { useAuth } from "../context/AuthContext";
import { useSeasonalTheme } from "../context/SeasonalThemeContext";
import {
  claimChristmasTrial,
  fetchTrialEligibility,
} from "../services/proService";
import type { AppRoute } from "../types/navigation";

const DISMISS_STORAGE_KEY = "nova_christmas_popup_dismissed_v1";

interface ChristmasPromoPopupProps {
  activeRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
}

export const ChristmasPromoPopup: React.FC<ChristmasPromoPopupProps> = ({
  activeRoute,
  onNavigate,
}) => {
  const shouldReduceMotion = useReducedMotion();
  const { isChristmas } = useSeasonalTheme();
  const {
    user,
    loadingAuth,
    isPro,
    firebaseConfigured,
    payments,
    signInWithGoogle,
    getIdToken,
    applyMembershipUpdate,
  } = useAuth();

  const [open, setOpen] = useState(false);
  const [eligibleToShow, setEligibleToShow] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: "success" | "info" | "error";
    text: string;
  } | null>(null);

  // Never interrupt the admin panel, when campaign is inactive, or for PRO users
  useEffect(() => {
    if (!isChristmas || activeRoute === "nova-control") {
      setOpen(false);
      return;
    }
    if (loadingAuth) return;
    if (isPro) {
      setEligibleToShow(false);
      setOpen(false);
      return;
    }

    try {
      if (sessionStorage.getItem(DISMISS_STORAGE_KEY) === "1") {
        setEligibleToShow(false);
        return;
      }
    } catch {
      // Ignore storage errors in restricted iframes
    }

    let cancelled = false;
    (async () => {
      if (user) {
        try {
          const token = await getIdToken(false);
          if (!token || cancelled) return;
          const status = await fetchTrialEligibility(token);
          if (cancelled) return;
          setEligibleToShow(status.eligible);
        } catch {
          if (!cancelled) setEligibleToShow(false);
        }
      } else {
        setEligibleToShow(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeRoute, getIdToken, isChristmas, isPro, loadingAuth, user]);

  // Smooth delayed entrance on home page for eligible visitors
  useEffect(() => {
    if (!isChristmas || !eligibleToShow || activeRoute !== "home") return;
    const timer = window.setTimeout(() => {
      setOpen(true);
    }, 2800);
    return () => window.clearTimeout(timer);
  }, [activeRoute, eligibleToShow, isChristmas]);

  const handleClose = React.useCallback(() => {
    setOpen(false);
    try {
      sessionStorage.setItem(DISMISS_STORAGE_KEY, "1");
    } catch {
      // ignore
    }
  }, []);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        handleClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleClose, open]);

  const handleClaim = async () => {
    setFeedback(null);

    if (!user) {
      if (!firebaseConfigured) {
        handleClose();
        onNavigate("pro");
        return;
      }
      try {
        await signInWithGoogle();
        setFeedback({
          kind: "info",
          text: "Signed in! Click CLAIM YOUR CHRISTMAS GIFT again to activate 7 days free.",
        });
      } catch {
        setFeedback({
          kind: "error",
          text: "Sign-in was cancelled. Please try again to claim your gift.",
        });
      }
      return;
    }

    setClaiming(true);
    try {
      const token = await getIdToken(true);
      if (!token) throw new Error("Please sign in with Google again.");
      const res = await claimChristmasTrial(token);
      applyMembershipUpdate({
        isPro: true,
        subscription: res.subscription,
        payments: [res.paymentsEntry, ...payments],
      });
      setFeedback({
        kind: "success",
        text: "Activated! 7 Days Free Studio PRO is now live on your account and synced to Android.",
      });
      try {
        sessionStorage.setItem(DISMISS_STORAGE_KEY, "1");
      } catch {
        // ignore
      }
      window.setTimeout(() => {
        setOpen(false);
        onNavigate("pro");
      }, 1500);
    } catch (err) {
      setFeedback({
        kind: "error",
        text:
          err instanceof Error
            ? err.message
            : "Could not claim your 7-day Christmas gift.",
      });
    } finally {
      setClaiming(false);
    }
  };

  if (!isChristmas) return null;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="christmas-popup-title"
          initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0 }}
          transition={{ duration: 0.24 }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/80 backdrop-blur-md"
          onClick={handleClose}
        >
          <motion.div
            initial={
              shouldReduceMotion ? false : { opacity: 0, scale: 0.94, y: 18 }
            }
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={
              shouldReduceMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.96, y: 12 }
            }
            transition={{ duration: 0.34, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="christmas-glass-card relative w-full max-w-lg rounded-[28px] overflow-hidden"
          >
            {/* Subtle snowfall inside modal */}
            <ChristmasSnowfall count={18} distancePx={540} />
            <ChristmasLightsGarland className="absolute inset-x-0 top-0 z-10" />

            {/* Close button */}
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close Christmas promotion"
              className="absolute top-4 right-4 z-30 w-9 h-9 rounded-full bg-black/60 hover:bg-black/80 border border-white/15 flex items-center justify-center text-zinc-200 hover:text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="relative z-20 p-6 sm:p-8 pt-12 text-center space-y-5">
              {/* Top logo + 7 DAYS FREE badge */}
              <div className="flex flex-col items-center gap-3">
                <NovaLogo size="sm" showWordmark={false} />
                <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-gradient-to-r from-[#d4af6a]/25 via-[#f4d38c]/30 to-[#d4af6a]/25 border border-[#f4d38c]/50 text-[11px] font-bold tracking-[0.14em] text-[#fde6a8]">
                  <Gift className="w-3.5 h-3.5" />
                  <span>7 DAYS FREE</span>
                </span>
              </div>

              {/* Gift Box Visual */}
              <div className="relative mx-auto w-36 h-36 sm:w-40 sm:h-40 rounded-2xl overflow-hidden border border-[#d4af6a]/35 shadow-[0_18px_42px_-12px_rgba(229,9,20,0.45)]">
                {!imgFailed ? (
                  <img
                    src={christmasGiftBoxImg}
                    alt="NOVA MUSIC Christmas gift box"
                    referrerPolicy="no-referrer"
                    onError={() => setImgFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center bg-[#23090e] text-[#f4d38c]">
                    <Gift className="w-10 h-10" />
                  </div>
                )}
              </div>

              <div className="space-y-2.5">
                <p className="text-[11px] sm:text-xs font-semibold tracking-[0.14em] uppercase text-[#f4d38c]">
                  MERRY CHRISTMAS FROM NOVA MUSIC 🎄
                </p>
                <h2
                  id="christmas-popup-title"
                  className="font-display text-2xl sm:text-[1.75rem] font-semibold tracking-tight text-white leading-tight"
                >
                  YOUR GIFT:{" "}
                  <span className="text-[#f4d38c]">7 DAYS OF STUDIO PRO — FREE!</span>
                </h2>
                <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed max-w-sm mx-auto">
                  Celebrate Christmas with NOVA MUSIC Studio PRO. Enjoy the
                  complete premium music experience for 7 days, absolutely FREE!
                </p>
              </div>

              {feedback && (
                <div
                  role={feedback.kind === "error" ? "alert" : "status"}
                  className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-center gap-2 text-xs text-left ${
                    feedback.kind === "success"
                      ? "bg-emerald-500/15 border-emerald-400/35 text-emerald-100"
                      : feedback.kind === "error"
                      ? "bg-red-500/15 border-red-400/35 text-red-100"
                      : "bg-[#d4af6a]/15 border-[#d4af6a]/35 text-[#fae7bc]"
                  }`}
                >
                  {feedback.kind === "success" ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0" />
                  )}
                  <span>{feedback.text}</span>
                </div>
              )}

              <div className="space-y-2.5 pt-1">
                <button
                  type="button"
                  disabled={claiming || feedback?.kind === "success"}
                  onClick={() => void handleClaim()}
                  className="w-full inline-flex items-center justify-center gap-2.5 px-6 py-4 rounded-2xl bg-gradient-to-r from-[#b91c1c] via-[#e01e2b] to-[#b91c1c] hover:brightness-110 border border-[#f4d38c]/45 text-white text-xs sm:text-sm font-semibold tracking-wide shadow-[0_14px_34px_-10px_rgba(229,9,20,0.65)] transition-all disabled:opacity-65"
                >
                  <Gift className="w-4 h-4 text-[#fde6a8]" />
                  <span>
                    {claiming
                      ? "Activating Your Gift..."
                      : feedback?.kind === "success"
                      ? "Gift Activated"
                      : "CLAIM YOUR CHRISTMAS GIFT"}
                  </span>
                </button>
                <p className="text-[11px] text-zinc-400">
                  A Christmas gift from NOVA MUSIC. No payment required.
                </p>
              </div>

              <p className="pt-3 border-t border-[#d4af6a]/15 text-[11px] text-[#f2d28b]/90 font-medium">
                Merry Christmas &amp; Happy New Year from NOVA MUSIC ❤️
              </p>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
